import { useFrame, useThree } from "@react-three/fiber";
import { viewerPerformance } from "./viewerPerformance";

export default function ViewerPerformanceProbe({ view }: { view: "allen" | "native" | "dissection" }) {
  const gl = useThree((state) => state.gl);
  useFrame(() => {
    const target = viewerPerformance.getSnapshot();
    if (!target.recording) return;
    queueMicrotask(() => {
      if (viewerPerformance.getSnapshot() === target) viewerPerformance.renderer(view, { geometries: gl.info.memory.geometries, textures: gl.info.memory.textures,
        calls: gl.info.render.calls, triangles: gl.info.render.triangles, lines: gl.info.render.lines, points: gl.info.render.points });
    });
  });
  return null;
}
