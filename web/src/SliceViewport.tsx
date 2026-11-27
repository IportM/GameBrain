import { useCallback, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type WheelEventHandler } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { useI18n } from "./i18n";
import { loadConnectivityPixels } from "./connectivitySliceCache";
import { anchorSliceZoom, brainBounds, frameBrain, type BrainBounds } from "./sliceFraming";
import type { ModalitySlice } from "./modalityVolume";
import type { SlicePlane } from "./atlas";
import SliceOrientation from "./SliceOrientation";

export function stepSliceZoom(current: number, direction: -1 | 1) {
  return Math.max(100, Math.min(300, current + direction * 25));
}

export function consumeSliceZoomWheel(
  event: Pick<WheelEvent, "ctrlKey" | "deltaY" | "deltaMode" | "preventDefault" | "stopPropagation">,
  accumulated: { current: number },
  change: (steps: number) => void,
) {
  if (!event.ctrlKey) { accumulated.current = 0; return; }
  event.preventDefault();
  event.stopPropagation();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1);
  accumulated.current += delta;
  const steps = Math.trunc(accumulated.current / 60);
  if (steps === 0) return;
  accumulated.current -= steps * 60;
  change(-Math.max(-3, Math.min(3, steps)));
}

export default function SliceViewport({ children, zoomEnabled = false, className = "slice-image-wrap", onWheel, busy, brainMaskSrc, brainMaskData, orientation, interactionProps }: {
  children: ReactNode;
  zoomEnabled?: boolean;
  className?: string;
  onWheel?: WheelEventHandler<HTMLDivElement>;
  busy?: boolean;
  brainMaskSrc?: string;
  brainMaskData?: ModalitySlice | null;
  orientation?: SlicePlane;
  interactionProps?: Pick<HTMLAttributes<HTMLDivElement>, "onPointerMove" | "onPointerLeave" | "onClick">;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<{ zoom: number; pan: { x: number; y: number } | null }>({ zoom: 100, pan: null });
  const zoom = view.zoom;
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const ref = useRef<HTMLDivElement>(null);
  const wheelDelta = useRef(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [bounds, setBounds] = useState<BrainBounds | null>(null);
  const transform = useCallback((value: typeof view) => {
    const framed = value.pan === null && value.zoom > 100 && bounds && size.width > 0 && size.height > 0
      ? frameBrain(bounds, size.width, size.height, value.zoom / 100) : null;
    return { zoom: value.zoom === 100 ? 1 : framed?.zoom ?? (value.pan === null && (brainMaskSrc || brainMaskData) ? 1 : value.zoom / 100),
      x: value.pan?.x ?? framed?.x ?? 0, y: value.pan?.y ?? framed?.y ?? 0,
      limit: framed ? Math.max(100, Math.min(300, framed.limit * 100)) : 300 };
  }, [bounds, size, Boolean(brainMaskSrc || brainMaskData)]);
  const zoomAt = useCallback((steps: number, anchor?: { x: number; y: number }) => {
    setView((current) => {
      const before = transform(current);
      const manual = anchor !== undefined || current.pan !== null;
      const nextZoom = Math.max(100, Math.min(manual ? 300 : before.limit, (manual ? before.zoom * 100 : current.zoom) + steps * 25));
      if (nextZoom === current.zoom) return current;
      if (nextZoom === 100) return { zoom: 100, pan: null };
      return { zoom: nextZoom, pan: manual ? anchorSliceZoom(before, nextZoom / 100, anchor ?? { x: 0, y: 0 }) : null };
    });
  }, [transform]);
  useEffect(() => {
    const element = ref.current;
    if (!zoomEnabled || !element) return;
    const handleWheel = (event: WheelEvent) => consumeSliceZoomWheel(event, wheelDelta, (steps) => {
      const rect = element.getBoundingClientRect();
      zoomAt(steps, { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 });
    });
    // React's delegated wheel handler may be passive: cancel browser zoom locally.
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [zoomEnabled, zoomAt]);
  const endDrag = useCallback(() => {
    const active = drag.current;
    drag.current = null;
    setDragging(false);
    if (active && ref.current?.hasPointerCapture(active.id)) ref.current.releasePointerCapture(active.id);
  }, []);
  useEffect(() => {
    window.addEventListener("blur", endDrag);
    return () => window.removeEventListener("blur", endDrag);
  }, [endDrag]);
  useEffect(() => {
    if (!zoomEnabled || !ref.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width - 36, height: entry.contentRect.height - 36 }));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [zoomEnabled]);
  useEffect(() => {
    if (!zoomEnabled || zoom === 100) return;
    if (brainMaskData) {
      setBounds((previous) => brainBounds(brainMaskData.mask, brainMaskData.width, brainMaskData.height) ?? previous);
      return;
    }
    if (!brainMaskSrc) return;
    const controller = new AbortController();
    void loadConnectivityPixels(brainMaskSrc, controller.signal).then(({ pixels, width, height }) => {
      if (!controller.signal.aborted) setBounds((previous) => brainBounds(pixels, width, height, 4, 3) ?? previous);
    }).catch(() => {
      // Keep the last framing while the next mask is unavailable or empty.
    });
    return () => controller.abort();
  }, [brainMaskSrc, brainMaskData, zoomEnabled, zoom > 100]);
  const currentTransform = transform(view);
  const effectiveZoom = currentTransform.zoom;
  const atLimit = zoom >= currentTransform.limit;
  return <div ref={ref} {...interactionProps} className={`${className}${zoomEnabled ? " is-zoomable" : ""}${dragging ? " is-panning" : ""}`} onWheel={onWheel} aria-busy={busy}
    onContextMenu={(event) => { if (zoomEnabled) event.preventDefault(); }}
    onPointerDownCapture={(event) => {
      if (!zoomEnabled) return;
      suppressClick.current = false;
      if ((event.target as Element).closest(".slice-zoom-controls")) return;
      if (event.button !== 1 && event.button !== 2) return;
      event.preventDefault(); event.stopPropagation();
      suppressClick.current = true;
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }}
    onPointerMoveCapture={(event) => {
      const active = drag.current;
      if (!active || active.id !== event.pointerId) return;
      event.preventDefault(); event.stopPropagation();
      if ((event.buttons & 6) === 0) { endDrag(); return; }
      const dx = event.clientX - active.x, dy = event.clientY - active.y;
      active.x = event.clientX; active.y = event.clientY;
      setView((current) => { const before = transform(current); return { zoom: before.zoom * 100, pan: { x: before.x + dx, y: before.y + dy } }; });
    }}
    onPointerUpCapture={(event) => {
      if (drag.current?.id !== event.pointerId) return;
      event.preventDefault(); event.stopPropagation(); endDrag();
    }}
    onPointerCancel={endDrag} onLostPointerCapture={endDrag}
    onClickCapture={(event) => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; } }}
    style={zoomEnabled ? { "--slice-zoom": effectiveZoom, "--slice-pan-x": `${currentTransform.x}px`, "--slice-pan-y": `${currentTransform.y}px` } as CSSProperties : undefined}>
    {children}
    {orientation && <SliceOrientation plane={orientation} />}
    {zoomEnabled && <div className="slice-zoom-controls" role="group" aria-label={t("Zoom de la coupe")}
      onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <button type="button" title={t("Dézoomer")} aria-label={t("Dézoomer")} disabled={zoom === 100}
        onClick={() => zoomAt(-1)}><Minus size={16} aria-hidden="true" /></button>
      <output aria-live="polite">{Math.round(effectiveZoom * 100)}%</output>
      <button type="button" title={t("Zoomer")} aria-label={t("Zoomer")} disabled={atLimit}
        onClick={() => zoomAt(1)}><Plus size={16} aria-hidden="true" /></button>
      <button type="button" title={t("Réinitialiser")} aria-label={t("Réinitialiser")}
        disabled={zoom === 100 && view.pan === null} onClick={() => setView({ zoom: 100, pan: null })}><RotateCcw size={14} aria-hidden="true" /></button>
    </div>}
  </div>;
}
