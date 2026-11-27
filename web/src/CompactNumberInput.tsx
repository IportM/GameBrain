import { useState } from "react";

export function formatCompactNumber(value: number) {
  return Number(value.toPrecision(6)).toString();
}

export default function CompactNumberInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return <input type="number" step="any" value={draft ?? formatCompactNumber(value)} title={String(value)}
    onFocus={() => setDraft(String(value))}
    onChange={(event) => {
      setDraft(event.currentTarget.value);
      const next = event.currentTarget.valueAsNumber;
      if (Number.isFinite(next)) onChange(next);
    }}
    onBlur={() => setDraft(null)}
    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}
