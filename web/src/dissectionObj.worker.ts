import { Mesh } from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import type { ObjMeshData } from "./dissectionObjGeometry";

self.onmessage = async (event: MessageEvent<Blob>) => {
  try {
    const scene = new OBJLoader().parse(await event.data.text());
    const meshes: ObjMeshData[] = [], transfer: ArrayBuffer[] = [];
    scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const data: ObjMeshData = { position: object.geometry.getAttribute("position").array as Float32Array };
      for (const name of ["normal", "uv"] as const) {
        const attribute = object.geometry.getAttribute(name);
        if (attribute) data[name] = attribute.array as Float32Array;
      }
      meshes.push(data);
      for (const array of Object.values(data)) transfer.push(array.buffer as ArrayBuffer);
    });
    if (!meshes.length) throw new Error("No triangle surface in this OBJ.");
    self.postMessage({ meshes }, { transfer });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "OBJ decoding failed." });
  }
};
