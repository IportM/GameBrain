import { useEffect, useState } from "react";
import { useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Matrix4, Mesh, MeshStandardMaterial, type Group, type Plane } from "three";
import { nativeRegionMatrix } from "./nativeRegionGeometry";
import { markRegionMeshReady, prepareRegionGeometry } from "./regionMeshPerformance";
import { nativeRegionMeshUrl } from "./viewerUrls";
import { regionSelectionKey, type Hemisphere } from "./regionSelection";
import { regionClippingPlanes } from "./sceneGeometry";

function dispose(scene: Group) {
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
  });
}

export default function NativeSelectedRegion({ id, color, revision, clipping, onStatus, hemisphere = "both", highlighted = true }: {
  id: number; color: string; revision: string; clipping: Plane | null;
  hemisphere?: Hemisphere; highlighted?: boolean;
  onStatus: (key: string, message: string) => void;
}) {
  const [loaded, setLoaded] = useState<{ scene: Group; matrix: Matrix4; key: string } | null>(null);
  const invalidate = useThree((state) => state.invalidate);
  const selectionKey = regionSelectionKey({ id, detailed: true, hemisphere });
  const key = `${revision}:${selectionKey}`;
  useEffect(() => {
    const controller = new AbortController();
    let scene: Group | null = null;
    onStatus(selectionKey, "Loading region...");
    void (async () => {
      const [metadata, response] = await Promise.all([
        fetch("/api/allen-registration/native-geometry", { signal: controller.signal, cache: "no-store" }),
        fetch(nativeRegionMeshUrl(id, revision, hemisphere), { signal: controller.signal }),
      ]);
      if (!metadata.ok || !response.ok) throw new Error("Could not load the selected region.");
      const geometry = await metadata.json();
      const matrix = new Matrix4().set(...nativeRegionMatrix(geometry.direction) as Parameters<Matrix4["set"]>);
      const result = await new GLTFLoader().parseAsync(await response.arrayBuffer(), "");
      scene = result.scene;
      if (controller.signal.aborted) { dispose(scene); scene = null; return; }
      scene.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        prepareRegionGeometry(object.geometry);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
        object.material = new MeshStandardMaterial({ roughness: .65, transparent: true, opacity: .5, depthTest: true, depthWrite: false });
        object.userData.nativeRegionId = id;
        object.userData.nativeHemisphere = hemisphere;
      });
      setLoaded({ scene, matrix, key });
      markRegionMeshReady(nativeRegionMeshUrl(id, revision, hemisphere));
      onStatus(selectionKey, "");
    })().catch((error) => { if (!controller.signal.aborted) onStatus(selectionKey, error instanceof Error ? error.message : "Region unavailable."); });
    return () => { controller.abort(); if (scene) dispose(scene); };
  }, [id, revision, key, hemisphere, selectionKey, onStatus]);
  useEffect(() => {
    loaded?.scene.traverse((object) => {
      if (object instanceof Mesh) {
        const material = object.material as MeshStandardMaterial;
        material.color.set(highlighted ? color : "#858c88");
        material.emissive.set(highlighted ? color : "#000000");
        material.emissiveIntensity = highlighted ? .28 : 0;
        material.opacity = highlighted ? .85 : .5;
        object.renderOrder = (highlighted ? 6 : 4) + id / 2 ** 33 + (hemisphere === "right" ? .25 : 0);
        material.clippingPlanes = regionClippingPlanes(clipping, highlighted);
        // Opaque anatomy and slice faces occlude regions; translucent regions do not hide fibres.
        material.depthTest = true;
        object.userData.nativeHighlighted = highlighted;
        material.needsUpdate = true;
      }
    });
    invalidate();
  }, [loaded, color, clipping, invalidate, highlighted, id, hemisphere]);
  return loaded?.key === key ? <group matrix={loaded.matrix} matrixAutoUpdate={false}><primitive object={loaded.scene} /></group> : null;
}
