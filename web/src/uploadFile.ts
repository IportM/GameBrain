import type { TaskProgress } from "./taskProgress";

export function uploadFile(url: string, file: File, headers: Record<string, string>,
  onProgress: (progress: TaskProgress | null) => void, signal?: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const cleanup = () => signal?.removeEventListener("abort", abort);
    if (signal?.aborted) { reject(new DOMException("Stopped by user", "AbortError")); return; }
    request.open("POST", url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    onProgress({ label: "Transfert du fichier", completed: 0, total: file.size, unit: "bytes" });
    request.upload.onprogress = (event) => onProgress({ label: "Transfert du fichier",
      completed: event.loaded, total: event.lengthComputable ? event.total : file.size, unit: "bytes" });
    request.upload.onload = () => onProgress(null);
    request.onerror = () => { cleanup(); onProgress(null); reject(new Error("Transfert du fichier interrompu")); };
    request.onabort = () => { cleanup(); onProgress(null); reject(new DOMException("Stopped by user", "AbortError")); };
    request.onload = () => {
      onProgress(null);
      cleanup();
      resolve(new Response(request.responseText, { status: request.status,
        headers: { "Content-Type": request.getResponseHeader("Content-Type") ?? "application/json" } }));
    };
    signal?.addEventListener("abort", abort, { once: true });
    request.send(file);
  });
}
