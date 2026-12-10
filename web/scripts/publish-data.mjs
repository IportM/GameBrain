import { createReadStream, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { DATA_REPOSITORY, fileDigest, validateDataManifest } from "./data-files.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const api = `https://api.github.com/repos/${DATA_REPOSITORY}`;

function githubToken() {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  // Use the existing GitHub credential without printing or persisting it.
  const credential = spawnSync("git", ["credential", "fill"], { input: "protocol=https\nhost=github.com\n\n", encoding: "utf8", windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never" }, stdio: ["pipe", "pipe", "ignore"] });
  const password = credential.stdout?.split(/\r?\n/).find((line) => line.startsWith("password="))?.slice(9);
  if (credential.status !== 0 || !password) throw new Error("GitHub authentication unavailable. Sign in with GitHub Desktop or provide GH_TOKEN for publication only.");
  return password;
}

async function main() {
  const token = githubToken();
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "GameBrain-data-publisher" };
  async function request(url, options = {}, missing = false) {
    const response = await fetch(url, { ...options, headers: { ...headers, ...options.headers }, signal: AbortSignal.timeout(60 * 60 * 1000) });
    if (missing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub publication failed (HTTP ${response.status}). No existing asset was replaced.`);
    return response.json();
  }
  const repository = await request(api);
  if (repository.private) throw new Error("This data installer requires a public GitHub release; the repository is private.");
  if (process.argv.includes("--check-auth")) { console.log(`[OK] Authenticated access to ${DATA_REPOSITORY}; push permission: ${Boolean(repository.permissions?.push)}`); return; }
  if (!process.argv.includes("--publish")) throw new Error("Publication requires the explicit --publish flag. Use --check-auth for a read-only access check.");
  if (!repository.permissions?.push) throw new Error("GitHub write permission is required to publish reference data.");
  const manifestPath = resolve(root, "web/data/bradipho-v1.json");
  const manifestText = readFileSync(manifestPath);
  const manifest = validateDataManifest(JSON.parse(manifestText));
  const manifestSha = createHash("sha256").update(manifestText).digest("hex");
  const marker = `GameBrain data manifest SHA256: ${manifestSha}`;
  const assets = [...manifest.archives.map((archive) => ({ ...archive, path: resolve(root, ".tmp-registration", manifest.release, archive.name), type: "application/zip" })),
    { name: "bradipho-v1.json", path: manifestPath, bytes: manifestText.length, sha256: manifestSha, type: "application/json" }];
  for (const asset of assets) if (statSync(asset.path).size !== asset.bytes || await fileDigest(asset.path) !== asset.sha256) throw new Error(`Local publication asset is incomplete: ${asset.name}`);
  let release = await request(`${api}/releases/tags/${manifest.release}`, {}, true);
  if (!release) {
    const releases = await request(`${api}/releases?per_page=100`);
    release = releases.find((entry) => entry.tag_name === manifest.release);
  }
  if (!release) release = await request(`${api}/releases`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    tag_name: manifest.release, target_commitish: "main", name: "BraDiPho 01 and 02 - prepared GameBrain data", draft: true, prerelease: false,
    body: `${marker}\n\nPrepared reference data for GameBrain. Download with \`npx --yes pnpm@10 run download:data\` from web/.\n\nSource: BraDiPho, FBK / ASUIT, Vavassori et al. (2025), https://doi.org/10.1038/s41467-025-64788-y. Original licences and third-party notices are included in each specimen's licenses folder. Publisher confirms additional redistribution permission for AG bundles.\n\nChanges: GLB conversion, separate visual navigation previews, sampled annotation display and source-colour transfers, cosmetic closures. Source coordinate frames are retained. These display derivatives are not validated anatomical reconstructions. No endorsement by source authors is implied.`,
  }) });
  if (!release.body?.includes(marker)) throw new Error("The data release already exists with another manifest. Use a new version; existing releases are never overwritten.");
  let existing = await request(`${api}/releases/${release.id}/assets?per_page=100`);
  for (const [index, asset] of assets.entries()) {
    const found = existing.find((entry) => entry.name === asset.name);
    if (found) {
      if (found.size !== asset.bytes || found.state !== "uploaded" || (found.digest ?? found.label) !== `sha256:${asset.sha256}`) throw new Error(`Conflicting remote asset: ${asset.name}; nothing was deleted.`);
      console.log(`[OK] Already uploaded: ${asset.name}`); continue;
    }
    if (!release.draft) throw new Error("Published data releases cannot be extended by this script; create a new version.");
    const upload = new URL(release.upload_url.split("{")[0]);
    if (upload.hostname !== "uploads.github.com" || !upload.pathname.startsWith(`/repos/${DATA_REPOSITORY}/releases/`)) throw new Error("Unexpected GitHub upload address");
    upload.searchParams.set("name", asset.name); upload.searchParams.set("label", `sha256:${asset.sha256}`);
    console.log(`[INFO] Upload ${index + 1}/${assets.length}: ${asset.name} (${(asset.bytes / 1024 ** 2).toFixed(1)} MiB)`);
    const stream = createReadStream(asset.path); let bytes = 0, last = 0;
    stream.on("data", (chunk) => { bytes += chunk.length; if (Date.now() - last > 10000) { console.log(`  ${asset.name}: ${Math.floor(bytes / asset.bytes * 100)}%`); last = Date.now(); } });
    const uploaded = await request(upload, { method: "POST", headers: { "Content-Type": asset.type, "Content-Length": String(asset.bytes) }, body: Readable.toWeb(stream), duplex: "half" });
    if (uploaded.size !== asset.bytes || uploaded.digest && uploaded.digest !== `sha256:${asset.sha256}`) throw new Error("GitHub asset verification failed");
    existing.push(uploaded);
  }
  if (release.draft) release = await request(`${api}/releases/${release.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft: false, make_latest: "false" }) });
  console.log(`[OK] Published ${release.html_url}`);
}

main().catch((error) => { console.error(`[ERROR] ${error.message}`); process.exitCode = 1; });
