import assert from "node:assert/strict";
import { test } from "node:test";
import { suggestedImageType } from "../src/imageImportType.ts";

test("only explicit FA and RARE tokens suggest an import type", () => {
  assert.equal(suggestedImageType("119_model-tensor_param-fa_dwimap.nii.gz"), "native");
  assert.equal(suggestedImageType("sub-08_ses-1_RARE.nii.gz"), "allen");
  assert.equal(suggestedImageType("119_model-tensor_param-rgb_dwimap.nii.gz"), "rgb");
  assert.equal(suggestedImageType("FA_RGB.nii.gz"), "");
  for (const name of ["brain.nii.gz", "surface.nii", "FARE.nii", "RARE_FA.nii.gz"]) {
    assert.equal(suggestedImageType(name), "");
  }
});
