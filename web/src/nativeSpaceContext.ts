export type NativeSpace = { id: string; name: string; kind: string; finishedAt: string; experimentId?: number | null };
export type NativeSpaceLibrary = { spaces: NativeSpace[]; activeId: string | null; limit: number };
let library: NativeSpaceLibrary | null = null;
let settings: Record<string, unknown> = {};
let storage: Storage | null = null;
let dirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let disabled = false;
let initialSource: "subject" | "allen" | undefined;
const prefix = "gamebrain:native-space:";
const key = () => library?.activeId ? `${prefix}${library.activeId}` : null;
const encode = (_key: string, value: unknown) => {
  if (value instanceof Set) return { __set: [...value] };
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) throw new Error("Image buffers cannot be stored as view settings.");
  return value;
};
const decode = (_key: string, value: unknown) => value && typeof value === "object" && "__set" in value && Array.isArray(value.__set)
  ? new Set(value.__set) : value;

export function initializeNativeSpaceContext(next: NativeSpaceLibrary, target?: Storage) {
  library = next; settings = {}; disabled = false; dirty = false; initialSource = undefined;
  if (timer) { clearTimeout(timer); timer = null; }
  try { storage = target ?? window.localStorage; const text = key() && storage.getItem(key()!); if (text && text.length <= 100_000) {
    const data = JSON.parse(text, decode); if (data.version === 1 && data.settings && typeof data.settings === "object" && !Array.isArray(data.settings)) settings = data.settings;
  } } catch { storage = target ?? null; }
}
export const initialNativeSpaces = () => library;
export const hasSpaceSettings = () => Object.keys(settings).length > 0;
export const readSpaceSetting = <T,>(name: string, fallback: T): T => Object.hasOwn(settings, name) ? settings[name] as T : fallback;
export function flushSpaceSettings() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!dirty || !key() || disabled) return true;
  try {
    if (!storage) return false;
    const text = JSON.stringify({ version: 1, settings }, encode);
    if (text.length > 100_000) return false;
    storage.setItem(key()!, text); dirty = false; return true;
  } catch { return false; }
}
export function saveSpaceSetting(name: string, value: unknown) {
  if (!key() || disabled) return;
  settings[name] = value; dirty = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(flushSpaceSettings, 250);
}
export function clearSpaceSettings(all = false) {
  try {
    if (all && storage) {
      const keys = Array.from({ length: storage.length }, (_, index) => storage!.key(index)).filter((entry) => entry?.startsWith(prefix));
      for (const entry of keys) storage.removeItem(entry!);
    } else if (key()) storage?.removeItem(key()!);
  } finally { settings = {}; dirty = false; disabled = true; if (timer) clearTimeout(timer); timer = null; }
}
export const nativeSpaceHeaders = (): Record<string, string> => library ? { "X-GameBrain-Space": library.activeId ?? "none" } : {};
export function scopedSpaceAsset(url: string) {
  if (!library) return url;
  const [path, fragment] = url.split("#");
  return `${path}${path.includes("?") ? "&" : "?"}space=${encodeURIComponent(library.activeId ?? "none")}${fragment ? `#${fragment}` : ""}`;
}
export function reloadNativeSpace() {
  if (!flushSpaceSettings()) throw new Error("Could not save this space's view settings. Check browser storage before switching.");
  try { sessionStorage.setItem("gamebrain:open-native-space", "1"); } catch { /* The active space is still stored by the server. */ }
  window.location.reload();
}
export function defaultSpaceSource() {
  if (initialSource) return initialSource;
  try { const open = sessionStorage.getItem("gamebrain:open-native-space") === "1"; sessionStorage.removeItem("gamebrain:open-native-space"); initialSource = open && library?.activeId ? "subject" : "allen"; return initialSource; }
  catch { return "allen" as const; }
}
export function notifyNativeSpaceChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("gamebrain-space-changed"));
}
export async function bootstrapNativeSpaces() {
  try {
    const response = await fetch("/api/spaces", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return;
    const next = await response.json() as NativeSpaceLibrary;
    if (!Array.isArray(next.spaces)) return;
    initializeNativeSpaceContext(next);
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return originalFetch(input, init);
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      for (const [name, value] of Object.entries(nativeSpaceHeaders())) headers.set(name, value);
      const result = await originalFetch(input, { ...init, headers });
      if (result.headers.get("X-GameBrain-Space-Changed")) notifyNativeSpaceChanged();
      return result;
    };
    let reloading = false;
    window.addEventListener("gamebrain-space-changed", () => {
      if (reloading) return;
      reloading = true;
      try { reloadNativeSpace(); } catch (error) { window.alert(error instanceof Error ? error.message : "Native space changed. Reload the page."); }
    });
    window.addEventListener("beforeunload", flushSpaceSettings);
    window.addEventListener("pagehide", flushSpaceSettings);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSpaceSettings(); });
  } catch { /* EnvironmentGate and the data dialog report an unavailable server. */ }
}
