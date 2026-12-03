import assert from "node:assert/strict";
import { test } from "node:test";
import { suggestedImageType, importTypeForManifest } from "../src/imageImportType.ts";

test("only explicit FA and RARE tokens suggest an import type", () => {
  assert.equal(suggestedImageType("119_model-tensor_param-fa_dwimap.nii.gz"), "native");
  assert.equal(suggestedImageType("sub-08_ses-1_RARE.nii.gz"), "allen");
  assert.equal(suggestedImageType("119_model-tensor_param-rgb_dwimap.nii.gz"), "rgb");
  assert.equal(suggestedImageType("FA_RGB.nii.gz"), "");
  for (const name of ["brain.nii.gz", "surface.nii", "FARE.nii", "RARE_FA.nii.gz"]) {
    assert.equal(suggestedImageType(name), "");
  }
});

test("a generic quantitative reference remains generic when an anatomical mask is added later", () => {
  assert.equal(importTypeForManifest({ mask_available: false, reference_kind: "image" }), "image");
  assert.equal(importTypeForManifest({ mask_available: true, reference_kind: "image" }), "image");
  assert.equal(importTypeForManifest({ mask_available: true }), "allen");
  assert.equal(importTypeForManifest({ import_mode: "native", native: { image_kind: "scalar" } }), "native");
});
