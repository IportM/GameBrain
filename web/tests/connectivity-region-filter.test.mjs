import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hasPrimaryInjectionInRegion } from "../src/experimentFilter.ts";

const structures = new Map([
  [985, { path: [997, 8, 315, 985] }],
  [320, { path: [997, 8, 315, 985, 320] }],
  [993, { path: [997, 8, 315, 993] }],
]);
const experiment = (primary, secondary = []) => ({
  primaryStructure: { id: primary }, injectionStructures: secondary.map((id) => ({ id })),
});

test("region markers use the primary injection, never a secondary-only match", () => {
  assert.equal(hasPrimaryInjectionInRegion(experiment(985), 985, structures), true);
  assert.equal(hasPrimaryInjectionInRegion(experiment(993, [985, 320]), 985, structures), false);
  assert.equal(hasPrimaryInjectionInRegion(experiment(null, [985]), 985, structures), false);
});

test("primary descendants are included but siblings and unrelated regions are excluded", () => {
  assert.equal(hasPrimaryInjectionInRegion(experiment(320), 985, structures), true);
  assert.equal(hasPrimaryInjectionInRegion(experiment(993), 985, structures), false);
  assert.equal(hasPrimaryInjectionInRegion(experiment(985), 320, structures), false);
  assert.equal(hasPrimaryInjectionInRegion(experiment(9999), 985, structures), false);
  assert.equal(hasPrimaryInjectionInRegion(experiment(985), 985, new Map()), true);
});

test("MOp marker IDs match the 31 experiments in the supplied Allen export", () => {
  const catalogue = JSON.parse(readFileSync(new URL("../../registration/resources/connectivity_experiments.json", import.meta.url), "utf8"));
  const expected = [100141780, 180720175, 127084296, 288169135, 584903636, 126909424,
    166082842, 100141273, 100141563, 272697944, 591612976, 156786234, 182616478,
    298273313, 277957908, 177893658, 168229113, 179641666, 297711339, 512130198,
    606250170, 298325807, 597007858, 477836675, 166461193, 310194040, 157909001,
    159651060, 179640955, 287461719, 183103805];
  const actual = catalogue.results.filter((row) => hasPrimaryInjectionInRegion(row, 985, structures)).map((row) => row.id);
  assert.deepEqual(actual.sort((a, b) => a - b), expected.sort((a, b) => a - b));
});
