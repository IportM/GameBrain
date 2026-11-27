import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { relative, resolve } from "node:path";
import { PassThrough } from "node:stream";

function reply(response: ServerResponse, status: number, message: string) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify({ message }));
}

export function createRegionalMeasurements(
  scripts: { statistics: string; csv: string },
  launch: (args: string[]) => ChildProcessWithoutNullStreams,
  trackUpload: (cancel: () => void) => () => void,
) {
  const readers = new Set<{ subject: string; directory: string }>();

  function handle(request: IncomingMessage, response: ServerResponse, web: string | null, cancelled: () => boolean) {
    if (!request.url?.startsWith("/api/modalities/")) return;
    const { pathname, searchParams } = new URL(request.url, "http://localhost");
    const csv = request.method === "POST";
    const match = csv ? pathname.match(/^\/api\/modalities\/([a-zA-Z0-9_-]+)\/export-values$/)
      : request.method === "GET" && pathname.match(/^\/api\/modalities\/([a-zA-Z0-9_-]+)\/statistics\/(\d+)$/);
    if (!match) return;
    const subject = web && resolve(web, "..");
    const directory = subject && resolve(subject, "modalities", match[1]);
    const labels = subject && resolve(subject, "registration", "allen_labels_in_input_space.nii.gz");
    const input = directory && resolve(directory, "prepared.nii.gz");
    const manifest = directory && resolve(directory, "manifest.json");
    if (!subject || !directory || !labels || !input || !manifest || !existsSync(labels) || !existsSync(input) || (csv && !existsSync(manifest))) {
      reply(response, 409, "Modalité ou annotations Allen indisponibles");
      return Promise.resolve();
    }

    // Capture the subject and retain its files even while the export request body is arriving.
    const reader = { subject, directory };
    readers.add(reader);
    return (async () => {
      const args = [csv ? scripts.csv : scripts.statistics, "--input", input, "--labels", labels];
      let name = "";
      if (csv) {
        const chunks: Buffer[] = [];
        let length = 0;
        const bodyStream = new PassThrough();
        const abort = () => bodyStream.destroy(new Error("Export request interrupted"));
        const untrack = trackUpload(abort);
        request.once("aborted", abort);
        request.once("error", abort);
        request.pipe(bodyStream);
        try {
          for await (const chunk of bodyStream) {
            const bytes = Buffer.from(chunk);
            length += bytes.length;
            if (length > 100_000) return reply(response, 400, "Sélection de régions invalide");
            chunks.push(bytes);
          }
        } finally {
          untrack();
          request.off("aborted", abort);
          request.off("error", abort);
          request.unpipe(bodyStream);
          request.resume();
        }
        let ids: number[] = [];
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (Array.isArray(body.regionIds)) ids = [...new Set<number>(body.regionIds.map(Number)
            .filter((id: number) => Number.isSafeInteger(id) && id > 0))];
        } catch { /* Invalid selection is reported below. */ }
        if (!ids.length || ids.length > 1000) return reply(response, 400, "Sélection de régions invalide");
        name = String(JSON.parse(readFileSync(manifest, "utf8")).name);
        args.push("--modality-name", name, "--region-ids", ids.join(","));
      } else {
        args.push("--region-id", match[2]);
      }
      if (cancelled()) return reply(response, 409, "Stopped by user");
      if (searchParams.get("includeZeros") === "1") args.push("--include-zeros");
      const child = launch(args);
      let stdout = "", stderr = "";
      child.stdout.setEncoding("utf8").on("data", (text: string) => { stdout += text; });
      child.stderr.setEncoding("utf8").on("data", (text: string) => { stderr += text; });
      const code = await new Promise<number | null>((done, fail) => {
        child.once("close", done);
        child.once("error", fail);
      });
      if (code !== 0) return reply(response, 422, stderr.trim() || stdout.trim() || (csv ? "Export impossible" : "Calcul impossible"));
      if (csv) {
        const safeName = name.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "modalite";
        response.setHeader("Content-Type", "text/csv; charset=utf-8");
        response.setHeader("Content-Disposition", `attachment; filename="gamebrain-${safeName}.csv"`);
        response.end("\uFEFF" + stdout);
      } else {
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.end(stdout.trim());
      }
    })().catch((error) => {
      if (!response.destroyed && !response.headersSent) {
        if (cancelled()) reply(response, 409, "Stopped by user");
        else reply(response, 422, error instanceof Error ? error.message : "Calcul impossible");
      }
    }).finally(() => readers.delete(reader));
  }
  return {
    handle,
    inUse(path?: string) {
      if (path === undefined) return readers.size > 0;
      return [...readers].some(({ directory, subject }) => relative(path, directory) === "" || relative(path, subject) === "");
    },
  };
}
