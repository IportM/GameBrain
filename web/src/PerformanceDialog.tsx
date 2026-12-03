import { useState, useSyncExternalStore } from "react";
import { Download, Play, Square, X } from "lucide-react";
import { startPerformanceRecording, stopPerformanceRecording, viewerPerformance, type PerformanceScenario } from "./viewerPerformance";

export default function PerformanceDialog({ onClose }: { onClose: () => void }) {
  const { recording, report } = useSyncExternalStore(viewerPerformance.subscribe, viewerPerformance.getSnapshot, viewerPerformance.getSnapshot);
  const [scenario, setScenario] = useState<PerformanceScenario>("Dissection slider");
  const number = (value: number | null, unit: string) => value === null ? "Unavailable" : `${value.toFixed(1)} ${unit}`;
  const exportReport = () => {
    if (!report) return;
    const data = { ...report, environment_at_export: { browser: navigator.userAgent, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio } },
      capabilities: { long_tasks: typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes.includes("longtask") },
      notes: "UI RAF intervals are not 3D FPS. JS heap is not total RAM. WebGL counters are last-pass peaks, not VRAM bytes. Resource transfer bytes may be unavailable." };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `gamebrain-performance-${report.scenario.toLowerCase().replaceAll(" ", "-")}-${Date.now()}.json`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return <div className="registration-overlay" role="presentation"><section className="registration-dialog" role="dialog" aria-modal="true" aria-labelledby="performance-title">
    <header className="registration-dialog-header"><h2 id="performance-title">Performance check</h2><button className="dialog-close" type="button" aria-label="Close performance check" onClick={onClose}><X size={18} /></button></header>
    <div className="registration-dialog-body performance-body">
      <label className="import-image-type">Scenario<select value={scenario} disabled={recording} onChange={(event) => setScenario(event.currentTarget.value as PerformanceScenario)}>
        {(["Open viewer", "Dissection slider", "Modality switch", "Tractogram navigation"] as const).map((value) => <option key={value}>{value}</option>)}</select></label>
      <div className="performance-actions"><button type="button" disabled={recording} onClick={() => startPerformanceRecording(scenario)}><Play size={14} />Start recording</button>
        <button type="button" disabled={!recording} onClick={stopPerformanceRecording}><Square size={14} />Stop recording</button></div>
      {recording && <p role="status">Recording · 2 min maximum</p>}
      {report && <dl className="performance-results">
        <dt>Scenario</dt><dd>{report.scenario}</dd><dt>Duration</dt><dd>{number(report.duration_ms / 1000, "s")}</dd>
        <dt title="95th percentile of visible-tab requestAnimationFrame intervals, not 3D rendering FPS.">UI frame interval · p95</dt><dd>{number(report.ui_frame_intervals.p95_ms, "ms")}</dd>
        <dt>UI intervals above 50 ms</dt><dd>{report.ui_frame_intervals.over_50_ms}</dd>
        <dt title="Only available in browsers supporting the Long Tasks API.">Long tasks</dt><dd>{typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes.includes("longtask") ? report.long_tasks.count : "Unavailable"}</dd>
        <dt title="JavaScript heap only, not total browser RAM or GPU memory. Browser support varies.">JS heap · end</dt><dd>{number(report.js_heap_bytes.end === null ? null : report.js_heap_bytes.end / 1024 ** 2, "MiB")}</dd>
        <dt title="JavaScript heap sampled once per second; short peaks can be missed.">JS heap · sampled peak</dt><dd>{number(report.js_heap_bytes.sampled_peak === null ? null : report.js_heap_bytes.sampled_peak / 1024 ** 2, "MiB")}</dd>
        <dt>Completed viewer loads</dt><dd>{report.loads.length}</dd>
        <dt>Loads still pending</dt><dd>{report.pending_loads_at_stop}</dd>
      </dl>}
    </div>
    <footer className="registration-dialog-actions"><button type="button" disabled={!report} onClick={exportReport}><Download size={14} />Export measurements</button><button type="button" onClick={onClose}>{recording ? "Continue in background" : "Close"}</button></footer>
  </section></div>;
}
