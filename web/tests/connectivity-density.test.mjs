import assert from "node:assert/strict";
import { test } from "node:test";
import { thresholdDensityLabel, thresholdDensityPercent } from "../src/connectivityDensity.ts";

test("density labels invert the existing projection and injection display transforms", () => {
  for (const density of [.0001, .003, .01, .1, 1]) {
    const threshold = Math.log1p(density * 1000) / Math.log1p(1000);
    assert.ok(Math.abs(thresholdDensityPercent(threshold, "projection") - density * 100) < 1e-10);
  }
  for (const density of [.01, .04, .25, 1]) {
    assert.ok(Math.abs(thresholdDensityPercent(Math.sqrt(density), "injection") - density * 100) < 1e-10);
  }
  assert.ok(Math.abs(thresholdDensityPercent(.2, "projection") - .2982) < .0001);
});

test("display floors and both layers are explicit instead of a misleading visual percentage", () => {
  assert.equal(thresholdDensityLabel(0, true, true), "P 0.01% / I 1%");
  assert.equal(thresholdDensityLabel(.2, true, false), "P 0.298%");
  assert.equal(thresholdDensityLabel(.2, false, true), "I 4%");
  assert.equal(thresholdDensityLabel(.2, true, true), "P 0.298% / I 4%");
  assert.equal(thresholdDensityLabel(0, false, false), "P 0.01%");
});
