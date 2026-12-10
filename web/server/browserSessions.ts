import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const cookieName = "gamebrain-session";
const tokenPattern = /^[a-f0-9]{64}$/;
const cookieAge = 365 * 24 * 60 * 60;
export type WorkspaceApi = {
  start(): void;
  busy(): boolean;
  close(): Promise<void>;
  handle(request: IncomingMessage, response: ServerResponse, next: () => void): Promise<void>;
};

function safeDirectory(root: string, directory: string) {
  const child = relative(root, directory);
  if (child === ".." || child.startsWith(`..${sep}`) || resolve(root, child) !== directory) throw new Error("Invalid session directory.");
  let current = directory;
  while (true) {
    if (existsSync(current) && (!lstatSync(current).isDirectory() || lstatSync(current).isSymbolicLink())) throw new Error("Session directories cannot be links.");
    if (current === root) break;
    current = dirname(current);
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
}

function sessionToken(request: IncomingMessage) {
  const values = (request.headers.cookie ?? "").split(";").map((part) => part.trim()).filter((part) => part.startsWith(`${cookieName}=`));
  const token = values.length === 1 ? values[0].slice(cookieName.length + 1) : "";
  return tokenPattern.test(token) ? token : null;
}

// The cookie is a bearer secret; only its SHA-256 digest is used on disk or in memory.
export function createBrowserSessions(projectRoot: string, create: (root: string) => WorkspaceApi, options: {
  maxActive?: number; idleMs?: number; now?: () => number;
} = {}) {
  const root = resolve(projectRoot);
  const sessionsRoot = resolve(root, "registration/sessions");
  const active = new Map<string, { api: WorkspaceApi; requests: number; touched: number; closing?: Promise<void> }>();
  const now = options.now ?? Date.now;
  let closed = false;
  const directoryFor = (token: string) => resolve(sessionsRoot, createHash("sha256").update(token).digest("hex"));
  const known = (directory: string) => {
    safeDirectory(root, sessionsRoot);
    if (!existsSync(directory)) return false;
    safeDirectory(root, directory);
    const marker = resolve(directory, ".session.json");
    if (!existsSync(marker) || lstatSync(marker).isSymbolicLink() || lstatSync(marker).size > 1024) return false;
    const metadata = JSON.parse(readFileSync(marker, "utf8"));
    return metadata.version === 1;
  };
  const send = (response: ServerResponse, status: number, message: string) => {
    response.statusCode = status;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ message }));
  };
  const sweep = async () => {
    for (const [key, entry] of active) {
      if (entry.closing || entry.requests || now() - entry.touched < (options.idleMs ?? 30 * 60_000) || entry.api.busy()) continue;
      entry.closing = entry.api.close().then(() => { active.delete(key); });
      try { await entry.closing; }
      catch { entry.closing = undefined; entry.touched = now(); }
    }
  };
  return {
    sweep,
    async handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader("Vary", "Cookie");
      response.setHeader("X-Content-Type-Options", "nosniff");
      if (closed) { send(response, 503, "The server is stopping."); return; }
      try {
        let token = sessionToken(request);
        let directory = token ? directoryFor(token) : "";
        if (!token || !known(directory)) {
          if (request.method !== "GET") { send(response, 403, "Open GameBrain in this browser before modifying data. Cookies must be enabled."); return; }
          if (active.size >= (options.maxActive ?? 16)) { send(response, 503, "The server is at capacity. Please retry later."); return; }
          token = randomBytes(32).toString("hex");
          directory = directoryFor(token);
          safeDirectory(root, directory);
          writeFileSync(resolve(directory, ".session.json"), JSON.stringify({ version: 1, createdAt: new Date(now()).toISOString() }), { flag: "wx", mode: 0o600 });
          const secure = "encrypted" in request.socket && request.socket.encrypted;
          response.setHeader("Set-Cookie", `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${cookieAge}${secure ? "; Secure" : ""}`);
        }
        const closing = active.get(directory)?.closing;
        if (closing) await closing;
        if (closed) { send(response, 503, "The server is stopping."); return; }
        let entry = active.get(directory);
        if (!entry) {
          if (active.size >= (options.maxActive ?? 16)) { send(response, 503, "The server is at capacity. Please retry later."); return; }
          const api = create(directory);
          entry = { api, requests: 0, touched: now() };
          active.set(directory, entry);
          api.start();
        }
        entry.requests++; entry.touched = now();
        const lease = entry;
        let released = false;
        const release = () => { if (!released) { released = true; lease.requests--; lease.touched = now(); } };
        response.once("finish", release); response.once("close", release);
        try { await entry.api.handle(request, response, next); }
        catch (error) { release(); throw error; }
      } catch {
        if (response.headersSent) response.destroy();
        else send(response, 500, "Could not access this browser's private workspace.");
      }
    },
    async close() {
      closed = true;
      await Promise.all([...active.values()].map(({ api }) => api.close()));
      active.clear();
    },
  };
}
