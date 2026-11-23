import assert from "node:assert/strict";
import { test } from "node:test";
import { connectivityOverlayUrl, nativeConnectivityOverlayUrl } from "../src/viewerUrls.ts";

test("Allen overlays use the manifest format, with WebP fallback for old experiments", () => {
  const manifest = { experiment_id: 42, resolution_um: 25, slice_counts: { coronal: 528 } };
  assert.match(connectivityOverlayUrl("projection", "coronal", 20, 50, manifest, "v1"), /coronal-040\.webp\?/);
  assert.match(connectivityOverlayUrl("projection", "coronal", 20, 50, { ...manifest, overlay_format: "png" }, "v2"), /coronal-040\.png\?/);
});

test("native overlays and prefetch support both old WebP and new lossless PNG", () => {
  const args = ["injection", "axial", 19, "v1", 42, "native1"];
  assert.match(nativeConnectivityOverlayUrl(...args), /axial-019\.webp\?/);
  assert.match(nativeConnectivityOverlayUrl(...args, "png"), /axial-019\.png\?/);
});
