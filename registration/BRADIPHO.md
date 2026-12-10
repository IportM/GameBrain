# BraDiPho Reference Specimens

## Automatic Installation

Normal installations run `pnpm run setup`, which installs the scientific environment and then downloads the
prepared 01/02 reference data. To download data only after updating the repository, run `pnpm install` followed by
`pnpm run download:data` from `web/`. This command uses Node.js, not Python, and reuses checksum-valid local files.
It downloads pinned, checksum-verified archives from the `bradipho-data-v1` GitHub Release in `IportM/GameBrain`.
Approximate size: 5.61 GiB compressed / 11.5 GiB installed. Keep at least 15 GB free for data and temporary extraction,
in addition to scientific dependencies. Reload the site after installation.

Downloads and extraction use bounded streams. Archive names, destination paths, file sizes and SHA256 hashes are
validated before publication. Installation refuses symlinks/junctions, unexpected entries and concurrent installers.
It only writes built-in `Bradipho/prepared/spc-01` and `spc-02` files; personal images, meshes and calculations are
not deleted. Interruptions can be retried per archive. If a process was forcibly killed, remove the indicated stale
install lock only after confirming no installer is running. `doctor` does not download data.

The sections below describe manual preparation for data maintainers, not a requirement for ordinary users.

### Data Release Maintenance

`registration/src/package_bradipho_data.py` assembles prepared files plus the distributed licence/notice files into
ZIP parts under `.tmp-registration/bradipho-data-v1/`, generating the pinned file/archive index in
`web/data/bradipho-v1.json`. No source meshes are imported or converted by packaging. Existing source archives,
personal data, environments and raw-source duplicates are not packaged. AG redistribution permission was confirmed
by the publisher; original third-party notices remain included unchanged.

`node web/scripts/publish-data.mjs --check-auth` is read-only. Publication requires the explicit `--publish` flag,
GitHub write permission via the existing Git credential or GH_TOKEN, and a public repository. Credentials are never
written into the dataset, index or logs. All files upload into a draft release before it is published. Reruns reuse
verified uploaded assets; conflicting names or manifests are rejected rather than overwritten. Update the release
version and tracked index for later dataset changes; the initial release must remain immutable for existing clones.

## Specimen 02 (Left Hemisphere)

Extract `spc-02_hem-L_epo-all_dissection.zip` and `spc-02_hem-L_tractography.zip` under `Bradipho/`;
the annotation archive must also be extracted. Preserve the distributed filenames and photographs.
From `web/`, run these in order, waiting for each to finish:

```powershell
& "..\.venv-registration\Scripts\python.exe" "..\registration\src\prepare_bradipho.py" --specimen 02
& "..\.venv-registration\Scripts\python.exe" "..\registration\src\prepare_bradipho_annotations.py" --specimen 02
& "..\.venv-registration\Scripts\python.exe" "..\registration\src\prepare_bradipho_tractography.py" --specimen 02
```

Outputs stay under `Bradipho/prepared/spc-02/`, separate from specimen 01 and personal imports.
Reload and choose **BraDiPho 02 (left hemisphere)** in the existing Specimen selector. Region interactions,
source colours, tractography previews/full resolution, memory budgets and **Fill all epochs** are shared with 01.
Source positions are not mirrored or aligned to 01. Epoch IDs (including gaps) and source atlas names such as
`atlas_desikan` are retained. The catalogue advertises only prepared surfaces; before the first command finishes,
02 may not yet appear in the selector. **Fill all epochs** remains a separate user action after surface preparation.

## Specimen 01 (Right Hemisphere)

Extract the original PLY/JPG dissection archive anywhere under `Bradipho/` at the project root.
Keep the photographs beside their PLY files. Do not rename or modify the originals.

From `web/`, prepare the reference once:

```bash
pnpm run prepare:bradipho
```

If dependencies are missing, the command prints the installation command.
Preparation is sequential and can be rerun after interruption; completed outputs are reused after source checks.
Avoid importing meshes while preparation runs. Wait for the final success message, then reload the site.

Choose **Dissection > Specimen > BraDiPho 01 (right hemisphere)**.
Use **Fill all epochs** in the left sidebar to prepare separate cosmetic caps. When preparation finishes, choose **Open dissection**.
Toggle **Visual closure**, choose **Closure color**, and inspect the result across epochs; unresolved openings are reported.
Personal dissections remain a separate entry. Full quality preserves the original photograph and triangle topology;
only navigation previews simplify geometry and resize textures. Coordinates are not registered or recentered during preparation.

Generated data lives under `Bradipho/prepared/spc-01/`, outside personal session deletion. Sources and outputs are ignored by Git.
Deploy prepared files separately to make this reference available on another installation.
## Atlas annotations

Prepare the extracted annotation PLY files separately. From `web/` on Windows:

```powershell
& "..\.venv-registration\Scripts\python.exe" "..\registration\src\prepare_bradipho_annotations.py" --atlas manual_gyral atlas_desikan-killiany
```

Omit `--atlas` and its values to prepare all available annotation sets. On macOS/Linux, use `../.venv-registration/bin/python`.
Preparation is sequential and resumable. Dense annotation clouds use a spatial display preview, capped at 500,000 points per layer by default.
Representatives are original points with their original colours, not averaged or displaced points. Source PLY files remain intact;
annotation triangle surfaces and the photographic brain mesh are not simplified by this operation.
The interface identifies sampled layers as Display preview. This is a visual overlay, not a basis for quantitative point-density measurements.
`--point-budget` optionally adjusts the display budget (100 to 2,000,000); changing it regenerates the affected layers.
Reload the page after completion, choose BraDiPho 01, then select an atlas in the left sidebar.
Only the selected atlas/current epoch is loaded. Hover, click, Shift-click, Escape and Isolate/Return reuse existing interaction conventions.
Some datasets provide numeric labels only: these are shown as `Region <source label>` until a verified name table is supplied.
No surface segmentation or hierarchy is inferred from the annotation point clouds.

### Surface colours

Rerunning the same preparation command now also generates `surface.glb` for cortical atlases and manual gyral annotations,
provided the matching epoch's photographic mesh has been prepared. This uses all source annotation points, before point-preview sampling.
Only existing mesh triangles are coloured: each face centre receives the nearest assigned source region within a conservative distance limit
(at most 0.5% of the specimen extent, also bounded by typical triangle edge size). Faces without a match retain the photograph.
This is a display transfer, not a validated anatomical segmentation or a region-volume measurement.

The Render selector defaults to **Surface colors** when available; **Source annotations** retains the original point/surface representation for checking.
The interface reports the fraction of triangles matched. Verify borders, sulci and several epochs against source annotations.
Preparation may take longer because the transfer uses the complete clouds; the photographic mesh and original PLYs are not modified.
Use `--epoch 01` to validate one epoch first without reprocessing the whole collection. Labels remain stable across epochs.

Preparation v4 keeps the exact RGBA of each matched source point for its target triangle. Corners are separated when necessary so
adjacent triangles cannot average their source colours. No fixed palette, brightness normalization or across-epoch recolouring is applied.
Tree swatches show a single original colour sample only, not a uniform region colour. The viewer preserves source alpha alongside normal user opacity controls.
Older uniformly coloured surface exports are no longer selected as Surface colors; rerun preparation to generate source-colour-preserving exports.
Surface transfer and point sampling remain display approximations, not a claim that every PLY point is rendered or measured.

Source: https://bradipho.eu/ — Vavassori et al. (2025), https://doi.org/10.1038/s41467-025-64788-y.
Retain the distributed LICENSE and THIRD_PARTY_NOTICES documents. Data and derived display files remain subject to their applicable licences.

## Tractography surfaces

The downloaded AG, HCP842, SCIL and SLS bundles are triangle surfaces, not streamline files.
Prepare their extracted PLY files once, from `web/` on Windows:

```powershell
& "..\.venv-registration\Scripts\python.exe" "..\registration\src\prepare_bradipho_tractography.py"
```

On macOS/Linux use `../.venv-registration/bin/python`. For a first check, append `--collection HCP842 --bundle AF`.
The command is sequential and resumable. Full-resolution GLBs retain original coordinates, triangle topology and vertex RGBA;
no registration, new direction colouring or inferred streamlines are applied. Source files remain untouched.
Rerunning the command now adds separate navigation previews; existing valid full-resolution GLBs are not re-encoded.
Previews target 120,000 triangles per bundle (override with `--preview-triangles`, 100 to 500,000) using quadric
edge collapse with normal and topology constraints. Preview algorithm v2 allows boundary vertices to move: locking
them prevented reduction on the open ribbon surfaces used by HCP842/SCIL. Rerunning preparation regenerates old
v1 previews automatically while preserving the full-resolution GLBs. Preview v3 also disables optimal vertex placement:
collapses retain source endpoints to prevent unstable quadric optima from producing large spikes on thin/small-scale
ribbons. Preparation rejects out-of-source-bounds previews, and the server/viewer fall back to the intact full model
if older preview metadata has such bounds. Rerunning preparation regenerates v1/v2 previews without re-encoding full GLBs.
Remaining constraints may prevent reaching the target;
the actual triangle count is reported and used by the viewer's memory budget. Simplification can change fine surface
detail and is for visual navigation only, not anatomical measurements. Uniform source RGBA is preserved exactly;
varying colours use the nearest source vertex's exact RGBA, a display approximation rather than new segmentation.
Outputs are stored in `Bradipho/prepared/spc-01/tractography/`, ignored by Git like the other reference assets.

Reload the site and choose BraDiPho 01. The tractography toolbar above the 3D view offers the prepared collections/bundles.
**Quality > Preview** is the default. **Full resolution** uses the original prepared surface. Changing quality clears
the active selection and releases the previous geometry; select the required bundles again. If a preview is missing,
that bundle is explicitly marked **(full)** and uses the full surface instead. Incomplete preview files do not hide
an otherwise intact full-resolution bundle. Both versions use the same specimen frame, without recentering per bundle.
Nothing downloads until checked. Active bundles remain loaded across epochs in the common source frame.
The single **Show all / Hide all** button acts on the current collection.
Changing collection clears the selection and releases the previous collection's bundle resources; no bundles load automatically.
It shows all when none are selected, and hides all when any are selected, including partial selections.
Show all respects the memory budget and reports bundles that could not be added.
Unchecking releases their display resources. Opacity defaults to 100% and normal tissue occlusion is enabled;
**Through brain** optionally shows bundles through tissue. Neutral diffuse lighting reveals their surface relief,
without recolouring source vertices or adding a direction palette. Bundle surfaces do not intercept region picking.

There is no fixed bundle-count limit. Selection is bounded by a conservative estimated 1.5 GiB combined working-memory budget.
This estimate is not measured browser memory or a guarantee against GPU/device limits. Large bundles may require
several seconds to decode and upload; no full-size performance claim has been made. Validate alignment, colours,
occlusion and camera fluidity on real data. Applicable collection-specific access/reuse conditions still apply;
preparing local display assets does not grant redistribution rights.

Bundle downloads/decoding are serialized to reduce simultaneous allocation peaks. After checking every vertex,
uniform RGBA is represented once in the material instead of a repeated floating-point display attribute; varying
colours retain their per-vertex values. This runtime compaction does not change positions, faces or normals.
Existing GLBs work without re-preparation; generating the new separate previews does require rerunning preparation.
For loaded bundles the budget uses counted retained geometry buffers (shared buffers counted
once), multiplied by three for estimated GPU residency and margin. New bundles keep the conservative loading estimate.
The 1.5 GiB budget is unchanged. Array sizes are measurable; overall browser/GPU peak savings and real-data fluidity
still require device-specific validation. A synthetic one-million-vertex uniform RGBA surface no longer requires
the previous 16 MB floating-point display colour array (or its matching GPU attribute); this is not a measured total
browser-memory saving.
