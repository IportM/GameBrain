import { useEffect, useRef, type ComponentRef } from "react";
import { useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { MOUSE } from "three";
import { saveSpaceSetting } from "./nativeSpaceContext";

type CameraView = { position: [number, number, number]; target: [number, number, number]; revision: string };
export type CameraViewStore = Record<string, CameraView | null>;
const DEFAULT_POSITION: [number, number, number] = [15, 13, 16];

export default function ViewerOrbitControls({ source, views, resetRevision, revision = "", defaultPosition = DEFAULT_POSITION,
  minDistance = 8, maxDistance = 50, enableDamping = true }: {
  source: string; views: { current: CameraViewStore }; resetRevision: number; revision?: string;
  defaultPosition?: [number, number, number]; minDistance?: number; maxDistance?: number; enableDamping?: boolean;
}) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const { camera } = useThree();
  const lastReset = useRef(resetRevision);
  useEffect(() => {
    if (lastReset.current !== resetRevision) {
      views.current[source] = null;
      lastReset.current = resetRevision;
    }
    const candidate = views.current[source];
    const saved = candidate?.revision === revision ? candidate : null;
    camera.position.set(...(saved?.position ?? defaultPosition));
    controls.current?.target.set(...(saved?.target ?? [0, 0, 0]));
    controls.current?.update();
  }, [camera, source, views, resetRevision, revision, defaultPosition]);
  return <OrbitControls ref={controls} makeDefault enablePan enableDamping={enableDamping}
    minDistance={minDistance} maxDistance={maxDistance} dampingFactor={.08}
    mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.PAN }}
    onChange={() => {
      if (!controls.current) return;
      views.current[source] = { position: camera.position.toArray() as [number, number, number],
        target: controls.current.target.toArray() as [number, number, number], revision };
      saveSpaceSetting("cameraViews", views.current);
    }} />;
}
