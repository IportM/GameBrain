import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compiledModule } from "./render-module.mjs";
const { createNativeSpaces, MAX_NATIVE_SPACES } = await import(compiledModule(new URL("../server/nativeSpaces.ts", import.meta.url)));
const context = await import(compiledModule(new URL("../src/nativeSpaceContext.ts", import.meta.url)));
const storage = () => {
  const map = new Map();
  return { get length() { return map.size; }, key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: (key) => map.delete(key) };
};
const library = (id) => ({ activeId: id, spaces: [], limit: 5 });

test("spaces recover older imports, ignore incomplete outputs, keep independent data and persist the active pointer", () => {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-spaces-"));
  try {
    const spaces = createNativeSpaces(root);
    assert.deepEqual(spaces.list(), []);
    for (let i = 0; i < MAX_NATIVE_SPACES + 1; i++) {
      const output = join(root, `space-${i}`, "web"); mkdirSync(output, { recursive: true });
      writeFileSync(join(output, "manifest.json"), JSON.stringify({ shape: [4, 5, 6], import_mode: i ? "native" : "anatomical" }));
      writeFileSync(join(root, `space-${i}`, "calculation.txt"), `independent ${i}`);
    }
    mkdirSync(join(root, "incomplete", "web"), { recursive: true });
    assert.equal(spaces.list().length, 6);
    assert.equal(spaces.canAdd(), false);
    spaces.remember(spaces.output("space-0"), "RARE.nii.gz", 123);
    spaces.setActive("space-0");
    assert.equal(createNativeSpaces(root).active().id, "space-0");
    assert.equal(spaces.active().experimentId, 123);
    assert.equal(spaces.active().name, "RARE.nii.gz");
    spaces.setActive("space-1");
    assert.equal(readFileSync(join(root, "space-0", "calculation.txt"), "utf8"), "independent 0");
    assert.equal(existsSync(join(root, "space-5")), true);
    for (const id of ["../escape", "space-0/../space-1", "missing", "incomplete"]) assert.throws(() => spaces.setActive(id));
    assert.throws(() => spaces.output("../escape"));
    spaces.setActive(null); assert.equal(createNativeSpaces(root).active(), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("per-space view settings, sets and camera values survive switching without image buffers", () => {
  const target = storage();
  context.initializeNativeSpaceContext(library("rare"), target);
  context.saveSpaceSetting("regions", new Set([12, 42]));
  context.saveSpaceSetting("camera", { position: [1, 2, 3] });
  assert.equal(context.flushSpaceSettings(), true);
  context.initializeNativeSpaceContext(library("fa"), target);
  assert.equal(context.readSpaceSetting("camera", null), null);
  context.saveSpaceSetting("camera", { position: [4, 5, 6] }); context.flushSpaceSettings();
  context.initializeNativeSpaceContext(library("rare"), target);
  assert.deepEqual(context.readSpaceSetting("regions", null), new Set([12, 42]));
  assert.deepEqual(context.readSpaceSetting("camera", null), { position: [1, 2, 3] });
  assert.match(context.scopedSpaceAsset("/api/image?v=1#flip-x"), /v=1&space=rare#flip-x$/);
  assert.deepEqual(context.nativeSpaceHeaders(), { "X-GameBrain-Space": "rare" });
  context.saveSpaceSetting("volume", new Float32Array(2));
  assert.equal(context.flushSpaceSettings(), false);
  context.clearSpaceSettings();
  assert.equal(target.length, 1);
  context.initializeNativeSpaceContext(library("fa"), target);
  context.clearSpaceSettings(true); assert.equal(target.length, 0);
});

test("storage failures and oversized settings do not silently allow a lossy switch", () => {
  const target = storage(); target.setItem = () => { throw new Error("quota"); };
  context.initializeNativeSpaceContext(library("fa"), target);
  context.saveSpaceSetting("mode", "slice"); assert.equal(context.flushSpaceSettings(), false);
  context.initializeNativeSpaceContext(library("fa"), storage());
  context.saveSpaceSetting("large", "x".repeat(100_001)); assert.equal(context.flushSpaceSettings(), false);
  context.clearSpaceSettings();
});
