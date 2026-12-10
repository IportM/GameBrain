import type { NativeSpaceLibrary } from "./nativeSpaceContext";

export default function NativeSpaceSwitcher({ library, busy, onSelect }: {
  library: NativeSpaceLibrary | null; busy: boolean; onSelect: (id: string) => void;
}) {
  if (!library || library.spaces.length < 2) return null;
  return <label className="native-space-quick-switch"><span>Space</span>
    <select aria-label="Native space" title={library.spaces.find((space) => space.id === library.activeId)?.name}
      value={library.activeId ?? ""} disabled={busy} onChange={(event) => onSelect(event.currentTarget.value)}>
      {library.spaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
    </select>
  </label>;
}
