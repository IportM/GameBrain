import { useEffect, useState } from "react";

export type NativeAttachment = { id: string; kind: "RGB" | "FA" | "Tractogram"; name: string };

export function nativeAttachmentItems(rgb: { rgb?: { source_file: string } }, tracts: { results?: { id: string; source_file: string }[] }, fa?: string): NativeAttachment[] {
  return [
    ...(rgb.rgb ? [{ id: "rgb", kind: "RGB" as const, name: rgb.rgb.source_file }] : []),
    ...(fa ? [{ id: "fa", kind: "FA" as const, name: fa }] : []),
    ...(tracts.results ?? []).map((entry) => ({ id: `tract:${entry.id}`, kind: "Tractogram" as const, name: entry.source_file })),
  ];
}

export function useNativeAttachments(enabled: boolean, fa?: string) {
  const [items, setItems] = useState<NativeAttachment[]>(() => fa ? [{ id: "fa", kind: "FA", name: fa }] : []);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(enabled);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true); setError("");
    const get = async (url: string) => {
      const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error("Could not list attached data.");
      return response.json();
    };
    void Promise.all([get("/api/import/rgb/status"), get("/api/import/tractograms")])
      .then(([rgb, tracts]) => { if (!controller.signal.aborted) setItems(nativeAttachmentItems(rgb, tracts, fa)); })
      .catch(() => { if (!controller.signal.aborted) setError("Could not refresh attached data. Previously listed files have been kept."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled, fa, retry]);
  return { items, error, loading, reload: () => setRetry((value) => value + 1) };
}
