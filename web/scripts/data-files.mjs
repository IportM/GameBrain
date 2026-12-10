import { createHash } from "node:crypto";
import { createReadStream, lstatSync, mkdirSync, openSync, writeSync, closeSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { Unzip, UnzipInflate } from "fflate";

export const DATA_REPOSITORY = "IportM/GameBrain";
export function safeDataPath(root, path) {
  if (typeof path !== "string" || !/^spc-0[12]\/[A-Za-z0-9._/-]+$/.test(path) || path.split("/").some((part) => !part || part === "." || part === ".." || part.endsWith(".") || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) throw new Error("Unsafe dataset path");
  const destination = resolve(root, path);
  if (!destination.startsWith(resolve(root) + sep)) throw new Error("Dataset path leaves its installation folder");
  return destination;
}
export function noLinks(path) {
  let current = resolve(path);
  while (true) {
    try { if (lstatSync(current).isSymbolicLink()) throw new Error(`Dataset installation refuses symbolic links: ${current}`); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
export function validateDataManifest(value) {
  if (value?.version !== 1 || value.repository !== DATA_REPOSITORY || !/^bradipho-data-v[0-9]+$/.test(value.release) || !Array.isArray(value.archives) || !value.archives.length || value.archives.length > 200) throw new Error("Invalid bundled dataset manifest");
  const paths = new Set(), names = new Set();
  for (const archive of value.archives) {
    if (!/^bradipho-data-v[0-9]+-part-[0-9]{3}\.zip$/.test(archive.name) || names.has(archive.name) || !Number.isSafeInteger(archive.bytes) || archive.bytes < 1 || archive.bytes >= 2 * 1024 ** 3 || !/^[a-f0-9]{64}$/.test(archive.sha256) || !Array.isArray(archive.files) || !archive.files.length || archive.files.length > 10000) throw new Error("Invalid dataset archive metadata");
    names.add(archive.name);
    let expanded = 0;
    for (const file of archive.files) {
      safeDataPath(".", file.path);
      const key = file.path.toLowerCase();
      if (paths.has(key) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > 1024 ** 3 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("Invalid or duplicated dataset file");
      paths.add(key); expanded += file.bytes;
    }
    if (expanded > 1024 ** 3) throw new Error("Oversized expanded dataset archive");
  }
  if (!["spc-01", "spc-02"].every((id) => paths.has(`${id}/pilot/manifest.json`) && paths.has(`${id}/pilot/model.glb`))) throw new Error("Both reference specimens are required");
  return value;
}
export async function fileDigest(path, signal) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) { signal?.throwIfAborted(); hash.update(chunk); }
  return hash.digest("hex");
}
export async function validLocalFile(path, file, signal) {
  noLinks(path);
  try { return statSync(path).isFile() && statSync(path).size === file.bytes && await fileDigest(path, signal) === file.sha256; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

export async function extractDataArchive(zipPath, archive, staging, signal) {
  noLinks(staging); mkdirSync(staging, { recursive: true });
  const expected = new Map(archive.files.map((file) => [file.path, file]));
  const seen = new Set(), completed = new Set(), descriptors = new Set();
  let failure;
  const unzip = new Unzip((entry) => {
    const metadata = expected.get(entry.name);
    if (!metadata || seen.has(entry.name)) throw new Error("Unexpected or duplicated dataset archive entry");
    seen.add(entry.name);
    const target = safeDataPath(staging, entry.name);
    noLinks(target); mkdirSync(dirname(target), { recursive: true });
    const fd = openSync(target, "wx"), hash = createHash("sha256"); let size = 0;
    descriptors.add(fd);
    entry.ondata = (error, chunk, final) => {
      if (failure) return;
      try {
        if (error) throw error;
        size += chunk.length;
        if (size > metadata.bytes) throw new Error("Dataset archive exceeds its declared file size");
        hash.update(chunk);
        let written = 0;
        while (written < chunk.length) written += writeSync(fd, chunk, written, chunk.length - written);
        if (final) {
          closeSync(fd); descriptors.delete(fd);
          if (size !== metadata.bytes || hash.digest("hex") !== metadata.sha256) throw new Error("Dataset file checksum mismatch");
          completed.add(entry.name);
        }
      } catch (error) { failure = error; }
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  const input = createReadStream(zipPath, { highWaterMark: 64 * 1024 });
  try {
    for await (const chunk of input) { signal?.throwIfAborted(); unzip.push(chunk); if (failure) throw failure; }
    unzip.push(new Uint8Array(), true);
    if (failure) throw failure;
    if (completed.size !== expected.size) throw new Error("Dataset archive is incomplete");
  } finally {
    for (const fd of descriptors) closeSync(fd);
    input.destroy();
    if (!input.closed) await new Promise((resolve) => input.once("close", resolve));
  }
}

export async function downloadArchive(url, archive, destination, fetchImpl = fetch, log = console.log, signal) {
  if (await validLocalFile(destination, archive, signal)) { log(`[OK] Cached ${archive.name}`); return; }
  noLinks(destination); mkdirSync(dirname(destination), { recursive: true });
  const pending = destination + ".part";
  noLinks(pending);
  // Interrupted parts are retried per archive, never by redownloading the whole dataset.
  rmSync(pending, { force: true });
  const timeout = AbortSignal.timeout(60 * 60 * 1000);
  const response = await fetchImpl(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok || !response.body) throw new Error(`Data download failed (HTTP ${response.status}). The data release may not be published yet.`);
  const length = response.headers.get("content-length");
  if (length && Number(length) !== archive.bytes) throw new Error("Dataset archive size changed");
  const fd = openSync(pending, "wx"), hash = createHash("sha256"); let bytes = 0, last = 0;
  try {
    for await (const chunk of response.body) {
      signal?.throwIfAborted();
      bytes += chunk.length;
      if (bytes > archive.bytes) throw new Error("Dataset archive exceeds its expected size");
      hash.update(chunk);
      let written = 0;
      while (written < chunk.length) written += writeSync(fd, chunk, written, chunk.length - written);
      if (Date.now() - last > 2000) { log(`Downloading ${archive.name}: ${Math.floor(bytes / archive.bytes * 100)}%`); last = Date.now(); }
    }
    if (bytes !== archive.bytes || hash.digest("hex") !== archive.sha256) throw new Error("Dataset archive checksum mismatch; run download:data again");
  } finally { closeSync(fd); }
  noLinks(destination); rmSync(destination, { force: true }); renameSync(pending, destination);
}
