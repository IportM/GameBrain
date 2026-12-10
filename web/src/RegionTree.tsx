import { useI18n } from "./i18n";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, ChevronRight, LockKeyhole } from "lucide-react";

import type { DetailedAnnotationStructure } from "./detailedAnnotations";
import type { Hemisphere, SelectedRegion } from "./regionSelection";

type RegionTreeProps = {
  label?: string; identifierLabel?: string;
  colorHint?: string;
  onHover: (structure: DetailedAnnotationStructure | null, hemisphere?: Hemisphere) => void;
  onSelect: (structure: DetailedAnnotationStructure, additive?: boolean, hemisphere?: Hemisphere) => void;
  search: string;
  selectedId: number | null;
  selectedIds?: ReadonlySet<number>;
  selectedSides?: ReadonlyMap<number, string>;
  hemisphereControls?: boolean;
  selections?: readonly SelectedRegion[];
  structures: DetailedAnnotationStructure[];
};

function RegionTreeComponent({
  label, identifierLabel = "Allen", colorHint,
  onHover,
  onSelect,
  search,
  selectedId,
  selectedIds,
  selectedSides,
  hemisphereControls = false,
  selections = [],
  structures,
}: RegionTreeProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const selectedRowRef = useRef<HTMLDivElement>(null);
  const { childrenByParent, roots, structureById } = useMemo(() => {
    const byId = new Map(structures.map((structure) => [structure.id, structure]));
    const children = new Map<number | null, DetailedAnnotationStructure[]>();
    for (const structure of structures) {
      const parentId = structure.parentId !== null && byId.has(structure.parentId)
        ? structure.parentId
        : null;
      const siblings = children.get(parentId) ?? [];
      siblings.push(structure);
      children.set(parentId, siblings);
    }
    for (const siblings of children.values()) {
      siblings.sort((left, right) => left.name.localeCompare(right.name, "en"));
    }
    return {
      childrenByParent: children,
      roots: children.get(null) ?? [],
      structureById: byId,
    };
  }, [structures]);

  useEffect(() => {
    setExpanded((current) => {
      if (current.size > 0) return current;
      return new Set(
        structures
          .filter((structure) => structure.path.length <= 2)
          .map((structure) => structure.id),
      );
    });
  }, [structures]);

  useEffect(() => {
    if (selectedId === null) return;
    const selected = structureById.get(selectedId);
    if (!selected) return;
    setExpanded((current) => {
      const missingAncestor = selected.path.some((id) => !current.has(id));
      return missingAncestor ? new Set([...current, ...selected.path]) : current;
    });
  }, [selectedId, structureById]);

  useEffect(() => {
    if (selectedId === null) return;
    const frame = requestAnimationFrame(() => {
      selectedRowRef.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, selectedId]);

  const normalizedSearch = search.trim().toLocaleLowerCase("en");
  const searchVisibleIds = useMemo(() => {
    if (!normalizedSearch) return null;
    const visible = new Set<number>();
    for (const structure of structures) {
      const haystack = `${structure.name} ${structure.acronym} ${structure.id}`
        .toLocaleLowerCase("en");
      if (!haystack.includes(normalizedSearch)) continue;
      for (const id of structure.path) {
        if (structureById.has(id)) visible.add(id);
      }
    }
    return visible;
  }, [normalizedSearch, structureById, structures]);

  const rows: Array<{ depth: number; structure: DetailedAnnotationStructure }> = [];
  const append = (structure: DetailedAnnotationStructure, depth: number) => {
    if (searchVisibleIds && !searchVisibleIds.has(structure.id)) return;
    rows.push({ depth, structure });
    const isOpen = searchVisibleIds !== null || expanded.has(structure.id);
    if (!isOpen) return;
    for (const child of childrenByParent.get(structure.id) ?? []) {
      append(child, depth + 1);
    }
  };
  for (const root of roots) {
    if (root.id === 997) {
      for (const child of childrenByParent.get(root.id) ?? []) append(child, 0);
    } else {
      append(root, 0);
    }
  }

  if (rows.length === 0) {
    return <p className="region-search-empty">{t("Aucune annotation trouvée")}</p>;
  }

  return (
    <div className="region-tree-shell">
      <div className="region-tree" role="tree" aria-multiselectable={true} aria-label={label ?? t("Arborescence des régions Allen")}>
      {rows.map(({ depth, structure }) => {
        const children = childrenByParent.get(structure.id) ?? [];
        const isExpanded = searchVisibleIds !== null || expanded.has(structure.id);
        const isSelected = selectedIds?.has(structure.id) ?? selectedId === structure.id;
        return (
          <div
            className={`region-tree-row${isSelected ? " is-selected" : ""}${hemisphereControls ? " has-hemisphere-controls" : ""}`}
            key={structure.id}
            ref={selectedId === structure.id ? selectedRowRef : undefined}
            onPointerEnter={() => onHover(structure, "both")}
            onPointerLeave={() => onHover(null)}
            role="treeitem"
            aria-level={depth + 1}
            aria-selected={isSelected}
            aria-expanded={children.length > 0 ? isExpanded : undefined}
            style={{ "--tree-depth": Math.min(depth, 6) } as CSSProperties}
          >
            {children.length > 0 ? (
              <button
                type="button"
                className="region-tree-toggle"
                aria-label={`${isExpanded ? t("Réduire") : t("Développer")} ${structure.name}`}
                onClick={() => {
                  setExpanded((current) => {
                    const next = new Set(current);
                    if (next.has(structure.id)) next.delete(structure.id);
                    else next.add(structure.id);
                    return next;
                  });
                }}
              >
                {isExpanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
              </button>
            ) : (
              <span className="region-tree-toggle-spacer" />
            )}
            <span
              className="color-swatch"
              title={colorHint}
              style={{ backgroundColor: structure.color }}
              aria-hidden="true"
            />
            <button
              type="button"
              className="region-tree-select"
              title={t(`${structure.name} (${structure.acronym}) · ${identifierLabel} ${identifierLabel === "Allen" ? structure.id : structure.acronym}`)}
              onPointerEnter={() => onHover(structure, "both")}
              onFocus={() => onHover(structure, "both")}
              onBlur={() => onHover(null)}
              onClick={(event) => onSelect(structure, event.shiftKey, "both")}
            >
              <span>
                <strong>
                  {structure.acronym}
                  {isSelected && !hemisphereControls && selectedSides?.has(structure.id) && <span className="region-side-badge">{selectedSides.get(structure.id)}</span>}
                  {isSelected && <LockKeyhole size={12} aria-hidden="true" />}
                </strong>
                <small>{structure.name}</small>
              </span>
            </button>
            {hemisphereControls && <div className="region-tree-hemispheres" role="group" aria-label={`${structure.name} hemispheres`}>
              {(["left", "right"] as const).map((side) => {
                const label = side === "left" ? "Left" : "Right";
                const selected = selections.some((entry) => entry.id === structure.id && ((entry.hemisphere ?? "both") === "both" || entry.hemisphere === side));
                return <button type="button" key={side} aria-label={`${label} hemisphere: ${structure.name}`}
                  title={`${label} hemisphere: ${structure.name}`} aria-pressed={selected}
                  onPointerEnter={() => onHover(structure, side)}
                  onPointerLeave={() => onHover(structure, "both")}
                  onFocus={() => onHover(structure, side)} onBlur={() => onHover(null)}
                  onClick={(event) => onSelect(structure, event.shiftKey, side)}>{side === "left" ? "L" : "R"}</button>;
              })}
            </div>}
          </div>
        );
      })}
      </div>
    </div>
  );
}

export default memo(RegionTreeComponent);
