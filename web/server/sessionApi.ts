import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { createBrowserSessions } from "./browserSessions";
import { createWorkspaceApi } from "./plugin";
import { createPythonEnvironment } from "./pythonEnvironment";
import { isLocalApiRequest } from "./security";
import { createComputeQueue, createQueuedTaskSupervisor } from "./computeQueue";
import { createDiskGuard, resourceLimits } from "./resourceLimits";

export function importApi(projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")): Plugin {
  const environment = createPythonEnvironment(projectRoot);
  const limits = resourceLimits();
  const disk = createDiskGuard(projectRoot, limits.minFreeBytes);
  const queue = createComputeQueue(limits.concurrent, limits.waitingPerSession);
  const sessions = createBrowserSessions(projectRoot, (dataRoot) => createWorkspaceApi(projectRoot, environment,
    createQueuedTaskSupervisor(queue, dataRoot, disk, limits), dataRoot, disk));
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    name: "gamebrain-session-api",
    configureServer(server) {
      timer = setInterval(() => { void sessions.sweep(); }, 5 * 60_000);
      timer.unref();
      server.middlewares.use(async (request, response, next) => {
        if (!request.url?.startsWith("/api/")) { next(); return; }
        // Keep the existing local-only boundary until authentication and production hosting are ready.
        if (!isLocalApiRequest(request) || request.headers["sec-fetch-site"] === "cross-site") {
          response.statusCode = 403;
          response.setHeader("Cache-Control", "no-store");
          response.end("Local API requests only.");
          return;
        }
        await sessions.handle(request, response, next);
      });
    },
    async closeBundle() {
      if (timer) clearInterval(timer);
      queue.close();
      await sessions.close();
    },
  };
}
