import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, BookOpen, CircleHelp, Focus, List, Minus, Maximize2, X } from "lucide-react";
import { HELP_GUIDES, helpPanelPosition, validHelpProgress, type HelpProgress } from "./helpGuides";
import "./guidedHelp.css";

const storageKey = "gamebrain:guided-help";
function savedProgress() {
  try { return validHelpProgress(JSON.parse(sessionStorage.getItem(storageKey) ?? "null")); } catch { return null; }
}
function visible(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== "hidden";
}
export function helpTarget(selectors: string[]) {
  const dialog = Array.from(document.querySelectorAll<HTMLElement>("[role='dialog']:not([data-guided-help])")).filter(visible).at(-1);
  for (const selector of selectors) {
    const target = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((element) => visible(element) && (!dialog || dialog.contains(element)));
    if (target) return target;
  }
  return null;
}

export default function GuidedHelp() {
  const [menu, setMenu] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [progress, setProgress] = useState<HelpProgress | null>(savedProgress);
  const [rect, setRect] = useState<{ left: number; top: number; right: number; bottom: number; width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState({ width: 1024, height: 768 });
  const [panelHeight, setPanelHeight] = useState(280);
  const panel = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const target = useRef<HTMLElement | null>(null);
  const guide = HELP_GUIDES.find((entry) => entry.id === progress?.guide);
  const step = guide && progress ? guide.steps[progress.index] : undefined;
  const close = useCallback(() => { setMenu(false); setProgress(null); trigger.current?.focus(); }, []);

  useEffect(() => {
    try { if (progress) sessionStorage.setItem(storageKey, JSON.stringify(progress)); else sessionStorage.removeItem(storageKey); } catch { /* Help also works without storage. */ }
  }, [progress]);
  useEffect(() => {
    if (!menu && !progress) return;
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    };
    document.addEventListener("keydown", keyboard, true);
    return () => document.removeEventListener("keydown", keyboard, true);
  }, [menu, Boolean(progress), close]);
  useEffect(() => { if (menu || step) panel.current?.focus({ preventScroll: true }); }, [menu, progress?.guide, progress?.index]);
  useEffect(() => {
    if (!panel.current) return;
    const observer = new ResizeObserver(() => setPanelHeight(panel.current?.getBoundingClientRect().height ?? 280));
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, [menu, Boolean(step)]);
  useLayoutEffect(() => {
    if (!step || menu) { target.current = null; setRect(null); return; }
    let frame = 0;
    const measure = () => {
      frame = 0;
      setViewport((previous) => previous.width === innerWidth && previous.height === innerHeight ? previous : { width: innerWidth, height: innerHeight });
      if (step.advanceWhen && helpTarget([step.advanceWhen])) {
        setProgress((previous) => previous && previous.guide === guide!.id && previous.index === progress!.index ? { ...previous, index: previous.index + 1 } : previous);
        return;
      }
      target.current = helpTarget(step.targets);
      const bounds = target.current?.getBoundingClientRect();
      const next = bounds ? { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom, width: bounds.width, height: bounds.height } : null;
      setRect((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    // Observe interface changes, not rendering frames or canvas pixels.
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden", "open", "disabled"] });
    window.addEventListener("resize", schedule);
    document.addEventListener("scroll", schedule, true);
    measure();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener("resize", schedule); document.removeEventListener("scroll", schedule, true); };
  }, [step, menu]);

  const next = () => {
    if (!guide || !progress) return;
    if (progress.index + 1 === guide.steps.length) { setProgress(null); setMenu(true); }
    else setProgress({ ...progress, index: progress.index + 1 });
  };
  const width = Math.min(320, viewport.width - 24);
  const position = helpPanelPosition(rect, width, panelHeight, viewport);
  const outline = rect ? { left: Math.max(2, rect.left - 4), top: Math.max(2, rect.top - 4), right: Math.min(viewport.width - 2, rect.right + 4), bottom: Math.min(viewport.height - 2, rect.bottom + 4) } : null;
  const focusControl = () => {
    const element = target.current;
    if (!element) return;
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
    const control = element.matches("button,input,select,summary,[tabindex]") ? element : (element.closest("label") ?? element).querySelector<HTMLElement>("button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex='0']");
    (control as HTMLElement | null)?.focus({ preventScroll: true });
  };
  return <>
    <button ref={trigger} type="button" className={`global-reset-button help-trigger${menu || progress ? " is-active" : ""}`} aria-label="Help" aria-expanded={menu || Boolean(progress)} onClick={() => setMenu((value) => !value)}>
      <CircleHelp size={17} aria-hidden="true" /><span>Help</span>
    </button>
    {typeof document !== "undefined" && createPortal(<>
    {menu && <div className="help-menu-backdrop" onClick={(event) => { if (event.target === event.currentTarget) { setMenu(false); trigger.current?.focus(); } }}>
      <section ref={panel} tabIndex={-1} data-guided-help data-help-menu className="help-menu" role="dialog" aria-modal="true" aria-labelledby="help-title" onKeyDown={trapHelpTab}>
        <header><h2 id="help-title"><BookOpen size={18} aria-hidden="true" />Guided help</h2><button type="button" className="tool-icon-button" aria-label="Close help" onClick={close}><X size={16} /></button></header>
        <p>Choose a walkthrough. You control every action.</p>
        <nav aria-label="Walkthroughs">{HELP_GUIDES.map((entry) => <button key={entry.id} type="button" onClick={() => { setProgress({ guide: entry.id, index: 0 }); setMinimized(false); setMenu(false); }}>
          <span><strong>{entry.title}</strong><small>{entry.summary}</small></span><ArrowRight size={16} aria-hidden="true" />
        </button>)}</nav>
        {progress && <button type="button" className="global-reset-button" onClick={() => setMenu(false)}>Resume walkthrough</button>}
      </section>
    </div>}
    {step && progress && guide && !menu && <>
      {outline && outline.right > outline.left && outline.bottom > outline.top && <div aria-hidden="true" className="help-target-outline" style={{ left: outline.left, top: outline.top, width: outline.right - outline.left, height: outline.bottom - outline.top }} />}
      <aside ref={panel} data-guided-help tabIndex={-1} className="help-step" aria-label={minimized ? `${guide.title} walkthrough` : undefined} aria-labelledby={minimized ? undefined : "help-step-title"} style={{ ...position, width }} onKeyDown={trapHelpTab}>
        <header><span>{guide.title} · {progress.index + 1} / {guide.steps.length}</span><div className="help-step-actions"><button type="button" className="tool-icon-button" title={minimized ? "Expand walkthrough" : "Minimize walkthrough"} aria-label={minimized ? "Expand walkthrough" : "Minimize walkthrough"} onClick={() => setMinimized((value) => !value)}>{minimized ? <Maximize2 size={14} /> : <Minus size={16} />}</button><button type="button" className="tool-icon-button" aria-label="Exit walkthrough" onClick={close}><X size={16} /></button></div></header>
        {!minimized && <>
        <h2 id="help-step-title">{step.title}</h2><p>{step.text}</p>
        {!rect && <p className="help-prerequisite" role="status">{step.missing}</p>}
        <div className="help-step-tools"><button type="button" className="tool-icon-button" title="All walkthroughs" aria-label="All walkthroughs" onClick={() => setMenu(true)}><List size={16} /></button>
          <button type="button" className="tool-icon-button" title="Focus highlighted control" aria-label="Focus highlighted control" disabled={!rect} onClick={focusControl}><Focus size={16} /></button><span>Nothing is launched automatically.</span></div>
        <footer><button type="button" className="global-reset-button" disabled={progress.index === 0} onClick={() => setProgress({ ...progress, index: progress.index - 1 })}><ArrowLeft size={14} />Back</button>
          {!rect && <button type="button" className="global-reset-button" onClick={next}>Skip step</button>}
          <button type="button" className="registration-button" disabled={!rect} onClick={next}>{progress.index + 1 === guide.steps.length ? "Finish" : "Next"}<ArrowRight size={14} /></button></footer>
        </>}
      </aside>
    </>}
    </>, document.body)}
  </>;
}

function trapHelpTab(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")).filter(visible);
  const first = controls[0], last = controls.at(-1);
  if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || document.activeElement === event.currentTarget)) { event.preventDefault(); first?.focus(); }
}
