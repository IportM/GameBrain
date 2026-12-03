import assert from "node:assert/strict";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { loadModalitySlice } = await import(compiledModule(new URL("../src/modalityVolume.ts", import.meta.url)));

test("publishing a brain mask refreshes modality masks without losing quantitative slice values", async (t) => {
  let masked = false;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requests.push(url);
    const bytes = new ArrayBuffer(20);
    new Float32Array(bytes, 0, 4).set([1000, 2000, 3000, 4000]);
    new Uint8Array(bytes, 16, 4).set(masked ? [0, 1, 1, 0] : [1, 1, 1, 1]);
    return new Response(bytes, { headers: { "X-Slice-Width": "2", "X-Slice-Height": "2" } });
  });
  const first = await loadModalitySlice("synthetic-quant-map", "coronal", 1, "before-mask");
  assert.deepEqual([...first.mask], [1, 1, 1, 1]);
  assert.equal(await loadModalitySlice("synthetic-quant-map", "coronal", 1, "before-mask"), first);
  masked = true;
  const next = await loadModalitySlice("synthetic-quant-map", "coronal", 1, "with-mask");
  assert.deepEqual([...next.mask], [0, 1, 1, 0]);
  assert.deepEqual([...next.values], [...first.values]);
  assert.equal(requests.length, 2);
  assert.match(requests[1], /revision=with-mask/);
});
