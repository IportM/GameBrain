import { ChevronLeft, ChevronRight, Focus } from "lucide-react";
import { useI18n } from "./i18n";
import type { CSSProperties, ReactNode } from "react";
import type { ClipDirection, Slice3DMode } from "./atlas";

export function ViewerAdvancedControls({ children }: { children: ReactNode }) {
  return <details className="viewer-advanced-controls"><summary>Advanced</summary><div>{children}</div></details>;
}

export function ViewerSidebarHeader({ collapsed, onToggle, onCenter }: {
  collapsed: boolean; onToggle: () => void; onCenter: () => void;
}) {
  const { t } = useI18n();
  return <header className="viewer-sidebar-header">
    <span>{collapsed ? "3D" : t("Vue 3D")}</span>
    <div className="viewer-sidebar-actions">
      {!collapsed && <button type="button" className="sidebar-toggle" aria-label={t("Recentrer la vue 3D")}
        title={t("Recentrer la vue 3D")} onClick={onCenter}><Focus size={16} aria-hidden="true" /></button>}
      <button type="button" className="sidebar-toggle" aria-label={collapsed ? t("Ouvrir le panneau 3D") : t("Réduire le panneau 3D")}
        title={collapsed ? t("Ouvrir le panneau") : t("Réduire le panneau")} onClick={onToggle}>
        {collapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
      </button>
    </div>
  </header>;
}

export function ViewerDisplayControls({ mode, onModeChange, disabled = false, direction, sideLabels, onDirectionChange,
  opacity, onOpacityChange, opacityVisible, brainAvailable = true }: {
  brainAvailable?: boolean;
  mode: Slice3DMode | null; onModeChange: (mode: Slice3DMode) => void; disabled?: boolean;
  direction: ClipDirection; sideLabels: Record<ClipDirection, string>; onDirectionChange: (direction: ClipDirection) => void;
  opacity: number; onOpacityChange: (opacity: number) => void; opacityVisible: boolean;
}) {
  const { t } = useI18n();
  return <section className="sidebar-section">
    <p className="sidebar-section-title">{t("Affichage")}</p>
    <div className="slice-3d-mode sidebar-mode" role="group" aria-label={t("Mode de coupe 3D")}>
      {(["none", "plane", "clip"] as const).map((value) => <button type="button" key={value} disabled={disabled || (!brainAvailable && value !== "plane")}
        aria-pressed={mode === value} className={mode === value ? "is-active" : undefined} onClick={() => onModeChange(value)}>
        {value === "none" ? t("Cerveau entier") : value === "plane" ? t("Plan de coupe") : t("Cerveau coupé")}
      </button>)}
    </div>
    {mode === "clip" && <div className="clip-side-control sidebar-clip-control">
      <span>{t("Côté conservé")}</span><div role="group" aria-label={t("Côté anatomique conservé")}>
        {(["negative", "positive"] as const).map((value) => <button type="button" key={value}
          aria-pressed={direction === value} className={direction === value ? "is-active" : undefined}
          onClick={() => onDirectionChange(value)}>{sideLabels[value]}</button>)}
      </div>
    </div>}
    {opacityVisible && <div className="opacity-control">
      <div className="tool-heading"><label htmlFor="context-opacity">{t("Opacité du contexte")}</label>
        <output htmlFor="context-opacity">{Math.round(opacity * 100)}%</output></div>
      <input id="context-opacity" className="viewer-range" type="range" min="10" max="100" step="5" value={Math.round(opacity * 100)}
        style={{ "--range-progress": `${(Math.round(opacity * 100) - 10) / 90 * 100}%` } as CSSProperties}
        onChange={(event) => onOpacityChange(Number(event.currentTarget.value) / 100)} />
    </div>}
  </section>;
}
