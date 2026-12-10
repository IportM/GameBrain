import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";

const SettingsContext = createContext<{ active: string | null; toggle: (id: string) => void } | null>(null);

export function SliceSettings({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<string | null>(null);
  return <SettingsContext.Provider value={{ active, toggle: (id) => setActive((current) => current === id ? null : id) }}>
    <div className="slice-settings-dock" aria-label="Slice layers and settings">{children}</div>
  </SettingsContext.Provider>;
}

export function SliceSettingsSection({ id, label, controls, children }: {
  id: string; label: string; controls?: ReactNode; children: ReactNode;
}) {
  const context = useContext(SettingsContext);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  if (!context) return <>{children}</>;
  const open = context.active === id;
  return <div className="slice-settings-section">
    <div className="slice-settings-entry">
      {controls}
      <button ref={trigger} type="button" data-slice-settings={id} className={`slice-settings-trigger${open ? " is-active" : ""}`}
        aria-label={`${label} settings`} title={`${label} settings`} aria-expanded={open} aria-controls={panelId}
        onClick={() => context.toggle(id)}>
        {!controls && <span>{label}</span>}<SlidersHorizontal size={14} aria-hidden="true" />
      </button>
    </div>
    <section id={panelId} hidden={!open} className="slice-settings-panel" aria-label={`${label} settings`}>
      <div className="slice-settings-panel-heading"><strong>{label}</strong>
        <button type="button" className="tool-icon-button" title="Close settings" aria-label={`Close ${label.toLowerCase()} settings`} onClick={() => { context.toggle(id); trigger.current?.focus(); }}><X size={14} aria-hidden="true" /></button>
      </div>
      {children}
    </section>
  </div>;
}
