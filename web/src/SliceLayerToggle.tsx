import { useI18n } from "./i18n";

export default function SliceLayerToggle({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useI18n();
  return <label><input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
    <span className="layer-color is-allen" aria-hidden="true" /><span>{t("Régions")}</span>
  </label>;
}
