export type PerformanceScenario = "Open viewer" | "Dissection slider" | "Modality switch" | "Tractogram navigation";
export type LoadKind = "dissection-full" | "dissection-preview" | "dissection-obj" | "dissection-obj-preview" | "modality-slice";
export type RenderCounters = { geometries: number; textures: number; calls: number; triangles: number; lines: number; points: number };
const percentile = (values: number[], fraction: number) => values.length ? [...values].sort((a, b) => a - b)[Math.ceil((values.length - 1) * fraction)] : null;

export function createPerformanceRecorder() {
  type Session = { scenario: PerformanceScenario; started: number; heapStart: number | null; heapPeak: number | null; frames: number[]; dropped: number;
    longTasks: number[]; resources: number; transfer: number; pending: number;
    loads: { kind: LoadKind; duration_ms: number; success: boolean }[];
    renderers: Record<string, RenderCounters & { frames: number }> };
  let session: Session | null = null;
  let snapshot: { recording: boolean; report: PerformanceReport | null } = { recording: false, report: null };
  const listeners = new Set<() => void>();
  const publish = () => { for (const listener of listeners) listener(); };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => snapshot,
    start(scenario: PerformanceScenario, now: number, heap: number | null) {
      session = { scenario, started: now, heapStart: heap, heapPeak: heap, frames: [], dropped: 0, longTasks: [], resources: 0, transfer: 0, pending: 0, loads: [], renderers: {} };
      snapshot = { recording: true, report: null }; publish();
    },
    frame(duration: number) {
      if (!session || duration <= 0 || !Number.isFinite(duration)) return;
      if (session.frames.length < 30_000) session.frames.push(duration); else session.dropped++;
    },
    longTask(duration: number) { if (session && Number.isFinite(duration) && session.longTasks.length < 5000) session.longTasks.push(duration); },
    heap(bytes: number | null) { if (session && bytes !== null && Number.isFinite(bytes)) session.heapPeak = Math.max(session.heapPeak ?? 0, bytes); },
    resource(transfer: number) { if (session) { session.resources++; session.transfer += Math.max(0, transfer || 0); } },
    renderer(view: string, counters: RenderCounters) {
      if (!session) return;
      const previous = session.renderers[view];
      const peak = { ...counters, frames: (previous?.frames ?? 0) + 1 };
      if (previous) for (const key of ["geometries", "textures", "calls", "triangles", "lines", "points"] as const) peak[key] = Math.max(previous[key], counters[key]);
      session.renderers[view] = peak;
    },
    beginLoad(kind: LoadKind, now: number) {
      const target = session;
      if (target) target.pending++;
      return (end: number, success: boolean) => {
        if (!target || target !== session) return;
        target.pending--;
        if (target.loads.length < 2000) target.loads.push({ kind, duration_ms: end - now, success });
      };
    },
    stop(now: number, heap: number | null) {
      if (!session) return snapshot.report;
      if (heap !== null) session.heapPeak = Math.max(session.heapPeak ?? 0, heap);
      const data = session;
      const sum = data.frames.reduce((a, b) => a + b, 0);
      const report: PerformanceReport = { version: 1, scenario: data.scenario, duration_ms: now - data.started,
        ui_frame_intervals: { samples: data.frames.length, p95_ms: percentile(data.frames, .95), max_ms: data.frames.length ? Math.max(...data.frames) : null,
          average_fps: sum ? 1000 * data.frames.length / sum : null, over_50_ms: data.frames.filter((value) => value > 50).length, dropped_samples: data.dropped },
        long_tasks: { count: data.longTasks.length, max_ms: data.longTasks.length ? Math.max(...data.longTasks) : null },
        js_heap_bytes: { start: data.heapStart, end: heap, sampled_peak: data.heapPeak }, resources: { count: data.resources, transfer_bytes: data.transfer },
        webgl_last_pass_peaks: data.renderers, loads: data.loads, pending_loads_at_stop: data.pending };
      session = null; snapshot = { recording: false, report }; publish(); return report;
    },
  };
}

export type PerformanceReport = { version: number; scenario: PerformanceScenario; duration_ms: number;
  ui_frame_intervals: { samples: number; p95_ms: number | null; max_ms: number | null; average_fps: number | null; over_50_ms: number; dropped_samples: number };
  long_tasks: { count: number; max_ms: number | null }; js_heap_bytes: { start: number | null; end: number | null; sampled_peak: number | null };
  resources: { count: number; transfer_bytes: number }; webgl_last_pass_peaks: Record<string, RenderCounters & { frames: number }>;
  loads: { kind: LoadKind; duration_ms: number; success: boolean }[]; pending_loads_at_stop: number };

export const viewerPerformance = createPerformanceRecorder();
let stopObservers: (() => void) | null = null;
const heapBytes = () => (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

export function stopPerformanceRecording() {
  stopObservers?.(); stopObservers = null;
  return viewerPerformance.stop(performance.now(), heapBytes());
}

export function startPerformanceRecording(scenario: PerformanceScenario) {
  stopPerformanceRecording();
  viewerPerformance.start(scenario, performance.now(), heapBytes());
  let last: number | null = null;
  let lastHeap = 0;
  let frame = 0;
  const tick = (now: number) => {
    if (document.visibilityState === "visible") { if (last !== null) viewerPerformance.frame(now - last); last = now; } else last = null;
    if (now - lastHeap >= 1000) { viewerPerformance.heap(heapBytes()); lastHeap = now; }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  const supported = typeof PerformanceObserver === "undefined" ? [] : PerformanceObserver.supportedEntryTypes ?? [];
  const target = viewerPerformance.getSnapshot();
  const observer = supported.length ? new PerformanceObserver((list) => {
    if (viewerPerformance.getSnapshot() !== target) return;
    for (const entry of list.getEntries()) {
      if (entry.entryType === "longtask") viewerPerformance.longTask(entry.duration);
      else if (entry.entryType === "resource") viewerPerformance.resource((entry as PerformanceResourceTiming).transferSize);
    }
  }) : null;
  const entryTypes = ["resource", "longtask"].filter((type) => supported.includes(type));
  if (entryTypes.length) observer?.observe({ entryTypes });
  const timeout = window.setTimeout(stopPerformanceRecording, 120_000);
  stopObservers = () => { cancelAnimationFrame(frame); observer?.disconnect(); window.clearTimeout(timeout); };
}

export function measureViewerLoad<T>(kind: LoadKind, action: () => Promise<T>): Promise<T> {
  if (!viewerPerformance.getSnapshot().recording) return action();
  const finish = viewerPerformance.beginLoad(kind, performance.now());
  return (async () => {
    try { const result = await action(); finish(performance.now(), true); return result; }
    catch (error) { finish(performance.now(), false); throw error; }
  })();
}
