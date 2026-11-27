import { LockKeyhole, MousePointer2, RotateCcw, X } from "lucide-react";
import RegionTree from "./RegionTree";
import type { DetailedAnnotationStructure } from "./detailedAnnotations";
import { regionSelectionKey, type Hemisphere, type SelectedRegion } from "./regionSelection";
import { useI18n } from "./i18n";

type Region = Pick<DetailedAnnotationStructure, "id" | "name" | "acronym" | "color" | "parentName" | "parentId">;

export default function RegionSidebar({ available, structures, detailRegion, selections, selectedId, selectedIds,
  selectedSides, hemisphereControls, bilateral, onBilateral, search, onSearch, wholeBrainVisible,
  onWholeBrain, onReset, onHover, onSelect, isolated, onIsolate, onRemove, regionById }: {
  available: boolean; structures: DetailedAnnotationStructure[]; detailRegion: Region | null;
  selections: SelectedRegion[]; selectedId: number | null; selectedIds: ReadonlySet<number>;
  selectedSides: ReadonlyMap<number, string>; hemisphereControls: boolean;
  bilateral: boolean; onBilateral: (value: boolean) => void; search: string; onSearch: (value: string) => void;
  wholeBrainVisible: boolean; onWholeBrain: () => void; onReset: () => void;
  onHover: (structure: DetailedAnnotationStructure | null, hemisphere?: Hemisphere) => void;
  onSelect: (structure: DetailedAnnotationStructure, additive?: boolean, hemisphere?: Hemisphere) => void;
  isolated: boolean; onIsolate: () => void; onRemove: (entry: SelectedRegion) => void;
  regionById: ReadonlyMap<number, Region>;
}) {
  const { t } = useI18n();
  const locked = detailRegion !== null && selectedIds.has(detailRegion.id);
  return <>
    <section className={`region-picker${available ? "" : " is-hidden"}`} aria-label={t("Régions anatomiques")}>
      <div className="region-picker-heading"><span>{t("Régions")}</span><span>{structures.length} annotations</span></div>
      {hemisphereControls && <label className="bilateral-selection-toggle">
        <input type="checkbox" checked={bilateral} onChange={(event) => onBilateral(event.currentTarget.checked)} />Both hemispheres
      </label>}
      <label className="region-search"><span className="visually-hidden">{t("Rechercher une région")}</span>
        <input type="search" placeholder={t("Nom, acronyme ou identifiant")} value={search} onChange={(event) => onSearch(event.currentTarget.value)} />
      </label>
      <div className="brain-visibility-row">
        <label><input type="checkbox" checked={wholeBrainVisible} onChange={onWholeBrain} />
          <span className="color-swatch whole-brain-swatch" aria-hidden="true" /><span>{t("Cerveau complet")}</span></label>
        <button type="button" className="region-display-reset" onClick={onReset} title={t("Rétablir la visibilité des régions et quitter l'isolation")}>
          <RotateCcw size={14} aria-hidden="true" />{t("Rétablir")}
        </button>
      </div>
      <div className="region-picker-list">{structures.length ? <RegionTree onHover={onHover} onSelect={onSelect}
        search={search} selectedId={selectedId} selectedIds={selectedIds} selectedSides={selectedSides}
        hemisphereControls={hemisphereControls} selections={selections} structures={structures} />
        : <p className="region-search-empty">{t("Chargement des annotations")}</p>}
      </div>
    </section>
    {available && detailRegion && <div className="region-info-slot">
      <aside className={`region-info${isolated || locked ? " has-actions" : ""}`} aria-live="polite">
        <div className="region-info-heading"><span className="region-info-swatch" style={{ backgroundColor: detailRegion.color }} aria-hidden="true" />
          <div><p className="region-info-label">{selections.length ? <LockKeyhole size={13} aria-hidden="true" /> : <MousePointer2 size={13} aria-hidden="true" />}
            {selections.length > 1 ? `${selections.length} selections` : locked ? t("Sélection verrouillée") : t("Aperçu au survol")}</p>
            <h2>{detailRegion.name}{selections.length > 0 && selectedSides.has(detailRegion.id) ? ` · ${selectedSides.get(detailRegion.id)}` : ""}</h2>
          </div>
        </div>
        <dl><div><dt>{t("Acronyme")}</dt><dd>{detailRegion.acronym}</dd></div>
          <div><dt>{t("Identifiant")}</dt><dd>{detailRegion.id}</dd></div>
          <div><dt>{t("Couleur")}</dt><dd>{detailRegion.color.toUpperCase()}</dd></div>
          <div><dt>{t("Parent")}</dt><dd>{detailRegion.parentName ? `${detailRegion.parentName} (${detailRegion.parentId})` : t("Aucun")}</dd></div>
        </dl>
        {selections.length > 1 && <div className="region-selection-list" aria-label="Selected regions and hemispheres">
          {selections.map((entry) => {
            const region = regionById.get(entry.id);
            const side = entry.hemisphere === "left" ? "Left" : entry.hemisphere === "right" ? "Right" : "Both";
            return <button type="button" key={regionSelectionKey(entry)} title={`Remove ${region?.name ?? entry.id} (${side})`}
              aria-label={`Remove ${region?.name ?? entry.id} (${side})`} onClick={() => onRemove(entry)}>
              {region?.acronym ?? entry.id} · {side}<X size={12} aria-hidden="true" /></button>;
          })}
        </div>}
        {(isolated || locked) && <div className="region-actions"><button type="button" onClick={onIsolate} title={t("Isoler les régions sélectionnées")}>
          {isolated ? t("Retour") : t("Isoler")}</button></div>}
      </aside>
    </div>}
    {isolated && (!available || !detailRegion) && <div className="region-actions"><button type="button" onClick={onIsolate}>{t("Retour")}</button></div>}
  </>;
}
