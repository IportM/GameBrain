import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { installData } from "../scripts/download-data.mjs";
import { validateDataManifest, safeDataPath } from "../scripts/data-files.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gb-data-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const files = Object.fromEntries(["spc-01", "spc-02"].flatMap((specimen) => [
    [`${specimen}/pilot/model.glb`, strToU8(`${specimen} synthetic geometry`)],
    [`${specimen}/pilot/manifest.json`, strToU8(JSON.stringify({ specimen }))],
  ]));
  const zip = zipSync(files);
  const archive = { name: "bradipho-data-v1-part-001.zip", bytes: zip.length, sha256: sha(zip),
    files: Object.entries(files).map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) })) };
  const manifest = { version: 1, repository: "IportM/GameBrain", release: "bradipho-data-v1", archives: [archive] };
  return { root, files, zip, archive, manifest };
}
test("data-only install streams verified files, preserves unrelated data and skips valid local files", async (t) => {
  const { root, files, zip, manifest } = fixture(t); let requests = 0;
  const options = { root, manifest, log() {}, fetchImpl: async (url) => { requests++; assert.match(url, /^https:\/\/github.com\/IportM\/GameBrain\/releases\/download\//); return new Response(zip); } };
  const keep = join(root, "Bradipho/prepared/spc-01/custom.txt"); mkdirSync(join(keep, ".."), { recursive: true }); writeFileSync(keep, "keep");
  const first = await installData(options);
  assert.equal(first.downloaded, 4); assert.equal(requests, 1);
  for (const [path, bytes] of Object.entries(files)) assert.deepEqual(readFileSync(join(root, "Bradipho/prepared", path)), Buffer.from(bytes));
  assert.equal(readFileSync(keep, "utf8"), "keep");
  const second = await installData(options); assert.equal(second.downloaded, 0); assert.equal(second.reused, 4); assert.equal(requests, 1);
  writeFileSync(join(root, "Bradipho/prepared/spc-01/pilot/model.glb"), "broken");
  const repaired = await installData(options); assert.equal(repaired.downloaded, 1); assert.equal(repaired.reused, 3); assert.equal(requests, 2);
});
test("an incomplete network download is never installed and can be retried", async (t) => {
  const { root, zip, manifest } = fixture(t);
  await assert.rejects(installData({ root, manifest, log() {}, fetchImpl: async () => new Response(zip.subarray(0, 20)) }), /checksum/);
  assert.equal(existsSync(join(root, "Bradipho/prepared/spc-01/pilot/model.glb")), false);
  await installData({ root, manifest, log() {}, fetchImpl: async () => new Response(zip) });
  assert.equal(existsSync(join(root, "Bradipho/prepared/spc-02/pilot/model.glb")), true);
});
test("archive file corruption and unexpected paths cannot replace existing files", async (t) => {
  const { root, files, manifest } = fixture(t);
  const path = "spc-01/pilot/model.glb", target = join(root, "Bradipho/prepared", path);
  mkdirSync(join(target, ".."), { recursive: true }); writeFileSync(target, "original local file");
  const bad = zipSync({ ...files, [path]: strToU8("incorrect") });
  const changed = structuredClone(manifest); changed.archives[0].bytes = bad.length; changed.archives[0].sha256 = sha(bad);
  await assert.rejects(installData({ root, manifest: changed, log() {}, fetchImpl: async () => new Response(bad) }), /checksum|declared file size/);
  assert.equal(readFileSync(target, "utf8"), "original local file");
  const traversal = zipSync({ "../escape": strToU8("bad"), ...files });
  changed.archives[0].bytes = traversal.length; changed.archives[0].sha256 = sha(traversal);
  await assert.rejects(installData({ root, manifest: changed, log() {}, fetchImpl: async () => new Response(traversal) }), /Unexpected/);
  assert.equal(readFileSync(target, "utf8"), "original local file");
});
test("manifest paths, duplicates and foreign repositories are rejected", (t) => {
  const { manifest } = fixture(t);
  assert.equal(validateDataManifest(manifest), manifest);
  for (const path of ["../escape", "spc-01/../escape", "spc-01/a\\b", "spc-01/C:/a", "spc-01/CON", "spc-01/name.", "spc-03/pilot/model.glb"]) assert.throws(() => safeDataPath(".", path), /Unsafe/);
  assert.throws(() => validateDataManifest({ ...manifest, repository: "other/repo" }), /Invalid/);
  const duplicate = structuredClone(manifest); duplicate.archives[0].files.push(duplicate.archives[0].files[0]);
  assert.throws(() => validateDataManifest(duplicate), /duplicated/);
});
test("another installer cannot run concurrently and cancellation releases its lock", async (t) => {
  const { root, manifest, zip } = fixture(t);
  let release, started;
  const reached = new Promise((resolve) => started = resolve);
  const first = installData({ root, manifest, log() {}, fetchImpl: async () => { started(); return new Promise((resolve) => release = () => resolve(new Response(zip))); } });
  await reached;
  await assert.rejects(installData({ root, manifest, log() {} }), /Another data install/);
  release(); await first;
  const controller = new AbortController(); controller.abort();
  await assert.rejects(installData({ root, manifest, log() {}, signal: controller.signal }), /abort/i);
  assert.equal(existsSync(join(root, ".tmp-registration/data-downloads/bradipho-data-v1/install.lock")), false);
});
test("symbolic-link installation roots cannot escape into another folder", async (t) => {
  const { root, manifest, zip } = fixture(t), external = join(root, "outside");
  mkdirSync(external); mkdirSync(join(root, "Bradipho"));
  try { symlinkSync(external, join(root, "Bradipho/prepared"), process.platform === "win32" ? "junction" : "dir"); }
  catch { t.skip("Link creation unavailable"); return; }
  await assert.rejects(installData({ root, manifest, log() {}, fetchImpl: async () => new Response(zip) }), /symbolic links/);
  assert.equal(existsSync(join(external, "spc-01")), false);
});
test("setup installs the data but doctor remains read-only", () => {
  const setup = readFileSync(new URL("../scripts/setup.mjs", import.meta.url), "utf8");
  assert.match(setup, /if \(!checkOnly\) requireSuccess\(run\(process.execPath, \[resolve\(root, "web\/scripts\/download-data.mjs"\)/);
  const downloader = readFileSync(new URL("../scripts/download-data.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(downloader, /child_process|python|pip install/);
});
