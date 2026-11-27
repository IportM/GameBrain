import { useId, type CSSProperties } from "react";

export default function RegistrationBlendControls({ blend, onChange, referenceLabel }: {
  blend: number;
  onChange: (value: number) => void;
  referenceLabel: string;
}) {
  const id = useId();
  return <div className="registration-qc-controls">
    <label htmlFor={id}>Allen overlay</label>
    <output htmlFor={id}>{blend}%</output>
    <input id={id} type="range" className="viewer-range" min="0" max="100" step="1"
      value={blend} onChange={(event) => onChange(Number(event.target.value))}
      style={{ "--range-progress": `${blend}%` } as CSSProperties} />
    <div className="registration-qc-limits"><span>{referenceLabel}</span><span>Registered Allen</span></div>
  </div>;
}
