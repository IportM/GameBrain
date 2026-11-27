import { useEffect, useState } from "react";
import { BufferAttribute, BufferGeometry, type Plane } from "three";
import type { TractogramData } from "./nativeTractSlice";
import { tractDirectionColors, tractLinearColors, type TractColorMode } from "./tractDirectionColors";

export type NativeTractogram = {
  id: string; name: string; source_file: string;
  point_count: number; streamline_count: number; segment_count: number;
};

export default function NativeTractogramLines({ entry, visible, color, clipping, onError, onData, renderOrder, colorMode }: {
  entry: NativeTractogram; visible: boolean; color: string; clipping: Plane | null; colorMode: TractColorMode;
  onError: (id: string, message: string) => void;
  onData: (id: string, data: TractogramData) => void;
  renderOrder: number;
}) {
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let prepared: BufferGeometry | null = null;
    const load = async (file: string) => {
      const response = await fetch(`/api/import/tractograms/${entry.id}/${file}.bin`, { signal: controller.signal });
      if (!response.ok) throw new Error("Could not load tractogram.");
      return response.arrayBuffer();
    };
    void Promise.all([load("positions"), load("offsets")]).then(([positions, offsets]) => {
      if (controller.signal.aborted) return;
      if (positions.byteLength !== entry.point_count * 12 || offsets.byteLength !== (entry.streamline_count + 1) * 4) throw new Error("Invalid tractogram dimensions.");
      const starts = new Uint32Array(offsets);
      if (starts[0] !== 0 || starts[starts.length - 1] !== entry.point_count
        || entry.segment_count !== entry.point_count - entry.streamline_count) throw new Error("Invalid trajectory offsets.");
      const indices = new Uint32Array(entry.segment_count * 2);
      let offset = 0;
      for (let line = 0; line < entry.streamline_count; line++) {
        if (starts[line + 1] <= starts[line] + 1 || starts[line + 1] > entry.point_count) throw new Error("Invalid trajectory length.");
        for (let point = starts[line]; point < starts[line + 1] - 1; point++) {
          indices[offset++] = point;
          indices[offset++] = point + 1;
        }
      }
      const points = new Float32Array(positions);
      prepared = new BufferGeometry();
      prepared.setAttribute("position", new BufferAttribute(points, 3));
      prepared.setAttribute("color", new BufferAttribute(tractLinearColors(tractDirectionColors(points, starts)), 3, true));
      prepared.setIndex(new BufferAttribute(indices, 1));
      prepared.computeBoundingSphere();
      onData(entry.id, { positions: points, offsets: starts });
      setGeometry(prepared);
    }).catch((error) => { if (!controller.signal.aborted) onError(entry.id, error instanceof Error ? error.message : "Tractogram unavailable."); });
    return () => { controller.abort(); prepared?.dispose(); };
  }, [entry.id, entry.point_count, entry.segment_count, entry.streamline_count, onError, onData]);
  if (!geometry) return null;
  // Draw after the translucent context, without disabling opaque slice occlusion.
  return <lineSegments geometry={geometry} visible={visible} renderOrder={renderOrder} raycast={() => undefined}>
    <lineBasicMaterial key={colorMode} color={colorMode === "direction" ? "#ffffff" : color} vertexColors={colorMode === "direction"} transparent opacity={0.95} depthTest depthWrite={false} toneMapped={false} clippingPlanes={clipping ? [clipping] : []} />
  </lineSegments>;
}
