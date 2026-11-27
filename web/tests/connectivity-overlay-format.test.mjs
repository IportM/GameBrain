import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { compiledModule } from "./render-module.mjs";

const { connectivityOverlayUrl, nativeConnectivityOverlayUrl } = await import(compiledModule(new URL("../src/viewerUrls.ts", import.meta.url)));
const { detailedAnnotationMaskUrl, detailedAnnotationOutlineUrl } = await import(compiledModule(new URL("../src/detailedAnnotations.ts", import.meta.url)));

test("the Allen picking mask, outlines and experiment use the same nearest 25 um slice on all three grids", () => {
  for (const plane of ["coronal", "sagittal", "axial"]) {
    const grid = (resolution) => JSON.parse(readFileSync(new URL(`../public/atlas/slices/${resolution}/${plane}/manifest.json`, import.meta.url)));
    const detailed = grid(25);
    const experiment = { experiment_id: 42, resolution_um: 25, slice_counts: { [plane]: detailed.count } };
    for (const resolution of [50, 10, 25]) {
      const source = grid(resolution);
      for (let i = 0; i < source.count; i++) {
        const nearest = Math.min(detailed.last_index, Math.round(i * source.resolution_um / detailed.resolution_um));
        const name = plane + "-" + String(nearest).padStart(3, "0");
        assert.ok(detailedAnnotationMaskUrl(plane, i, resolution).endsWith("/" + name + ".png"), `${plane} @${resolution} index ${i}: expected ${name}`);
        assert.ok(detailedAnnotationOutlineUrl(plane, i, resolution).endsWith("/" + name + ".webp"));
        assert.ok(connectivityOverlayUrl("injection", plane, i, resolution, experiment, null).includes("/" + name + ".webp?"));
      }
    }
  }
});

test("Allen overlays use the manifest format, with WebP fallback for old experiments", () => {
  const manifest = { experiment_id: 42, resolution_um: 25, slice_counts: { coronal: 528 } };
  assert.match(connectivityOverlayUrl("projection", "coronal", 20, 50, manifest, "v1"), /coronal-040\.webp\?/);
  assert.match(connectivityOverlayUrl("projection", "coronal", 20, 50, { ...manifest, overlay_format: "png" }, "v2"), /coronal-040\.png\?/);
});

test("native overlays and prefetch support both old WebP and new lossless PNG", () => {
  const args = ["injection", "axial", 19, "v1", 42, "native1"];
  assert.match(nativeConnectivityOverlayUrl(...args), /axial-019\.webp\?/);
  assert.match(nativeConnectivityOverlayUrl(...args, { overlay_format: "png" }), /axial-019\.png\?/);
});

test("only legacy native sagittal layers need horizontal correction", () => {
  for (const layer of ["projection", "injection"]) {
    for (const plane of ["coronal", "sagittal", "axial"]) {
      const args = [layer, plane, 2, "exp", 42, "native"];
      for (const format of ["png", "webp"]) {
        assert.equal(nativeConnectivityOverlayUrl(...args, { overlay_format: format }).endsWith("#flip-x"), plane === "sagittal");
        assert.ok(!nativeConnectivityOverlayUrl(...args, { overlay_format: format, overlay_orientation: "native-slice" }).includes("#"));
      }
      assert.ok(!connectivityOverlayUrl(layer, plane, 2, 25, { experiment_id: 42, resolution_um: 25, slice_counts: { [plane]: 8 } }, "exp").includes("#"));
    }
  }
});
