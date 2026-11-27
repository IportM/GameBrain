export default function NativeDataNavigation({ active, disabled = false, onImage, onData }: {
  active: "image" | "data"; disabled?: boolean; onImage: () => void; onData: () => void;
}) {
  return <nav className="native-data-navigation" role="tablist" aria-label="Subject data">
    <button type="button" role="tab" aria-selected={active === "image"} disabled={disabled} onClick={onImage}>Image</button>
    <button type="button" role="tab" aria-selected={active === "data"} disabled={disabled} onClick={onData}>My data</button>
  </nav>;
}
