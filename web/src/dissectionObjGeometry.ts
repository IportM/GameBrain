import { BufferAttribute, BufferGeometry, Group, Mesh, type Material } from "three";
import type { DissectionStage } from "./dissectionData";

export type ObjMeshData = { position: Float32Array; normal?: Float32Array; uv?: Float32Array };

export function estimatedObjBytes(stage: DissectionStage) {
  // OBJLoader expands faces to non-indexed triangles. Include the photographic texture
  // and its mipmaps; parser scratch memory and GPU copies are additional costs.
  return stage.triangles * 3 * 32 + Math.ceil(stage.texture_size[0] * stage.texture_size[1] * 4 * 4 / 3);
}

export function objCachePolicy(deviceMemory?: number) {
  return deviceMemory !== undefined && deviceMemory <= 4
    ? { budget: 1024 ** 3, entries: 1, prefetch: false }
    : { budget: 1.75 * 1024 ** 3, entries: 2, prefetch: true };
}

export function restoreObjMeshes(meshes: ObjMeshData[], material: Material) {
  const scene = new Group();
  for (const data of meshes) {
    const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(data.position, 3));
    if (data.normal) geometry.setAttribute("normal", new BufferAttribute(data.normal, 3));
    if (data.uv) geometry.setAttribute("uv", new BufferAttribute(data.uv, 2));
    scene.add(new Mesh(geometry, material));
  }
  return scene;
}
