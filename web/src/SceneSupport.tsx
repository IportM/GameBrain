import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Edges, useTexture } from "@react-three/drei";
import {
  DoubleSide,
  Light,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Plane,
} from "three";

import { sliceUrl, type SlicePlane, type SliceResolution } from "./atlas";
import type { ImportedManifest } from "./data";
import { slicePlaneTransform, sliceSectionSide } from "./sceneGeometry";
import { useConnectivitySliceTexture, useSliceOutlineTexture } from "./useConnectivitySliceTexture";
import { CUT_SURFACE_STENCIL } from "./cutSurfaceMask";

const SELECTED_REGION_LAYER = 1;

function importedSlicePlaneTransform(
  plane: SlicePlane,
  index: number,
  manifest: ImportedManifest,
) {
  const definition = manifest.planes[plane];
  const count = manifest.slice_counts[plane];
  const offset = (index - (count - 1) / 2) * definition.spacing_mm;
  const position: [number, number, number] = plane === "coronal"
    ? [offset, 0, 0]
    : plane === "sagittal"
      ? [0, 0, offset]
      : [0, offset, 0];
  const horizontal = plane === "sagittal" ? new Vector3(-1, 0, 0) : new Vector3(0, 0, 1);
  const vertical = plane === "axial" ? new Vector3(-1, 0, 0) : new Vector3(0, -1, 0);
  const normal = plane === "coronal"
    ? new Vector3(1, 0, 0)
    : plane === "sagittal"
      ? new Vector3(0, 0, 1)
      : new Vector3(0, -1, 0);
  return {
    position,
    quaternion: new Quaternion().setFromRotationMatrix(
      new Matrix4().makeBasis(horizontal, vertical, normal),
    ),
    size: [definition.width_mm, definition.height_mm] as [number, number],
  };
}

export function ResponsiveCamera() {
  const { camera, size } = useThree();
  const positioned = useRef(false);
  const compact = size.width < 640;
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    if (!positioned.current) {
      camera.position.set(...(compact ? [23, 20, 25] : [15, 13, 16]) as [number, number, number]);
      positioned.current = true;
    }
    camera.fov = compact ? 45 : 38;
    camera.updateProjectionMatrix();
  }, [camera, compact]);
  return null;
}

export function LayeredAtlasRenderer({ overlayVisible, connectivityVisible = false }: { overlayVisible: boolean; connectivityVisible?: boolean }) {
  const { camera, gl, scene } = useThree();
  useLayoutEffect(() => {
    scene.traverse((object) => {
      if (object instanceof Light) {
        object.layers.enable(SELECTED_REGION_LAYER);
        object.layers.enable(2);
      }
    });
  }, [scene]);
  useFrame(() => {
    camera.layers.set(0);
    gl.autoClear = true;
    gl.render(scene, camera);
    if (overlayVisible || connectivityVisible) {
      const background = scene.background;
      gl.autoClear = false;
      gl.clearDepth();
      scene.background = null;
      if (overlayVisible) {
        camera.layers.set(SELECTED_REGION_LAYER);
        gl.render(scene, camera);
      }
      // Loaded experiment signal must remain readable over selected anatomy.
      if (connectivityVisible) {
        camera.layers.set(2);
        gl.render(scene, camera);
      }
      scene.background = background;
    }
    camera.layers.enableAll();
    gl.autoClear = true;
  }, 1);
  return null;
}

type SliceDisplayProps = {
  importedManifest: ImportedManifest | null;
  index: number;
  plane: SlicePlane;
  resolution: SliceResolution;
};

export function AtlasSlicePlane({
  importedManifest,
  index,
  plane,
  resolution,
  visible,
}: SliceDisplayProps & { visible: boolean }) {
  const transform = useMemo(
    () => importedManifest
      ? importedSlicePlaneTransform(plane, index, importedManifest)
      : slicePlaneTransform(plane, index, resolution),
    [importedManifest, index, plane, resolution],
  );
  return (
    <mesh position={transform.position} quaternion={transform.quaternion} visible={visible} raycast={() => undefined}>
      <planeGeometry args={transform.size} />
      <meshBasicMaterial color="#74b8d1" opacity={0.16} transparent depthWrite={false} side={DoubleSide} />
      <Edges color="#b7dce8" />
    </mesh>
  );
}

export function AtlasSliceSection({
  clippingPlane,
  annotationOutlineSrc,
  regionColorsVisible = true,
  connectivityProjectionSrc,
  connectivityInjectionSrc,
  connectivityOpacity = 1,
  connectivityThreshold = 0,
  imageUrl,
  importedManifest,
  index,
  plane,
  resolution,
}: SliceDisplayProps & {
  imageUrl?: string; clippingPlane: Plane;
  annotationOutlineSrc?: string; regionColorsVisible?: boolean;
  connectivityProjectionSrc?: string; connectivityInjectionSrc?: string;
  connectivityOpacity?: number; connectivityThreshold?: number;
}) {
  const texture = useTexture(imageUrl ?? sliceUrl(plane, index, resolution));
  const connectivityTexture = useConnectivitySliceTexture(connectivityProjectionSrc, connectivityInjectionSrc, connectivityOpacity, connectivityThreshold);
  const annotationTexture = useSliceOutlineTexture(annotationOutlineSrc);
  const transform = useMemo(
    () => importedManifest
      ? importedSlicePlaneTransform(plane, index, importedManifest)
      : slicePlaneTransform(plane, index, resolution),
    [importedManifest, index, plane, resolution],
  );
  const uniforms = useMemo(() => ({
    sliceTexture: { value: texture },
    connectivityTexture: { value: connectivityTexture ?? texture },
    hasConnectivity: { value: connectivityTexture !== null },
    annotationTexture: { value: annotationTexture ?? texture },
    hasAnnotations: { value: annotationTexture !== null },
    regionColorsVisible: { value: regionColorsVisible },
  }), [texture, connectivityTexture, annotationTexture, regionColorsVisible]);
  useEffect(() => {
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
  }, [texture]);
  return (
    <mesh position={transform.position} quaternion={transform.quaternion} userData={{ sliceSection: true }} renderOrder={2}>
      <planeGeometry args={transform.size} />
      <shaderMaterial
        {...CUT_SURFACE_STENCIL}
        uniforms={uniforms}
        side={sliceSectionSide(transform.quaternion, clippingPlane.normal, importedManifest !== null)}
        depthTest
        depthWrite
        vertexShader={`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`}
        fragmentShader={`
          uniform sampler2D sliceTexture;
          uniform sampler2D connectivityTexture;
          uniform bool hasConnectivity;
          uniform sampler2D annotationTexture;
          uniform bool hasAnnotations;
          uniform bool regionColorsVisible;
          varying vec2 vUv;
          void main() {
            vec4 sliceColor = texture2D(sliceTexture, vUv);
            if (sliceColor.a < 0.5) discard;
            if (!regionColorsVisible) sliceColor.rgb = vec3(dot(sliceColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
            if (hasConnectivity) {
              vec4 signal = texture2D(connectivityTexture, vUv);
              sliceColor.rgb = mix(sliceColor.rgb, signal.rgb, signal.a);
            }
            if (hasAnnotations) {
              vec4 outline = texture2D(annotationTexture, vUv);
              sliceColor.rgb = mix(sliceColor.rgb, outline.rgb, outline.a);
            }
            gl_FragColor = vec4(sliceColor.rgb, 1.0);
          }`}
      />
    </mesh>
  );
}
