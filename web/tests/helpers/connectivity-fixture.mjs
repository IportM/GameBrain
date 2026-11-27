import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function experiment(root, id, resolution = 50, volumeResolution = 100, preparationVersion = 2, manifestName = "manifest.json") {
  const overlayFormat = preparationVersion >= 3 ? "png" : "webp";
  const web = join(root, String(id), "web");
  mkdirSync(join(web, "volumes"), { recursive: true });
  for (const layer of ["projection", "injection"]) {
    writeFileSync(join(web, "volumes", `${layer}.bin`), new Uint8Array([1]));
    for (const plane of ["coronal", "sagittal", "axial"]) {
      const directory = join(web, "overlays", layer, plane);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, `${plane}-000.${overlayFormat}`), "synthetic test placeholder");
    }
  }
  writeFileSync(join(web, manifestName), JSON.stringify({
    experiment_id: id, overlay_format: overlayFormat, preparation_version: preparationVersion, resolution_um: resolution, volume_resolution_um: volumeResolution, volume_shape: [1, 1, 1],
    slice_counts: { coronal: 1, sagittal: 1, axial: 1 },
  }));
  return web;
}
