# Brain Atlas Multi-Resolution Viewer - Project Context

## BraDiPho Source Colour Fidelity (2026-12-04)

User explicitly requires following the downloaded data, not normalizing colours across epochs. Inspection of prepared metadata confirmed per-epoch colour differences; previous surface export incorrectly painted entire regions using the first point's RGB. Preparation v4 now retains the exact winning source point's RGBA per target triangle. Triangle corners split where needed to prevent adjacent face-colour averaging. No fixed palette, hue/brightness normalization or cross-epoch recolouring is introduced. Tree swatches remain single original source samples, explicitly marked as samples rather than a palette. Viewer colour-space conversion keeps alpha instead of dropping it. Old uniform surface exports are not offered as Surface colors until regenerated; source annotation previews remain accessible. Surface transfer and sampled point mode remain explicitly display approximations, not full PLY reproduction. Synthetic tests include one source region with different RGBA on two faces and a misleading first source colour: exported faces match the nearest original colours exactly and source/model bytes are untouched. No real reprocessing was launched by the agent.

## BraDiPho Surface Colour Transfer (2026-12-04)

Annotation preparation v3 optionally adds a separate surface.glb for cortical atlases/manual_gyral when the epoch's photographic mesh exists. A cKDTree of its original triangle centres receives complete source point clouds in 250,000-point chunks (two query workers), before display sampling. Each target face keeps the nearest assigned region within min(0.5% specimen extent, twice median longest triangle edge). Unmatched faces remain photographic. Only original triangles are grouped/exported with their source region palette; no reconstruction, displacement, registration or invented volume occurs. This is a visual transfer, not validated anatomical parcellation. Source mode remains available for comparison. Tractographic annotation surfaces are not projected onto cortex.

GLB and source-file fingerprints invalidate derived colours after a photographic surface change. Server routes bound surface.glb to the matching prepared epoch/source metadata. The Render selector defaults to Surface colors when ready, otherwise Source annotations. Surface mode lists only matched regions and reports triangle coverage; selection/isolation remain shared with the source view. Coplanar photo/overlay picking resolves the visible annotation within a numerical depth tolerance but cannot select one behind the photo. Picking is skipped during camera drags. Synthetic tests cover existing triangle preservation, distance rejection, untouched source bytes, resume, bounded routes and coplanar picking; actual border/coverage quality and full-size preparation time require user validation. No real conversion was launched by the agent.

## BraDiPho Atlas Annotations (2026-12-04)

Offline `prepare_bradipho_annotations.py` converts extracted annotation PLYs into GLB layers per atlas/epoch. Supports the ten provided cortical atlases and three manual annotation sets. Source coordinates/colours and triangle topology are retained; dense point clouds now use display-only subsampling as described below. Parser buffers are removed before export; per-atlas surrogate IDs remain stable across epochs and are not Allen IDs. Source labels and SHA256 provenance are retained. Unverified numeric names remain Region N, and manual abbreviations stay as supplied. No hierarchy or dense surface segmentation is invented from the source point clouds. Sources and outputs remain under ignored Bradipho/.

The user's first full-point export exceeded the 256 MiB viewer limit. Header-only inspection counted 62,190,905 points in manual_gyral epoch 01. Preparation v2 therefore allocates a default 500,000-point display budget across regions. Spatial cells choose original points (not centroids), with a deterministic bounded subset if needed; source point colour pairing is preserved. Regions are processed sequentially and discarded before the next full source loads, instead of accumulating tens of millions of points in the output scene. Original PLYs, photographic meshes and annotation triangle surfaces are unchanged. Display counts versus source counts are recorded and sampled layers are identified as Display preview. Never use this overlay to quantify source point density. `--point-budget` changes the budget up to 2,000,000 and invalidates matching old outputs; source hashes and labels are still checked. Browser/server accept both original v1 and sampled v2 manifests; asset revisions include preparation version, budget and byte size. Synthetic tests verify bounds, coverage, determinism, source coordinates/RGB pairing, resume and budget changes; no full-size conversion speed or visual accuracy has been measured by the agent.

The reference sidebar reuses RegionTree (optional accessible label/identifier caption; Allen defaults unchanged), RegionTooltip and shared selection helpers. Atlas visibility, opacity, hover, click, Shift-click, Escape and Isolate/Return are available. One current layer is loaded; changing atlas/epoch aborts old requests and releases old CPU/GPU objects. No region picking during a camera drag, and clicks after dragging do not select. An absent selected region cannot isolate the scene to an empty view. Public read-only atlas/manifest/GLB routes validate names, epoch, metadata and byte lengths, returning JSON errors rather than an HTML page. Empty catalogues are valid until the user prepares data.

Synthetic checks cover unchanged source geometry/RGB/labels, point and mesh primitives, stable IDs, resume, bounded routes and metadata validation; browser tests cover displayed colours, matching hover/click, toggle-off, tree selection, isolation, opacity and Escape. Full-size layer alignment, density, visual quality and performance require user validation. No real annotation conversion or import was launched by the agent. Tractography overlays and verified full anatomical names remain pending.

## BraDiPho Reference Specimen (2026-12-04)

First milestone: offline preparation and a separate permanent BraDiPho 01 right-hemisphere surface collection, selectable alongside the existing personal series in Dissection. The public dataset remains under ignored Bradipho/, outside Mesh session deletion; confirmation explains that reference specimens survive Delete all. No changes to personal mesh import. Existing personal imports still form their existing single series; assigning additional personal subjects is not part of this milestone. Atlas annotations and tractography are not yet integrated.

From web/, `pnpm run prepare:bradipho` prepares the extracted specimen PLY/JPG pairs serially, resumes completed source-hash-matching epochs, and writes versioned manifests/full GLBs/previews under Bradipho/prepared/spc-01. PLY per-corner UVs are retained; original JPEG bytes are embedded in full quality, and only previews simplify/resize. Old texture names are resolved in a temporary preview copy without editing sources. Coordinates and unspecified units are retained, not registered or normalized. Reload the site after preparation. Required attribution and licence links are displayed with the reference.

Fill all epochs now also accepts the explicitly whitelisted bradipho-01 specimen. Shared cancellation/progress and sequential preparation are reused. Only separate boundary/cap reports and derived manifest summaries change; surface GLBs, photos and source PLYs stay untouched. Mixed personal/reference selectors and unknown specimens are rejected. Completion carries the specimen ID through the existing progress dialog to refresh/reopen the reference catalogue instead of personal imports. Reference report URLs are bounded to boundary.json/closure.json. Visual closure, cap colour and open-boundary inspection reuse existing controls. The user launches this calculation and validates the result; tests use synthetic surfaces and mocked job processes only.

Specimen changes reuse the existing cache and camera mechanisms, disposing old cached assets and retaining a separate last epoch/camera per specimen. Synthetic tests cover PLY UV seams/triangle corners/photo bytes, previews, resume, reference/personal separation, restricted asset routes, specimen switching and narrow-screen layout. No real user mesh was imported or converted by the agent. User runs preparation and validates colour, orientation, alignment and epoch order.

## Compact Units Notice And Tractography Help (2026-12-04)

Native NIfTI images with unspecified spatial units retain the existing millimetre assumption. The full-width warning is replaced by a yellow header icon: hover shows the warning; click, tap or Enter opens its explanation and a reminder to verify distances/volumes. No units, coordinates or calculations are changed. Viewer/connectivity/registration guides now account for folded layer settings; a passive Tractography walkthrough covers the existing FA/RGB reference, Add data/.trk, direction colours, clipping and slab controls. It never imports files or launches calculations.

## Native Space Switching And FA Connectivity (2026-12-04)

Slice controls now share a compact layer/settings dock: visibility remains directly accessible while only one Image, Connectivity or Tractograms settings panel is expanded. Panels start closed, preserve settings when folded, do not float over the slice, and scroll internally within a bounded height. FA/RGB image/window/registration checks and tractogram slab controls use the same disclosure component as Allen/RARE connectivity controls. Registration help points to Image settings when the FA check button is folded. Synthetic browser checks cover desktop/mobile slice space, exclusive panels, visibility independence and preserved slider values. No source images or registrations are changed.

A topbar Space selector appears when at least two native spaces exist. It reuses the existing space activation/settings flow and is disabled during calculations or switching; no additional resident image cache is introduced.

Registered FA/RGB spaces now reuse the existing connectivity projection action and shared experiment, visibility, opacity and density controls. Mapped signals appear on the three native slices, the 3D slice plane and the 3D volume alongside tractograms. FA/RGB/streamline coordinates are unchanged. Only Allen signals are mapped through the existing registration. FA exports use canonical native RAS geometry, explicit affine validation and x-fast texture order, rather than the RARE display layout. Legacy FA exports must be projected again. Tracer density remains interpolated display data, not a new native-resolution measurement.

Synthetic checks cover asymmetric voxel placement, affine transformations, geometry rejection, slice blending, selector states and nonblank interactive 3D rendering on desktop/mobile. No real user image was imported and no anatomical registration was launched; actual alignment and display quality require user validation.

## Cursor-Anchored Zoom And 2D Pan (2026-11-20)

Ctrl+wheel now preserves the image point beneath the cursor using a shared, tested anchorSliceZoom transform. Right/middle pointer drag pans all slice layers together with pointer capture; release/cancel/lost capture/window blur terminate dragging, and drag gestures suppress hover/selection and context/autoscroll defaults. Left-click and ordinary wheel retain selection/slice navigation. A reset-view icon restores 100% and centered/automatic framing. Imported Ctrl-wheel and manual pan enter a manual mode (up to 300%), avoiding automatic brain fitting recentering the image during manipulation; untouched +/- automatic brain-fit behavior is retained. Comparison/QC panes reuse the same interaction component. Compilation and 25 slice tests pass, including anchor invariance after prior pan. Manual check on Allen/native: point at an off-center region and Ctrl-wheel, drag with either right or middle button then release inside/outside, confirm hover/click alignment and no accidental selection, reset view, and verify ordinary wheel still moves slices.

## Ctrl-Wheel Slice Zoom (2026-11-20)

Enabled the existing 2D zoom controls for Allen as well as imported images, and added Ctrl+wheel via a non-passive native listener scoped to SliceViewport. Ordinary wheel still navigates slices; Ctrl prevents browser-page zoom and does not change the slice. Trackpad deltas accumulate, zoom is bounded, and the existing brain-fit cap is respected for imported data. Source/plane viewport keys keep Allen/native zoom state from leaking; Allen never requests the imported brain mask. Comparison/QC panes reuse the same zoom handler. No new data processing or 3D changes. Compilation and 24 slice tests pass. Manual check: Ctrl+wheel up/down over the image, ordinary wheel after releasing Ctrl, independent comparison panes, and hover/click alignment on zoomed annotation/connection overlays.

## Lossless PNG Connectivity Overlays (2026-11-20)

Expanded the local benchmark to 42 cached RGBA images spread across all three orientations and both signal layers for 272928602. PNG compress_level=3 encoded in 0.068s versus 0.136s for current WebP method=0 and totaled 403681 versus 760658 bytes (~47% less on this sample). Every decoded RGBA channel matched exactly, including transparent RGB; do not generalize these timings/sizes to all experiments or full preparation. New connectivity overlays now use PNG level 3, with overlay_format in Allen/native manifests. The API, URLs, prefetch and library readiness support PNG while retaining WebP fallback for old assets. No anatomy image, threshold, color mapping, 3D binary or voxel resolution changed. preparation_version=3 forces one explicit re-preparation from cached raw volumes. Old WebP files are retained, not automatically deleted. Native projections use PNG on next projection; existing WebP native projections remain readable. Compilation, seven Python tests and eight cache/URL tests pass. Manual check: explicitly reload the same experiment, compare preparation time and all 2D/cut-3D views, then native projection if used. No complete regeneration or new download was started by the agent.

## Slice Preparation Optimization (2026-11-20)

Found np.take in extract_slice repeatedly copying Fortran-ordered NRRD volumes. Replaced it with basic-indexing views (transpose still preserves views). No color, threshold, compression, file format or resolution changes. Tests compare values for all axes in C/F memory order, assert shared memory, and retain pixel-exact overlay tests. A small benchmark on six cached images and a 38MB Fortran array measured 0.347s for nine old extractions versus 0.000022s for views (extraction only, not total preparation). PNG encoding was also faster on that small sample, but format migration was deliberately deferred to isolate this change. Added benchmark_connectivity_slices.py for reproducibility. preparation_version=2 forces one re-preparation on explicit load of existing experiments, reusing cached raw volumes; old completed assets remain listed. Added total extraction/color/encoding timing to logs. Compilation, six Python tests and six library-cache tests pass; full-data speedup awaits manual test by explicitly loading 272928602 again. No full preparation or download was started by the agent.

## Connectivity Quality Trial (2026-11-20)

New/reloaded experiments now use Allen 25um grids for 2D and max-pooled 50um textures for Allen 3D (previously 50/100). Existing raw 50um data is retained for rollback. The legacy point-cloud export remains 100um (not used for current volume rendering). An absent annotation_25.nrrd is fetched once from official CCF2017 into resources using an atomic temporary file; it is Git-ignored. Old experiments remain listed, but explicit loading rebuilds them unless their manifest is 25/50. No bulk download or automatic scientific job was run by the agent. Native connectivity manifests record source resolution; old 50um-derived native assets cannot silently masquerade as a projection from the new 25um source. Imported-space output remains on the imported/registration grid, not a new forced 50um grid. Compilation, five Python preparation tests and six library-cache tests pass. Manual check: explicitly load an experiment (not just refresh), wait for download/preparation, compare the same 3D rotation/zoom, threshold/opacity and cut scrolling; confirm cached reuse on a second load. Native use may require Project to my image again. Optional 10um downloads and multiresolution selection are not implemented in this trial.

## Hover Preview With Selection (2026-11-20)

User now wants hover previews alongside locked selections (supersedes earlier hover-lock behavior). App hover callbacks no longer ignore existing selections. 2D contours merge selected highlights with the temporary preview; 3D keeps selected major/detailed meshes while showing the hovered region, with hemisphere union when previewing the opposite side of the same region. Clearing hover restores the selected-only view. Selection state, experiment region filter, measurements and sidebar detail remain pinned until a click; Shift-click behavior is unchanged. Native preview retains the existing mesh-cache delay. 3D camera drags still suppress hover, and the existing cut-mode and injection-catalog interaction restrictions remain. Applies to Allen and imported image views. Compilation and 23 targeted tests pass, including preview/clear without selection mutation and opposite-hemisphere preservation. Manual check: select one/multiple regions, hover another in 2D/tree/normal 3D, leave it, then Shift-click to add it.

## Connectivity Threshold Labels (2026-11-20)

2D connectivity contrast trial: InteractiveSlice opts into a stronger alpha response for retained signal (floor .32, exponent .45, versus .18/.7 previously). Color values, thresholds, raw data and samplers are unchanged; opacity still bounds the alpha and zero-signal pixels remain transparent. The default profile used by the 3D cut texture and the volumetric 3D rendering is unchanged. Applies to Allen and imported 2D slices. Compilation and 12 targeted overlay/cache tests pass. Manual check: same slice/threshold/opacity, compare weak/medium signal visibility, verify no colored background, and confirm Hide map/opacity=0 still hide the overlay.

Slice readout footer now reserves a fixed 56px box for idle, hover and pinned states. Names truncate with a full-name tooltip, the heading and numeric cells cannot wrap, and idle copy is bounded. This prevents hover data from resizing the slice viewport and causing image jitter. Compilation passes; manually hover in/out of regions with connectivity visible and pin/clear a readout to verify the image frame stays fixed.

The threshold slider retains its original internal 0..0.8 display-strength range and rendering behavior. Its output, endpoint captions and accessible value now show approximate raw Allen density percentages, not display-strength percentages. P means projection (inverse log1p transform), I means injection (inverse square-root transform); both are shown when both layers are enabled. Existing preprocessing floors are reflected (0.01% projection, 1% injection), and a tooltip/~ qualify quantization/interpolation. No numerical input was added (the previous control was output-only). The shared toolbar applies in Allen/imported views. Compilation and 23 targeted tests pass. Manual check: move the slider, confirm the same visual progression, toggle Projections/Injection and check the corresponding P/I values; 20 on the former scale now corresponds to P 0.298% / I 4%.

## Injection Marker Filter (2026-11-19)

User clarification: the requested foreground visibility concerns a loaded experiment, not catalogue dots. Loaded projection/injection volumes and the legacy injection marker now render in a dedicated final layer 2 after selected anatomy. Their opacity/threshold and clipping/stencil behavior remain intact. The extra render pass runs only while loaded connectivity assets are visible, and applies to both Allen and imported sources. Manual check: load an experiment, select a small region overlapping its injection/projections, verify signal remains visible while orbiting, then test clipping/scrolling and hide/show/opacity controls.

Injection markers now use the transparent render queue at full opacity with depth testing/writing disabled and renderOrder=100 in the selection overlay layer. This makes them draw after selected-region surfaces, including transparent surfaces, without changing region opacity or adding a UI control. Manual check: show MOp injection sites, select/hover/isolate a region and rotate; dots must remain visible and clickable over the selected geometry.

Region-filtered 3D experiment markers now match primary injection structures only (including primary descendants), not secondary injection structures. For MOp (985), the supplied Allen CSV contains 31 IDs, exactly matching the bundled catalogue's primary MOp experiments; the previous secondary-inclusive filter returned 114. A shared hasPrimaryInjectionInRegion helper and three regression tests cover primary/secondary, descendants and all 31 export IDs. No new hemisphere restriction or multi-selection filtering was introduced in this change. Compilation and the three targeted tests pass. Manual check: select MOp in injection explorer, expect 31 experiments, then deselect the region to restore the global view. User confirmed the preceding corrected Allen 3D orientation now matches the official site visually.

## Orientation Correction (2026-11-19)

Follow-up: corrected the global Allen 3D frame from reflection [1,-1,1] (determinant -1) to rotation [1,-1,-1] (determinant +1). The earlier camera-only explanation was incomplete: camera alignment cannot certify handedness. Atlas markers, meshes, cut planes and connectivity share the new parent transform; 3D picking, hemisphere clipping and cut-face normals were updated. Added anatomical A/P/D/V/L/R markers around Allen for manual validation. Raw data and default camera coordinates unchanged. Imported-image scene deliberately retains its previous transform until its separate physical-coordinate convention is verified. Compilation and 62 UI tests pass, including proper handedness, official L/R witnesses and cut-face directions. Browser/manual visual validation still required.

Allen hemisphere naming is now low ML=left and high ML=right. Earlier ASR-based L/R interpretations in this document are superseded. Corrected together: slice edge initials, 2D and 3D hemisphere picking, highlight masks, and unilateral clipping/isolation. No experiment coordinates, connectivity textures, atlas meshes or camera positions were changed. Two official injection witnesses (475616836 left at ML 2730 um; 180709230 right at ML 7970 um) anchor regression tests. See ORIENTATION_AUDIT.md for numerical evidence and limits. The comparison CSV generator uses the corrected convention; the local 180709230 export was regenerated. TypeScript compilation and 61 UI tests pass. Manual validation remains: reload, verify L/R selection in all slice planes and in the tree/3D, then Shift multi-selection, Both hemispheres and Isolate/Back.

## Goal

Build a prototype for exploring brain atlas data with a game-programmer mindset:

- start from Allen brain atlas volumes at multiple physical resolutions;
- navigate slices/volumes interactively;
- switch resolution levels like LoD/mipmaps;
- later move toward an Unreal Engine 3D scene where the user can rotate a brain, inspect anatomical regions, and see explanatory popups.

The important framing is not only "scroll changes resolution", because that already exists in scientific viewers. The stronger project direction is:

> An interactive multi-scale brain atlas viewer that combines scientific multi-resolution data, anatomical metadata, 3D interaction, and game-style LoD.

## Current Product Direction

The first deliverable is now a shareable web application rather than an Unreal application.

The target experience is:

- three synchronized Allen atlas slices: sagittal, coronal, and axial;
- one interactive 3D brain view;
- Allen anatomical regions overlaid on the slices and represented as 3D meshes;
- mouse hover highlighting of the anatomical region under the pointer;
- rotation, pan, and zoom in 3D;
- a small information panel with the Allen region name, acronym, ID, color, and parent region.

Unreal remains a possible later immersive or VR version. The first web version will use BrainGlobe/Python for data preparation and a web 3D stack for the user-facing viewer.

Development proceeds in small verified steps. The current milestone displays the first Allen region in a local web viewer; slices and anatomical picking are deliberately deferred.

### BrainGlobe Step 1 Status

Completed on Windows:

- separate Python environment: `.venv-brainglobe`;
- `brainglobe-atlasapi 2.3.1` installed;
- stable atlas `allen_mouse_25um` version `1.2` downloaded into `data-source/brainglobe`;
- atlas resolution verified as `(25, 25, 25) um`;
- atlas shape verified as `(528, 320, 456)` voxels;
- orientation verified as `asr`;
- 840 anatomical structures found;
- reusable validation script: `check_brainglobe_atlas.py`.

This atlas validation is now the stable source-data foundation for the web application.

### BrainGlobe Step 2 Status

The atlas hierarchy and candidate meshes were inspected. Three regions are selected for the first 3D prototype:

- `Isocortex`, Allen ID `315`, color `#70FF71`;
- `HPF` (Hippocampal formation), Allen ID `1089`, color `#7ED04B`;
- `CB` (Cerebellum), Allen ID `512`, color `#F0F080`.

This set gives one outer structure, one internal structure, and one posterior structure. The reusable inspection script is `inspect_brainglobe_regions.py`.

Important hierarchy observation: parent regions aggregate descendants. `Isocortex` has no voxels directly labelled `315` in the annotation volume, but its 294 descendants aggregate to 7,891,055 voxels. The web viewer must therefore map leaf voxel IDs to their selected ancestor when synchronizing slices and 3D meshes.

### Web Step 3 Status

The first visual web milestone is complete:

- HPF mesh `1089.obj` is reproducibly converted to `1089.glb` by `export_web_mesh.py`;
- the GLB contains 14,773 vertices and 29,530 triangles and weighs about 578 KiB;
- `web/` contains a React, Three.js, React Three Fiber, and Vite viewer;
- HPF is displayed with its Allen color and a readable scientific-style material;
- mouse/touch orbit rotation and zoom are enabled;
- desktop and mobile framing are responsive;
- the production build succeeds and browser verification reports no console errors or layout overflow.

### Web Step 4 Status

The first three-region assembly is complete:

- Isocortex `315`, HPF `1089`, and Cerebellum `512` are exported with one shared Allen-space center;
- the three GLB meshes preserve their anatomical alignment;
- Isocortex is semi-transparent so internal HPF remains visible;
- each region has an independent visibility checkbox;
- all three regions remain aligned during rotation and zoom;
- desktop and mobile layouts were visually verified without console errors or overflow.

### Web Step 5 Status

The first anatomical hover interaction is complete:

- raycasting identifies Isocortex, HPF, and Cerebellum under the pointer;
- opaque internal regions take priority over the transparent Isocortex when intersections overlap;
- all 3D meshes are gray at rest and only the hovered mesh receives its Allen color plus a subtle emissive highlight;
- a contextual panel shows the Allen name, acronym, ID, color, parent name, and parent ID;
- the panel clears when the pointer leaves the anatomy or a region is hidden;
- desktop and mobile layouts were verified without overflow or console errors.

### Web Step 6 Status

The first annotated 2D slice is complete:

- `export_web_slice.py` reads the local Allen reference, annotation, and structure hierarchy;
- a central coronal slice is exported at index `264` (`6.60 mm`, `25 um` resolution);
- the Allen reference is normalized in grayscale;
- Isocortex, HPF, and Cerebellum descendants are aggregated and overlaid with translucent Allen colors and crisp boundaries;
- the web workspace now shows the 3D view and coronal slice together;
- desktop and mobile layouts were verified without clipping, overflow, or console errors.

### Web Step 7 Status

The coronal slice is now navigable:

- all `528` coronal positions are exported as optimized WebP images;
- the complete coronal series weighs about `4.43 MiB`;
- one shared intensity normalization prevents brightness changes between adjacent slices;
- a desktop slider changes the current slice continuously;
- scrolling over the coronal image moves forward or backward through the slice stack;
- wheel input is accumulated for trackpads and capped per event to keep navigation controlled;
- the panel reports both the Allen index and its physical coordinate in millimeters;
- only the selected image and its immediate neighbors are loaded;
- index `400` (`10.00 mm`) was verified in the browser with the matching image;
- 3D hover remains operational and browser verification reports no console errors or overflow.

Mobile work and mobile validation are paused for now. The current product target is desktop.

### Web Step 8 Status

The coronal slice position can now be represented in the 3D view:

- a `Plan 3D` switch is available beside the coronal controls;
- the switch is disabled by default to keep the anatomical view clear;
- the translucent coronal plane uses the same Allen-space transform as the exported meshes;
- changing the slider or scrolling through slices moves the plane to the matching position;
- the plane does not intercept raycasting, so region hover and highlighting continue to work;
- indexes `264`, `400`, and `402` were verified with their matching coordinates and plane positions;
- the application builds successfully and browser verification reports no console errors or overflow.

### Web Step 9 Status

All three orthogonal Allen slice views are now available:

- `528` coronal slices (`4.43 MiB`), `456` sagittal slices (`4.18 MiB`), and `320` axial slices (`4.11 MiB`) are exported as WebP;
- the sagittal images are oriented as anatomical profiles and the axial images show anterior at the top;
- `Coronale`, `Sagittale`, and `Axiale` tabs switch the active view;
- every orientation has independent wheel navigation, slider limits, index, and millimeter coordinate;
- switching tabs preserves the last index selected in each orientation;
- the optional 3D plane changes position and orientation with the active slice view;
- the plane does not interfere with Allen-region raycasting or hover highlighting;
- the central sagittal (`228`) and axial (`160`) slices, wheel navigation, and index preservation were verified in the browser;
- the production build succeeds with no console errors or desktop overflow.

### Web Step 10 Status

The annotated 2D slices are now anatomically interactive:

- each visible slice has a matching lossless identification mask with values for Isocortex, HPF, and CB;
- all `1,304` masks total about `2.18 MiB` and are loaded only for the active slice;
- pointer coordinates account for image scaling and letterboxing before reading the anatomical pixel;
- hovering an annotated region in any 2D orientation opens the Allen information panel;
- the same hover strengthens the region color in the slice and highlights the corresponding 3D mesh;
- moving onto an unannotated pixel or leaving the image clears the hover state;
- hovering a 3D mesh also highlights its region in the active 2D slice;
- Isocortex and HPF were verified in coronal view, CB in sagittal view, and Isocortex in axial view;
- the production build succeeds and browser verification reports no console errors or desktop overflow.

### Web Step 11 Status

The synchronized slice can now cut the 3D meshes geometrically:

- the former binary plane toggle is now an exclusive `Aucun`, `Plan`, or `Coupe` mode control;
- `Coupe` enables a Three.js local clipping plane shared by all visible Allen meshes;
- the clipping position follows the active slice index and wheel navigation without rebuilding geometry;
- each orientation exposes anatomical side choices: anterior/posterior, right/left, or superior/inferior;
- switching the preserved side produces complementary mesh sections;
- coronal, sagittal, and axial clipping were verified visually at their central indexes;
- moving the coronal slice from `264` to `268` changed the clipped canvas while the page remained fixed;
- hover raycasting and the existing translucent `Plan` mode continue to work after clipping;
- the production build succeeds and browser verification reports no console errors or desktop overflow.

### Web Step 12 Status

The open clipping boundary is now filled with the matching Allen slice image:

- exported slice WebPs use the Allen annotation volume as a transparent brain silhouette;
- the transparent series total about `13.71 MiB` across all three orientations;
- a shader-backed section plane displays the active reference image and Allen overlays at the clipping boundary;
- the plane uses the atlas dimensions `13.2 x 8.0 x 11.4 mm` and the same shared mesh center as the GLB exports;
- coronal, sagittal, and axial image axes are mapped into their matching 3D anatomical axes;
- transparent pixels are discarded, so no black rectangular background remains around the section;
- wheel navigation updates both the clipping boundary and the section texture;
- moving the axial slice from `160` to `164` changed more than `22,000` rendered canvas pixels;
- the section plane does not intercept raycasting, and HPF hover remained operational;
- the production build succeeds and browser verification reports no console errors or desktop overflow.

The visual section is now closed by the Allen image. The underlying region meshes are still surface meshes rather than newly generated watertight geometry.

### Web Step 13 Status

The 3D viewer now includes the complete Allen brain as anatomical context:

- Allen root mesh `997` is exported as a dedicated `1.9 MiB` GLB with the same shared center as the three interactive regions;
- the whole brain appears by default as a neutral translucent envelope;
- a `Cerveau` visibility control can hide or restore that envelope independently;
- the envelope is intentionally excluded from raycasting, so only Isocortex, HPF, and CB remain interactive and color-highlighted;
- HPF hover was verified through the complete-brain envelope;
- the envelope shares the active clipping plane and remains aligned with the textured Allen section;
- toggling the envelope changed more than `51,000` rendered pixels in the central coronal cut;
- the production build succeeds and browser verification reports no console errors or desktop overflow.

This is the first whole-brain milestone: the complete anatomy is visible, while detailed interaction is still limited to the original three regions.

### Web Step 14 Status

The complete 3D brain now has a unified focus treatment and corrected vertical orientation:

- the whole-brain envelope, Isocortex, HPF, and CB share the same resting opacity (`0.28`);
- hovering one interactive region raises it to `0.78` opacity and applies its Allen color;
- every non-hovered brain mesh is dimmed to `0.07`, making the target region easier to isolate;
- the whole 3D atlas display is vertically inverted to correct the previous upside-down presentation;
- slice planes and textured clipping sections use the same display transform;
- clipping-plane coordinates account for the vertical inversion, preserving anatomical alignment;
- CB hover and the central coronal clipping view were verified after the change;
- the production build succeeds and browser verification reports no console errors.

### Web Step 15 Status

Two slice-navigation regressions are fixed:

- the range slider now captures its numeric value before entering React's deferred state updater, preventing the event reference from becoming invalid and crashing the page to black;
- the dynamically loaded 3D section texture now has its own nested Suspense boundary;
- changing the active slice no longer suspends and remounts the region meshes, so their clipping materials remain active;
- coronal clipping was verified from index `264` to `265` with the slider and then to `267` with the mouse wheel;
- the production build succeeds after both fixes.

### Web Step 16 Status

Hover focus now temporarily reveals a complete region while 3D clipping is active:

- the clipping plane remains active for the whole-brain envelope and every non-hovered region;
- the hovered interactive region removes its clipping plane and appears in full with its Allen color;
- leaving the region immediately reapplies the current clipping plane;
- the complete Isocortex reveal and return to the central coronal cut were verified in the browser;
- the production build succeeds and browser verification reports no console errors.

### Web Step 17 Status

Regions can now be persistently selected and managed:

- clicking an interactive 3D mesh locks its highlight and information panel;
- clicking an annotated region in the active 2D slice produces the same persistent selection;
- hover remains temporary and takes visual priority until the pointer leaves;
- clicking the selected region again or an empty part of the 3D canvas clears the selection;
- the selected-region panel exposes `Isoler`, `Masquer`, and `Réinitialiser` commands;
- `Isoler` hides the whole-brain envelope and every other interactive region;
- `Masquer` hides the selected region and clears the selection;
- `Réinitialiser` restores the whole-brain envelope and all interactive regions;
- 3D HPF selection/isolation and 2D Isocortex selection/hiding were verified in the browser;
- the production build succeeds and browser verification reports no console errors.

### Web Step 18 Status

A permanent reset command is now available independently of region selection:

- `Réinitialiser` is displayed in the top toolbar at all times;
- it restores the whole-brain envelope and all interactive regions;
- it also clears active hover and persistent selection state;
- the selected-region panel keeps its own reset command for convenience;
- the toolbar adapts at narrow panel widths so the command remains fully visible;
- restoring a hidden whole-brain envelope and Isocortex was verified in the browser;
- the production build succeeds and browser verification reports no console errors.

### Web Step 19 Status

Allen annotations in the 2D and textured 3D sections now use a contour-only presentation:

- the former `44%` colored fill has been removed from all `1,304` exported WebP slices;
- reference anatomy remains grayscale while each available Allen region keeps its native colored boundary;
- the interaction masks are unchanged, preserving exact hover and click detection;
- hover and persistent selection draw a stronger two-pixel inner contour instead of filling the region;
- the regenerated transparent WebP series total about `15.1 MiB` across all orientations;
- the same contour-only image is displayed at the clipping boundary in 3D;
- coronal rest, selected Isocortex, and clipped 3D section states were verified in the browser;
- the export pipeline now opens Allen TIFF volumes read-only;
- the production build succeeds and browser verification reports no console errors.

### Web Step 20 Status

Isolated regions now use a neutral inspection material:

- `Isoler` still hides the whole-brain envelope and every other interactive region;
- the isolated region drops its Allen color and emissive highlight;
- its opacity becomes `1` and depth writing is restored, producing a solid neutral-gray surface;
- the information panel and Allen metadata remain available while isolated;
- both local and global reset commands leave isolation and restore normal interactive materials;
- opaque neutral HPF isolation and global restoration were verified in the browser;
- the production build succeeds and browser verification reports no console errors.

### Web Step 21 Status

Global transparency is now focus-driven instead of permanent:

- the whole-brain envelope and all visible region meshes use opacity `1` at rest;
- resting materials are treated as opaque and write to the depth buffer;
- hovering or selecting a region keeps that target opaque and Allen-colored;
- only the whole-brain context and non-targeted regions are temporarily dimmed to opacity `0.07`;
- leaving or clearing the target restores the complete opaque neutral brain;
- isolated regions retain their separate solid neutral inspection material;
- opaque rest, focused HPF, and restored rest states were verified in the browser;
- the production build succeeds and browser verification reports no console errors.

## Source Data Used So Far

The Allen template files are expected in the project-local data folder:

```text
<project-root>\Allen
```

Known files:

```text
allen_template_10.nii.gz   ~518 MB
allen_template_25.nii.gz   ~41 MB
allen_template_50.nii.gz   ~6 MB
allen_template_100.nii.gz  ~0.8 MB
```

These are NIfTI compressed volumes. They correspond to multiple physical resolutions:

```text
10 / 25 / 50 / 100 um
```

This matches the LoD/pyramid idea. The smaller resolution number is the finer data.

## Environment

A local Windows Python virtual environment is now created here:

```text
<project-root>\.venv-napari
```

Napari was installed:

```text
napari 0.5.6
```

Useful packages installed in the venv include:

```text
nibabel
pynrrd
ome-zarr
zarr
dask
numcodecs
napari-ome-zarr
tifffile
scikit-image
imageio
vispy
PyQt5
```

The previous `.venv-napari` copied from macOS/Linux was broken on Windows because it contained `bin/` launchers pointing at `/Library/Developer/...`. It was replaced by a real Windows venv with `Scripts/python.exe`.

Install or repair the environment with:

```powershell
.\.venv-napari\Scripts\python.exe -m pip install -r requirements-napari.txt
```

If Python itself must be recreated, use a Windows Python executable:

```powershell
python -m venv .venv-napari
.\.venv-napari\Scripts\python.exe -m pip install -r requirements-napari.txt
```

## Scripts In This Project

Project folder:

```text
<project-root>
```

### `run_napari.ps1`

Windows launcher for napari from the project venv.

Use:

```powershell
cd "<project-root>"
.\run_napari.ps1
```

### `run_napari.sh`

Unix/Git-Bash launcher for napari from the project venv.

Use:

```bash
cd "<project-root>"
./run_napari.sh
```

It sets:

```bash
QT_MAC_WANTS_LAYER=1
_NAPARI_RERUN_WITH_FIXES=1
```

This avoids the macOS relaunch problem that caused:

```text
ModuleNotFoundError: No module named 'napari'
```

### `open_allen_pyramid.py`

Opens the Allen NIfTI volumes in napari as a multi-resolution pyramid.

Basic use:

```powershell
cd "<project-root>"
.\.venv-napari\Scripts\python.exe open_allen_pyramid.py .\Allen --keyword template
```

Modes tested:

```powershell
# Scroll changes LoD directly instead of zooming the camera
.\.venv-napari\Scripts\python.exe open_allen_pyramid.py .\Allen --keyword template --locked-lod

# Show three central orthogonal slices side-by-side
.\.venv-napari\Scripts\python.exe open_allen_pyramid.py .\Allen --keyword template --triplanar --locked-lod

# Show three orthogonal planes in 3D at 100 um
.\.venv-napari\Scripts\python.exe open_allen_pyramid.py .\Allen --keyword template --three-planes-3d 100

# Same, plus transparent volume rendering
.\.venv-napari\Scripts\python.exe open_allen_pyramid.py .\Allen --keyword template --three-planes-3d 100 --volume-3d
```

Important observations:

- Napari's native multiscale mode works, but visually it mostly feels like zooming.
- The script adds an overlay showing the active level/resolution.
- `--locked-lod` makes the wheel/pad change `10 -> 25 -> 50 -> 100 um` directly while keeping screen size more stable.

### `allen_quad_viewer.py`

Custom PyQt + Vispy viewer approximating an orthoview + 3D layout.

This was created to resemble a medical/atlas viewer layout:

- top-left: one orthogonal slice;
- top-right: second orthogonal slice;
- bottom-left: third orthogonal slice;
- bottom-right: 3D volume view;
- red crosshairs synchronized across views;
- click/drag in slice changes the position;
- mouse wheel or keys `1/2/3/4` change the slice resolution.

Use:

```powershell
cd "<project-root>"
.\.venv-napari\Scripts\python.exe allen_quad_viewer.py .\Allen --keyword template --resolution 100 --render-resolution 100
```

Notes:

- The first version loaded full NIfTI volumes and crashed/was too slow at 10 um.
- It was improved so 2D slices are read on demand from the NIfTI proxy.
- The 3D render stays at `--render-resolution 100` by default to avoid crashing.
- `10 um` is still heavy, especially if used for 3D.

### `convert_allen_to_omezarr.py`

Converts the NIfTI pyramid into OME-Zarr.

Use:

```powershell
cd "<project-root>"
.\.venv-napari\Scripts\python.exe convert_allen_to_omezarr.py .\Allen --keyword template
```

Overwrite an existing conversion:

```powershell
.\.venv-napari\Scripts\python.exe convert_allen_to_omezarr.py .\Allen --keyword template --overwrite
```

Server/high-performance conversion example:

```powershell
python convert_allen_to_omezarr.py /path/to/Allen --keyword template --output /path/out/allen_template.ome.zarr --chunk 128 --overwrite
```

Why OME-Zarr:

- NIfTI `.nii.gz` is a compressed monolithic volume.
- OME-Zarr is chunked and multi-scale, which is better for LoD/streaming.
- The tradeoff is bigger disk size but faster access to local chunks.

Expected size:

```text
~1 GB to 3 GB
```

depending on chunks/compression.

### `open_omezarr_napari.py`

Opens an OME-Zarr explicitly with `napari-ome-zarr`.

Use:

```powershell
cd "<project-root>"
.\.venv-napari\Scripts\python.exe open_omezarr_napari.py .\allen_template.ome.zarr
```

Notes:

- Opening directly with `napari path/to/file.ome.zarr` caused a reader ambiguity:

```text
Multiple plugins found capable of reading ...
```

- This script forces `plugin="napari-ome-zarr"`.
- It also tries to move the slider to the center and auto-adjust contrast.
- At one point the OME-Zarr image appeared empty. Possible causes:
  - napari opened an empty/black first slice;
  - contrast issue;
  - OME-Zarr metadata/axis issue;
  - conversion produced a structure not fully accepted by `napari-ome-zarr`.

## Technical Lessons So Far

### NIfTI

NIfTI `.nii.gz` is fine for storage and compatibility, but bad for game-like streaming:

- compressed as a large block;
- not chunked for LoD;
- slow to read arbitrary slices at high resolution;
- not ideal for interactive 3D switching.

### OME-Zarr

Better target for scientific LoD:

- chunked;
- multi-scale;
- compatible with napari;
- closer to virtual texturing / tiled streaming.

However, OME-Zarr must be written with metadata and axes that readers expect.

Current local state:

- `allen_template.ome.zarr` exists locally.
- It currently contains one Zarr array at path `0`, shape `(1140, 1320, 800)`, dtype `uint16`.
- Root OME-Zarr `.zattrs` metadata has been added so `napari-ome-zarr` can detect it as OME-Zarr.
- This local copy is not yet a full four-level pyramid. It should be regenerated from the original `10/25/50/100 um` NIfTI files when those files are available in `.\Allen`.

### Napari

Good for:

- scientific prototyping;
- verifying multi-scale data;
- quick slice/volume inspection.

Less ideal for:

- custom 4-viewport medical UI;
- game-like interaction;
- explanatory popups;
- polished 3D atlas experience.

### Custom PyQt/Vispy Prototype

Good for proving the orthoview + 3D concept.

Weaknesses:

- rough UI;
- no anatomical metadata yet;
- no real mesh/object selection;
- 3D volume rendering is still limited by data size.

## MorphoNet / MorphoNet 2.0 Comparison

MorphoNet/MorphoNet 2.0 is a strong reference for the project.

It is a biological 3D/3D+t visualization environment using Unity and Python, focused on:

- 3D visualization;
- segmented biological objects;
- meshes;
- curation/correction;
- time-lapse and lineage;
- metadata/properties on objects.

But the project here is different:

| Topic | This Project | MorphoNet / 2.0 |
|---|---|---|
| Brain atlas Allen | Central | Not specifically central |
| Multi-resolution LoD `10/25/50/100 um` | Central | Not the main focus |
| 3D biological interaction | Yes | Yes |
| Segmentation correction | Not central | Central |
| Time-lapse 3D+t | Not central | Central |
| Educational/anatomical popups | Desired | Similar metadata idea |
| Game-engine scene | Desired, likely Unreal | Unity |

MorphoNet should be cited as:

> A strong reference for interactive biological 3D visualization, object metadata, and game-engine-based scientific exploration.

But not a direct replacement, because the intended project is more:

> A multi-scale interactive brain atlas viewer with anatomical LoD, local resolution increase, and explanatory interaction.

## Unreal Engine Direction

The user knows Unreal Engine better than Unity.

The project can absolutely be built in Unreal.

Recommended architecture:

### Data/Python Pipeline

Use Python to prepare assets:

- read Allen template and annotation volumes;
- use the annotation atlas to extract regions;
- generate meshes per anatomical region, likely via marching cubes;
- simplify meshes at multiple LoD levels;
- export meshes as `.glb`, `.fbx`, or `.obj`;
- export metadata JSON:

```json
{
  "id": 123,
  "name": "Hippocampal formation",
  "acronym": "HPF",
  "description": "...",
  "color": "#...",
  "parent": 456
}
```

### Unreal Viewer

Use Unreal for:

- orbit/fly camera;
- brain scene;
- region meshes as actors/components;
- raycast/line trace on click or hover;
- highlight selected region;
- UMG popup with anatomical information;
- hide/isolate/transparent regions;
- search/filter region hierarchy;
- mesh LoD or Nanite for detail.

### Multi-Resolution In Unreal

There are two LoD concepts:

1. Mesh LoD:
   - whole brain at 100 um;
   - big regions at 50 um;
   - selected/small regions at 25 or 10 um;
   - simplified/detailed meshes based on camera distance and selection.

2. Voxel/image LoD:
   - volume/slice data from OME-Zarr or a custom chunk format;
   - show high-resolution slices locally around selected anatomical regions;
   - potentially convert chunks to Unreal-friendly textures/volume textures.

Good framing:

```text
LoD camera = distance to object
LoD anatomical = importance/selection of a structure
LoD scientific = physical resolution available
```

## Suggested Next Steps

1. Obtain Allen annotation volume, not only the template intensity volume.
2. Obtain Allen structure metadata/tree.
3. Generate a small proof-of-concept mesh for one or a few regions.
4. Export those meshes plus metadata JSON.
5. Import into Unreal.
6. Implement:
   - orbit camera;
   - click/raycast;
   - highlight;
   - popup with region name.
7. Later add:
   - mesh LoD;
   - high-resolution local slices;
   - OME-Zarr/chunked streaming;
   - educational annotations.

## Web Viewer - Latest Milestone

The current web viewer now includes a compact tool panel on the left side of the 3D view:

- a global brain opacity slider from 10% to 100%;
- a searchable region dropdown supporting name, acronym, and Allen ID;
- independent visibility checkboxes for the whole brain and each exported region;
- direct region selection by clicking its name in the dropdown.

The former region controls were removed from the upper-right header. In 3D clip mode, pointer movement no longer triggers region hover highlighting, so the clipped anatomy remains visually stable. Existing explicit selection remains available and the isolated-region behavior remains opaque and neutral.

Validation completed:

- TypeScript compilation passes;
- Vite production build passes;
- desktop browser test passes for region search, menu selection, opacity adjustment, and clip mode;
- no browser console warnings or errors were observed.

### Clip opacity correction

Opacity is now scoped to 3D clip mode. The control is disabled for the complete-brain and plane-only modes, which always render the brain at full opacity. Changing opacity no longer recreates Three.js materials, so the brain's clipping plane is preserved. The opacity value is retained when switching away from clip mode and is restored when returning to it.

The final clip-mode rule is more specific: the opacity slider affects only the retained brain and non-selected structures. Selection does not add another dimming pass in clip mode. The selected region remains fully opaque, colored, and visible in its complete geometry across the cutting plane. At 100%, the retained brain is therefore genuinely opaque; lowering the slider reveals the selected internal region without changing that region's own opacity.

### Clean ghost brain mode

The continuous clip-opacity slider was replaced with three stable envelope presets: Opaque (100%), Attenuated (50%), and Ghost (20%). In clip mode, only the complete-brain envelope and the explicitly selected region are rendered in 3D; all other exported region meshes are hidden to avoid overlapping transparent surfaces. The selected region remains complete, colored, and opaque. Hovering a region in the 2D slice no longer swaps the 3D ghost-mode selection. Browser validation confirmed clean switching between presets and between selected regions without console errors.

### Adaptive clip context

The continuous 10-100% opacity slider was restored and now controls the currently displayed anatomical context. When the complete-brain envelope is enabled, it is the sole transparent context around the opaque selected region. When the complete-brain envelope is disabled, every checked region becomes part of the context and unchecked regions remain hidden; the selected region still stays complete, colored, and opaque. This keeps the clean envelope rendering by default while allowing custom multi-region compositions through the region list. Browser validation covered a three-region context at 35% opacity with no console errors.

### Camera-relative transparent depth

Transparent context regions in clip mode now use camera-relative front-to-back ordering with depth writes enabled. Each frame, the visible region meshes are ordered by their transformed distance to the active camera. The first surface reached at a pixel writes depth, preventing farther transparent regions from accumulating at that pixel. This approximates the requested first-hit ray behavior using the GPU depth buffer rather than expensive ray tracing. The opaque selected region remains prioritized. Browser validation covered all 12 context regions at 35% opacity before and after an interactive camera rotation, with no console errors.

### Selection context outside clip mode

The adaptive opacity and camera-relative depth behavior now activates whenever a region is selected, even when the 3D slice mode is None or Plane. The context slider defaults to 35%, remains disabled only when there is neither a selection nor an active clip, and controls either the complete-brain envelope or the checked region context. The selected region stays complete, colored, and opaque. Clearing the selection restores the normal fully opaque brain automatically. Browser validation covered a thalamus selection outside clip mode at both 35% and 60% opacity, including camera rotation, with no console errors.

### Per-pixel context depth

The camera-relative region sorting was replaced with a true GPU depth pre-pass. Invisible copies of the visible context meshes first record the nearest anatomical surface for every screen pixel. The transparent color pass is then restricted to that depth, so internal or rear surfaces no longer appear and disappear when the camera crosses a region-center ordering boundary. The selected region is rendered separately, complete, colored, and opaque above the context. This behavior applies both to explicit selections outside clip mode and to the 3D clip mode. Production build and interactive browser checks passed across multiple camera angles and opacity values with no console errors.

### Selected-region depth isolation

The selected region now uses a dedicated render layer after the context pass. The context depth is cleared before that layer is drawn, allowing the highlighted anatomy to remain fully visible while restoring normal self-occlusion inside the selected mesh. Rear-facing portions of a selected structure therefore no longer appear over its front surface when the camera rotates. The second layer is rendered without repainting the scene background, preserving the complete-brain context at every opacity value.

### Desktop workspace redesign

The floating 3D controls and region dropdown were replaced with a permanent, collapsible desktop sidebar. It now groups the full/plane/clip display mode, retained clip side, context opacity, searchable region visibility list, and the active-region inspector. The region list scrolls independently while the selected-region metadata and actions remain anchored at the bottom. The slice panel now contains only its orientation tabs, image, index, coordinate, and position slider. Region actions were clarified as Show only, Hide, and Clear, while the global action is labeled Reset display. The layout was browser-tested at a 1600 x 900 desktop viewport in full and collapsed states, including clip mode, with no console errors.

### Depth-aware slice and selection

The clip section and selected region now share one isolated overlay layer and one depth buffer. The transparent brain context is rendered first, then its depth is cleared before the section and selected anatomy are rendered together. Their visibility is therefore resolved per pixel from their real camera-space depth: selected surfaces in front remain intact, while the section remains visible wherever it is spatially exposed. Neither object has a global always-on-top priority. The Full, Plane, and Clip segmented control also fills the complete sidebar width.

### Region-list hover parity

Hovering a region row in the desktop sidebar now drives the same transient highlight as hovering that structure directly in the 3D brain: the target receives its Allen color, the remaining brain is attenuated, and the anatomical information panel appears without creating a persistent selection. Leaving the row clears the effect. The existing stability rule is preserved, so transient hover remains disabled while a region is selected or clip mode is active.

## Confirmed Near-Term Roadmap

The next data milestone is multi-resolution slice viewing. The initial target is `10 / 25 / 50 um` (with `100 um` kept as a possible later level). Switching levels must preserve the same physical anatomical position rather than the same raw slice index. The first implementation will change the 2D reference images and annotation masks only; the current 3D GLB region meshes remain shared between all slice resolutions. Polygon mesh LoD is a separate rendering optimization and can be added later without changing the scientific slice resolution.

Later planned work, after the multi-resolution milestone:

- import a personal mouse-brain image or volume and integrate the user's existing Allen registration code;
- add connectivity maps;
- integrate the future M2M tool supplied by the user.

### Web multi-resolution milestone

The web viewer now supports native Allen `10 / 25 / 50 um` slice levels. The selector is located in the 2D slice header and affects the coronal, sagittal, and axial reference images, interaction masks, and the section texture shown in 3D clip mode. The GLB brain and region meshes do not change with slice resolution.

Resolution changes preserve physical position in millimetres across every orientation. For example, `6.60 mm` maps to coronal index `660` at 10 um, `264` at 25 um, and `132` at 50 um. Wheel navigation, the position slider, region hover masks, and clip mode all use the active level's native slice count.

The official Allen CCF 2017 annotation and average-template NRRD volumes for 10 and 50 um are stored in `data-source/allen-multires`. The reusable `export_web_slice.py` exporter accepts repeated `--resolution` options and generates resolution-scoped assets below `web/public/atlas/slices/<resolution>`. Approximate generated web-data sizes are 205 MB at 10 um, 25.8 MB at 25 um, and 5.7 MB at 50 um.

Validation completed:

- TypeScript compilation passes;
- Vite production build passes;
- all three orientations load at native dimensions for each level;
- physical positions remain stable when changing resolution;
- changing resolution in 3D clip mode preserves clip mode;
- no browser console warnings or errors were observed.

### Region-menu preview in clip mode

The region list now has its own transient preview state. In 3D clip mode, hovering a menu row displays that region complete, opaque, and Allen-coloured above the clipped context without creating a persistent selection. Leaving the row removes the preview. Direct pointer hover on the 3D brain remains disabled for scene highlighting in clip mode, preserving the intended stable cut visualization. Keyboard focus on a region row provides the same temporary preview.

The same transient 3D preview is now enabled when hovering an annotated region on the 2D slice while clip mode is active. Direct hover on the 3D mesh itself remains disabled in clip mode, so camera inspection of the clipped brain stays stable.

### Project cleanup audit

A conservative cleanup pass removed only rebuildable or verified duplicate content:

- the Vite `web/dist` output;
- TypeScript and Python build caches;
- the legacy top-level 25 um slice folders, after confirming they exactly duplicated `web/public/atlas/slices/25`;
- 422 MB of unreachable Git objects after verifying that the repository had no commits, refs, reflogs, or staged files.

Generated slice and mesh exports, the legacy OME-Zarr, source atlas data, virtual environments, and build outputs are now explicitly ignored by Git. The cleanup recovered approximately 707 MB and reduced the project directory to about 2.65 GB. Optional deeper cleanup remains possible by removing the rebuildable Napari environment and its obsolete single-level OME-Zarr prototype.

### Web-first project structure

The optional deeper cleanup is complete. The obsolete `.venv-napari` environment and `allen_template.ome.zarr` prototype were removed, recovering approximately 930 MB more. The Napari source files remain available under `legacy/napari`, with their project-root paths adjusted for the new location.

The former monolithic `web/src/main.tsx` was separated without changing viewer behavior. The entry point now only mounts React; atlas metadata, resolution helpers, and anatomical transforms live in `web/src/atlas.ts`; 2D mask interaction lives in `web/src/InteractiveSlice.tsx`; and the main interface lives in `web/src/App.tsx`. A root README now documents local startup, generated assets, and the source layout.

The production bundle is separated into application, React, React Three Fiber, and Three.js chunks for better browser caching. TypeScript compilation, the production build, Python syntax checks, and browser tests of region selection plus 10/25 um switching all pass without console errors.

### First runtime optimization pass

The 3D canvas now renders on demand instead of continuously while the scene is idle, and its device-pixel ratio is capped at 1.5 to reduce GPU work on dense desktop displays. Orbit rotation, damping, selection, and clip overlays still request frames normally when the scene changes.

The whole-brain envelope is preloaded first and each anatomical region has its own Suspense boundary, so the main brain can appear before every regional GLB has finished loading. Region and annotation-mask lookups now use precomputed ID maps, sidebar search results are memoized, and 2D slice images use asynchronous decoding. Browser checks covered selection, clip mode, and camera rotation without console warnings or errors.

### Personal-volume registration import

The supplied `Recallage_Allen.zip` was inspected and integrated under `registration/`. It targets individual 3D RARE acquisitions in NIfTI format and performs N4 correction, ANTsXNet mouse-brain extraction, affine Allen-to-subject registration, and nearest-neighbor projection of bilateral Allen labels. It can also compute bilateral ROI statistics for 3D quantitative maps or 4D MESE series.

The web interface now exposes the first native-space registration milestone. Once a NIfTI import is ready, `Recaler Allen` launches `map_allen_to_image.py` on the already extracted brain with the full SyN preset. Progress, recent logs, failures, completion, and persisted results are available through the local Vite API. This milestone computes and validates the native Allen template and label volume.

Native registered labels are now exported to `registration/native-web` for the current import. The 666 detailed Allen labels remain preserved in the NIfTI result and are collapsed into the same 12 major anatomical groups used by the current UI. Imported slices can display all registered boundaries, resolve the region under the pointer, select it, and show its existing information panel. An already completed registration is upgraded through an export-only pass instead of rerunning SyN. Python child processes are explicitly configured for UTF-8 output on Windows so accented progress messages remain readable.

A portable `map_allen_to_image.py` entry point replaces the original hard-coded shared-server Python path. It accepts an already extracted brain when requested, validates NIfTI geometry, preserves the affine transform, validates integer labels, and emits a `registration_manifest.json` for the future web integration. Heavy models and atlas resources remain local and ignored by Git.

The Windows workstation now has a dedicated `.venv-registration` environment with ANTsPy. The web dialog accepts a user-selected `.nii` or `.nii.gz` and runs the full SyN registration through the local Vite API. A first quick registration completed technically but produced anatomically incorrect native overlays. Investigation showed that the imported image and extracted brain matched the historical `derivatives` inputs, while the fixed atlas used a different physical axis geometry and the quick preset. Registration now uses an Allen resource that is voxel-identical and geometrically identical to the historical FC3R `100_AMBA_ref`, paired with official Allen labels transformed into the same grid. Existing quick results are not reused by the web exporter.

The registration-space web exporter now reads the annotation resource recorded in each registration manifest instead of assuming the site's original axis order. FC3R-oriented registration volumes are converted back to the site's display axes only during export. If the expensive SyN succeeds but a later export fails, completed native assets can be regenerated without rerunning SyN, and the local API reconciles the recovered result from manifest timestamps.

Native Allen export now also builds one GLB mesh for each of the 12 major anatomical groups. In imported-image mode, the region selected or hovered from a 2D slice or the region list is rendered in its Allen color inside the extracted subject-brain surface. Both meshes use the same native voxel transform, reordered spacing, and volume center; selected regions remain complete when the 3D clipping mode is active.

The imported-image interface was simplified after the registration workflow made the two headers visually crowded. Once an image exists, import replacement, Allen registration status/actions, and deletion are grouped under a single `Image` menu with a small status indicator. The slice header presents native resolution in its subtitle and uses compact checkbox-style controls for Allen regions and the extraction-mask outline.

### Connectivity milestone 1

The first Allen connectivity milestone intentionally covers one experiment at a time in Allen space and only the 2D slice views. A `Connectivité` dialog accepts an Allen experiment ID (initially `100140756`), then a local Python worker downloads the 50 um `projection_density`, `injection_density`, and `data_mask` grid volumes directly from the Allen API. Raw NRRDs and generated overlays are cached under `registration/connectivity/<experiment-id>`.

Projection density is exported as a yellow-green logarithmic heat overlay and the injection site as orange-red. Both are restricted to the Allen anatomical support so weak experimental signal outside the brain is not displayed. They are exported as independent transparent layers and follow the current physical slice position across the existing 10/25/50 um Allen reference levels. A compact slice-header panel controls overall visibility, projection and injection independently, overlay opacity, and the minimum visible signal. 3D connectivity rendering, experiment search/metadata, structure summaries, and projection into an imported mouse remain deliberately deferred to later milestones.

The same experiment is also exported as a compact 100 um intensity volume for the 3D Allen view. A GPU ray-marching shader renders projection density with maximum-intensity projection (MIP), so paths appear continuous instead of exposing the regular voxel lattice. The shader uses a fixed 112 samples per camera ray and the 3D canvas temporarily uses DPR 1 while MIP is active to avoid GPU context loss. Injection is represented by a separate orange-red 3D marker whose weighted center and equivalent radius are computed from the injection-density volume. Projection and injection visibility, opacity, and minimum projection signal reuse the 2D controls. Enabling connectivity automatically uses the viewer's context opacity for the anatomical meshes so internal signal remains visible, and MIP sampling respects the active 3D clipping plane. Weak projections remain green and strong projections transition through yellow to white. Experiment search/metadata, structure summaries, and projection into an imported mouse remain deliberately deferred to later milestones.

The connectivity loader now offers two complementary entry paths. `Par région` resolves a structure name, acronym, or numeric structure ID through the official Allen ontology, then queries the stable `ApiConnectivity` metadata table and presents a compact list of experiments with the primary injection structure, experiment ID, line/strain, sex, and injection volume. Any result can be loaded directly through the existing cached preparation pipeline. `Par identifiant` preserves the original direct experiment-ID input for known datasets. Search itself does not download volumetric grids; the heavy preparation only begins after the user explicitly chooses an experiment.

The first native-connectivity milestone is implemented for 2D validation. When an imported image has a completed Allen registration and an Allen connectivity experiment is loaded, `Projeter sur l'image` converts the 50 um connectivity grids into the exact 100 um registration-atlas geometry and applies the already saved inverse SyN transforms. Projection density uses linear interpolation, the validity mask uses nearest-neighbor interpolation, and the result is restricted to the extracted native brain. Separate projection and injection overlays are exported for every native coronal, sagittal, and axial slice. The Allen-space maps remain untouched, and native 3D connectivity is deliberately deferred until the transformed 2D alignment has been inspected.

Native connectivity now also exports a full-resolution compact projection volume and a native injection marker. The 3D MIP renderer accepts anisotropic native voxel spacing and a source-specific center, so the transformed signal shares the imported subject mesh's centered display coordinates instead of the Allen atlas offsets. Projection threshold, opacity, clipping, and injection visibility continue to use the existing connectivity controls. Native projections created before this extension must be regenerated once with `Reprojeter sur l'image` to produce the 3D volume files and updated manifest.

The top-bar `Revenir à zéro` action is an explicit destructive session reset. After user confirmation, the local API refuses the action while any worker is active, verifies that both deletion targets remain inside `registration/`, removes every imported-image job and all derived extraction/registration/native-connectivity outputs, removes every downloaded and prepared connectivity experiment, recreates the empty cache directories, and resets all in-memory states. The interface then returns to the centred 25 um coronal Allen view with its default camera and controls, exactly as on a first launch. Static Allen atlas resources, source code, environments, and user-supplied source archives are never deleted.

The first direct registration-to-viewer experiment was removed from the interface after it exposed incorrect slice presentation. Registration code and prior outputs remain available locally, but the web button no longer launches ANTs or displays a registered result.

The current web milestone is a clean native import step. The top-bar `Importer` button accepts a user-selected 3D `.nii` or `.nii.gz`, then generates a GLB surface and native coronal, sagittal, and axial slices without registration or Allen overlays. NIfTI geometry is canonicalized, each plane uses the file's own slice count and spacing, and the interface switches to `Image importée`. An `Allen / Image importée` selector permits returning to the atlas. Region controls and interaction masks are hidden in native-image mode because they are not scientifically meaningful before registration.

The native import conversion uses the same axis convention as the Allen resources displayed by the site: transpose NIfTI axes to `(1, 2, 0)`, then flip the first two axes. Imported slices must be regenerated after any orientation change by importing the source NIfTI again.

The threshold-derived GLB surface and the temporary three-plane 3D replacement were removed. Native import now runs ANTsXNet mouse-brain extraction first, uses the extracted mask only to generate the GLB brain surface, and keeps the original acquisition intensities for the 2D slices. This extraction is independent from Allen registration. The extraction environment requires `registration/requirements-extraction.txt`, while the pretrained ANTsXNet assets are already stored under `registration/resources/antsxnet`.

The imported sagittal presentation is mirrored horizontally relative to raw NIfTI storage so that anterior is on the left and posterior/cerebellum on the right, matching the Allen sagittal convention used by the site. The corresponding imported 3D sagittal plane transform is mirrored as well so its texture remains spatially coherent with the extracted mesh.

When a native import is active, the top bar exposes `Supprimer l'image`. This deletes the uploaded NIfTI and all derived extraction/viewer resources for the current import, clears the persisted import state, and returns the interface to the centred Allen atlas. Deletion is rejected while an extraction is running.

## Important Caveats

### Lightweight region highlight optimization (2026-11-16)

Mesh initialization now preserves existing vertex normals instead of recalculating them on each mount; missing normals are still computed once on the shared GLTF geometry. A bounded set of 128 ready URL strings (not geometry copies) tracks actually loaded detailed meshes. Native slice/tree hover uses an 80 ms cold intent delay instead of 140 ms and no deliberate delay for already-loaded revisions; click remains immediate. There is no bulk mesh prefetch or new background generation. First-time native mesh generation/loading can still take time. Tests cover bounded bookkeeping, revision isolation, preserving normals and computing missing normals only once. Manual validation: hover the same region twice in Allen/native, click to lock and clear it, compare rapid tree traversal and verify lighting is unchanged. Keep local, no push.

### Readable cut face with volumetric connectivity (2026-11-16)

The MIP projection/injection volumes use depthTest=false and were painting through the newly depth-tested section. The renderer now allocates stencil; only visible, non-discarded anatomical cut-face pixels mark reference 1. Volumetric connectivity and the injection-marker fallback test NotEqual against that mask without modifying it, only in clip mode. This preserves the slice's own 2D connectivity/annotation composition while keeping MIP visible around the cut and from the retained side; outside clip mode the stencil test is disabled. Normal frame clearing resets the mask. A full page reload is required for an existing canvas to gain its stencil buffer. Unit checks pass and a cached sagittal scene was visually checked without new processing. Keep this fix local; no push requested.

### One-sided, depth-tested 3D cut face (2026-11-16)

The textured section no longer uses DoubleSide or the selected-region overlay pass (which clears depth). It stays on scene layer 0 with depth testing/writes, and chooses FrontSide/BackSide to face the removed half, accounting for the mirrored Y anatomy group and the different native sagittal convention. Existing selected-region overlay behavior is unchanged. Geometry tests cover all Allen orientations/resolutions/directions plus native sagittal orientation; a cached local scene visibly hid the section from the retained side and showed it from the open side. Test orbiting and switching retained sides in Allen/native modes. Keep changes local per latest user instruction.

### Detailed annotations on the 3D cut face (2026-11-16)

The clip-face shader now composites the exact detailed region-outline URL used by the right-hand slice, above connectivity. This applies to Allen and registered native images and follows orientation/index/resolution and the Regions visibility switch. Outline colors/alpha are preserved (not thresholded with connectivity), and unloaded/missing outlines never replace a different slice's data. Existing 3D surface picking still uses the major groups; this change concerns contours on the cut image, not hundreds of extra meshes. User returned to local testing and revoked automatic pushes; keep this change local.

### Connectivity on the 3D cut face (2026-11-16)

Clip mode's anatomical slice mesh now composites the same projection/injection overlays as the right-hand slice. App derives URLs once for both views (Allen and native), retaining active experiment, resolution/index mapping and revision. A shared canvas compositor supplies exactly the same opacity/threshold and projection-before-injection draw order to 2D and the GPU slice texture. Async loads use the existing bounded decoded-image cache, cancel obsolete requests and dispose replaced GPU textures; missing overlays do not crash/hide anatomy. Base slice alpha still clips signal to its anatomical shape. The full 3D connectivity volume/clipping behavior is unchanged. Small compositor/cache tests and TypeScript verification pass; a local cached experience was visually checked in coronal/sagittal clip views without downloading or recalculating data. Manual Mac test: show an experience, enable Brain cut, move slices/change orientation, adjust opacity/threshold, and toggle projection/injection/whole map in Allen and native modes. Push each completed correction today as requested.

- Latest user instruction (2026-11-16): they resumed testing on the shared machine. Stop automatic commits/pushes; keep subsequent changes local until they explicitly request publication. This supersedes the earlier same-day auto-push instruction for Mac testing.

### Connectivity preparation timeout (2026-11-16)

An external Mac test downloaded Allen volumes in 2.4 seconds but hit the fixed five-minute total deadline after exporting coronal and sagittal overlays. Replaced that wall-clock deadline with a five-minute no-progress watchdog refreshed by structured Python INFO/OK/CACHE messages, plus an absolute thirty-minute maximum. Cancellation/error/completion clear both timers. Overlay export now reports every 25 completed slices instead of 100, without changing image quality. This removes premature interruption of slow but progressing preparation; it is not a speed optimization. Timer simulation tests, connectivity tests, synthetic Python export tests and TypeScript checks pass. Real Mac retry remains to be performed after publishing the fix.

### Mac Intel dependency profile (2026-11-16)

Intel macOS no longer has official TensorFlow 2.21 wheels. Requirements now select TensorFlow 2.16.2 plus NumPy 1.26.4 only for darwin/x86_64; all other platforms retain TensorFlow 2.21.0 and NumPy 2.3.5. ANTsPy 0.6.3 provides a CPython 3.12 macOS 15+ Intel wheel, so setup/startup share runtime_support.py to reject older Intel macOS explicitly. PyPI metadata for ANTsPy, ANTsXNet, TensorFlow, matplotlib and scikit-image was inspected; platform-marker unit tests pass. This is dependency-level compatibility, not a validated Mac extraction run. The user's target reports macOS 15.7.7 and x86_64. Python itself is absent there; README now describes installing Python 3.12 with uv without requiring Homebrew. No real Mac environment or scientific pipeline was executed by the agent.

### Startup dependency gate (2026-11-16)

The local server now discovers Python interpreters from .venv-registration, active VIRTUAL_ENV/CONDA_PREFIX and PATH (bounded to 12 existing paths; no disk scan or automatic installation). GAMEBRAIN_PYTHON is authoritative and is never silently replaced. Supported Python remains 3.12/64-bit. Lightweight discovery checks module presence; up to two otherwise complete candidates are then runtime-import checked with a timeout. One verified interpreter supplies ALL scientific jobs, without mixing packages across environments. Required resource/model files are checked for presence/nonempty content; full checksums remain in setup/doctor. The server caches the report, serves GET /api/environment and POST /api/environment/recheck, and blocks scientific start requests while unavailable/checking. The frontend EnvironmentGate runs before mounting App, shows missing versus broken modules, Python path/version and recovery instructions, and opens the viewer automatically when ready. No installation is modified automatically. setup/doctor deliberately still target the local venv or an explicit GAMEBRAIN_PYTHON, as documented. Unit/UI checks and a live local report confirmed all required imports usable on the developer Windows machine; colleague/macOS needs manual validation.

## Planned Scientific Extensions

### Regional modality measurements

The first regional-measurement milestone is implemented for imported 3D modalities. In native-image mode, selecting an Allen structure while a modality is active automatically displays its measurements below the 3D scene. The server verifies that the prepared modality and native Allen labels share the same NIfTI grid, includes every descendant of the selected ontology node, excludes zero and non-finite samples, and reports voxel coverage, physical sampled volume, mean, standard deviation, median, minimum, maximum, P5, and P95. A separate `Exporter les valeurs` dialog preselects the active structure, supports searching, selecting several or every available native region, and downloads a UTF-8 semicolon-delimited CSV. Batch export loads the modality and label volumes once and adds P25/P75 for future distribution graphs. Graphs and multi-modality exports remain deferred.

- Extend the web viewer from the 12 major Allen groups to the detailed Allen ontology. The first milestone targets exact 2D identification at 25 um; detailed meshes will be loaded on demand later.
- After a RARE image has been registered to Allen space, allow additional modalities from the same subject/session to be imported into that spatial reference.
- Extract regional measurements from selected Allen structures in 3D quantitative volumes and, later, in 4D acquisitions such as MESE series.
- Keep registration quality control, richer connectivity analysis, session export, and processing robustness in the roadmap after detailed annotations.

- If data from different sources are used, they must be registered/aligned to the same atlas space.
- Downsampling intensity images is not the same as downsampling labels.
- For label/segmentation volumes, use nearest-neighbor or majority voting, not bilinear interpolation.
- The Allen `10/25/50/100 um` template levels are already aligned as atlas resources, which makes them suitable for LoD.

### Native slice comparison (2026-11-13)

The first comparison milestone adds a Compare / Single view toggle in the imported-image slice header when at least one complementary modality is available. Two panes share the existing orientation, slice slider, wheel navigation, annotations and connectivity overlays. Each pane independently selects RARE or a prepared modality; modalities have independent Min/Max, palette and inversion settings retained per volume while comparison stays open. RARE remains the reference WebP image with its existing intensity rendering. The normal viewer, 3D scene and measurement source are unchanged. Raw modality slices reuse the existing bounded cache; loading/errors are explicit rather than showing a stale quantitative slice. Comparison does not anatomically register modalities.

Next agreed milestone: visual registration QC using the Allen template warped into native space (not implemented yet). Manually verify comparison in all three orientations, independent intensity controls, switching between two modalities, and return to the single view. Build and 17 UI tests passed; no new import or scientific processing was launched for verification.

### Visual registration QC (2026-11-13)

Implemented an optional native-image "Check registration" mode. It cross-fades the original RARE and the existing Allen template warped into native space, retaining shared orientation and slice navigation. Annotations/connectivity are hidden only in this inspection view; the normal viewer and 3D remain unchanged. The first QC image request lazily exports all native Allen slices without running registration, checks shape AND affine against the native brain image/labels, uses the exact existing native display-axis convention, then caches the derived slices. Preparation is deduplicated and bounded by a timeout; destructive session changes are blocked while exporting. These are qualitative views, not a registration accuracy score, and the different MRI/Allen contrasts need manual interpretation. Synthetic geometry/orientation/cache tests and UI rendering tests pass; real-data visual assessment is left to the user.

### Modality session guard (2026-11-13)

Modality import now asks Same session / Different session / Not sure inside the existing dialog. Same-session import requires explicit confirmation that the volume is already anatomically aligned with the reference RARE, including permission to adapt the grid if needed. The server rejects uploads without this declaration before writing a file. The declaration is a user assertion, not automated anatomical validation: identical shape/affine cannot establish anatomical alignment. Confirmation resets on file/reference changes and successful import. Different/uncertain sessions are blocked with an explanation: register the second session's RARE to the reference, then transform its modalities. This multi-session workflow is not implemented yet; do not redirect users to replace the reference image. Previously imported modalities remain unchanged and are not retroactively validated.

### Stop active tasks (2026-11-19)

A global Stop button and Stop actions in workflow progress panels cancel active uploads, Python processing (import/extraction, Allen/session registration, modalities, connectivity/native projection, QC, statistics/CSV) and native mesh worker jobs. The task supervisor launches scientific jobs in dedicated POSIX process groups and uses taskkill /T /F on Windows, waits for process closure, blocks starts while stopping, and also stops jobs on server shutdown. Local API-only DELETE /api/tasks/cancel returns refreshed job states; GET /api/tasks/status exposes activity without counting an idle mesh worker. Upload abort signals cancel the browser transfer and server write stream; generation guards reject late client responses and queued mesh starts. Interrupted jobs use a neutral Stopped by user message (failed status for backwards compatibility), and incomplete registration/connectivity ready manifests are invalidated while unrelated completed jobs remain. Native detailed GLBs are published by atomic rename to prevent cancelled writes appearing valid; stopped region loader caches are cleared. Tests use mock process termination and synthetic UI/upload checks, not real imports or ANTs jobs. Manual validation is required for actual OS process-tree termination: stop an upload, an import/registration, connectivity preparation and a session/modalities job; verify progress stops, completed datasets remain, and retry/reload works.

### Visible 3D cut-face tooltip picking (2026-11-19)

Click follow-up: clip-mode hover and click now share clipHitFromEvent/resolveClipHit, including cut UV decoding and foreground surface lookup. The cut face no longer swallows clicks; the anatomical group handles them and dispatches exact cut/detailed labels separately from major-family surface picks. Clicks preserve Shift and the hit hemisphere, retain camera-drag protection, and have a separate async sequence invalidated by new gestures or slice/source changes so pointer motion cannot silently cancel a valid click or commit an old result.

The 3D slice section now participates in pointer picking. In clip mode, tooltip picking filters invisible objects, material clipping planes, depth-only meshes and non-anatomical volume proxies, respects cut alpha and the selected-region foreground render layer, and reads exact detailed labels from cut-face UVs using the same masks as 2D. Visible foreground anatomy retains surface-based identification: annotated meshes identify themselves, Allen brain context samples nearby 25um annotation voxels, and imported anatomy uses the native region picker. Async picks are sequence-guarded and hover state is cleared during camera drags/leaving the canvas. Cut pixels use the existing bounded cache; no new datasets or registrations are generated. Unit checks cover clipping/occlusion, transparent cut pixels, foreground overlays and coordinate conversion. Manual check: hover internal cut regions, rotate so anatomy covers the cut, scroll slices, and verify locked selections stay unchanged.

### Multi-region selection (2026-11-19)

Tree hemisphere follow-up: Allen tree rows now have compact L/R buttons (no duplicated branches), with independent pressed states from the structured selection. Hover/click on the region name explicitly targets Both, while L/R hover/click explicitly targets that side; Shift remains additive and the global Both hemispheres mode overrides unilateral targets. This replaces the previous tree behavior that reused the last spatial hemisphere. These targets are hidden in native view until native hemisphere support exists.

Hemisphere phase 1 is Allen-only. The default is automatic unilateral hover/selection from the pointed anatomical hemisphere: 2D uses image position (sagittal index for profiles), and 3D uses the region ray intersection relative to the atlas midline. An unchecked-by-default Both hemispheres checkbox replaces the manual Both/Left/Right selector; checking it enables bilateral previews and subsequent picks. Tree hover/click uses the hemisphere last pointed at in a spatial view (initially right), or Both when checked. Shift-click retains independent {region ID, hemisphere} pairs, with L/R badges and individually removable entries. Both cannot coexist with a unilateral entry for the same ID. 3D highlights are clipped at the true atlas midline using world-mm planes, without duplicating cached meshes. Isolate keeps its own hemisphere selection so Escape does not reintroduce the other half, and Return restores the prior visibility. Native hemisphere support is deliberately deferred: it needs a warped midline/hemisphere mask, not a split at the native image center. Switching to the imported view discards unilateral selections and exits unilateral isolation; native measurements/exports remain explicitly bilateral. Manual check: hover/pick either half in Allen 2D and 3D, Shift-click the other half, toggle Both hemispheres, then Isolate/Escape/Return. No recalage or real-data processing was run by the agent.

The interface is English-only: language selectors/provider/preferences have been removed, numbers and document language use English. The existing source-message-to-English adapter is retained for server messages and dynamic text; original technical logs and user/anatomical content remain untouched. Page loads open Allen even when a previous imported image is restored. Only a newly requested import switches to the subject when its assets finish preparing; restored assets remain accessible through Imported image. Manual check: reload while viewing a modality and verify Allen opens, switch to the retained imported image, and confirm a new import still displays on completion.

Selection is now one ordered collection of {id, detailed} entries, shared by Allen/native viewers. Normal click replaces the group (or clears the sole selected item); Shift-click toggles an individual region; Shift-click on empty space preserves the group. The tree, 2D slice clicks and 3D clicks propagate Shift. Selected regions remain highlighted together; hovering and camera drags do not change the group. The information panel now keeps only Isolate/Return; visibility remains controlled by the tree checkboxes. Escape releases the group unless editing text or interacting with a dialog/menu. Return remains available after releasing an isolated selection. Reset clears selection, and CSV export preselects all selected IDs. The region information, modality measurement and experiment filter still refer to the last selected region, not an aggregate. Native 3D picks continue to select one of the 12 major regions, whereas slices/tree allow detailed labels. The tree exposes multi-selection and a count appears in the information panel. Tests cover toggle semantics, Escape policy, tree state and combined 2D masks; real-data interactions remain to be manually validated. Changes are local until a push is requested.

### Measured task progress (2026-11-16)

Long-operation dialogs share a spinning activity icon and a non-blinking progress bar. File uploads use XMLHttpRequest byte events; Python jobs publish flushed [PROGRESS] JSON records, decoded per process (including split UTF-8/lines) and exposed through existing status polling. Connectivity downloads aggregate the three files only once all sizes are known. Slice preparation counts completed slices across all orientations for native imports, modalities, Allen annotations and connectivity (Allen/native). Percentages refer to the named current stage, not an estimated overall duration. Extraction, ANTs registration, transformations and final model generation remain indeterminate with the spinner when no reliable total exists. Connectivity progress also refreshes its inactivity watchdog. No real-data job was run for this change; manually check imports, a new experiment download and registration stages. Changes remain local; no push requested.

### Independent native spaces (2026-12-01)

The former additional-RARE-session workflow has been removed. My data now selects independent native spaces (maximum five ready spaces, one loaded at a time). Their imports, attached data, Allen registrations and native connectivity calculations remain separate; switching reloads the client and restores the main per-space viewing settings. Independent spaces are not automatically registered to one another.

Adding a modality still requires explicit confirmation that it is already anatomically aligned to the active reference. Grid resampling remains supported but does not estimate anatomical alignment. The former session RARE import, session selectors, rigid-session Python script and session-transform application have been removed. Legacy session folders and previously prepared modalities are not deleted or rewritten. Historical Registered modalities retain that status and remain viewable/exportable as prepared data. The global Session menu for display reset, stopping jobs and deleting all data is unrelated and remains available.

Consolidation: successful experiment selection/download now atomically saves the preferred experiment in the active space, rather than waiting until a switch. Explicitly empty spaces stay empty; missing preferred experiments no longer silently load a different experiment. Legacy spaces with no saved preference retain their previous latest-experiment fallback. FA inspection plane/envelope visibility and Allen blend are now saved per space. Browser settings are flushed on pagehide and when the page becomes hidden, in addition to the switch and unload paths.

Synthetic checks cover repeated RARE/FA switches, separate registration labels, modality inventories, RGB/FA/tractogram files, experiment preferences across server restarts, and byte-for-byte preservation of prepared fixture files. A separate React browser probe covers real localStorage, independent slice/camera/selection/intensity/tract settings, page refresh, and blocked switching when storage writes fail. It does not render real anatomy or measure GPU memory. Manual validation remains necessary with user-imported RARE and FA datasets; no user image or real registration was launched for these checks.

### Guided help (2026-12-03)

Help in the upper-left header opens six English walkthroughs: viewer, NIfTI import/attachments, Allen registration, connectivity, dissection and scalar CSV export. Guidance highlights actual controls and follows dialog changes made by the user; it never clicks controls, selects files or sends requests. Steps have prerequisites, Back/Next/Skip, explicit Exit, minimization and an optional focus-control action. Active progress survives a refresh in sessionStorage only until exited/finished; new visitors are not forced into a tutorial. Help panels are portalled above existing dialogs, and the shared focus handler exempts help controls without removing the dialog's normal keyboard behaviour. Only UI observers run while a walkthrough is active. Synthetic browser checks cover My data → Import data → Dissection, manual menu use, prerequisite handling, non-launching focus, mobile bounds/minimization and Escape without closing the data dialog. Real imports and anatomical validation remain user tasks; no user images or registrations were run.

### Unified dissection viewer (2026-12-03)

The manual Fill all epochs action now submits exactly the epochs in the visible dissection series, including mixed prepared/imported sources. The server validates the entire bounded list before work, preserves existing provenance-valid caps, and prepares missing/stale closures sequentially under one task lock. Per-epoch status and cancellation use the existing import dialog; completion refreshes the series through Open dissection. No unrelated specimen or source mesh is included automatically.

Visual closures are now optionally generated during import (Prepare visual closure, enabled by default) for both GLB and converted OBJ epochs. The existing exact-position boundary detector and cosmetic-cap triangulation are reused; model/texture bytes and source coordinates remain unchanged. The separate boundary/closure reports use the full-quality model provenance, with viewer geometry limits; unfillable contours are reported as partial, and optional closure errors do not discard a valid import. Existing epochs without caps expose Prepare visual closure in the viewer, using the shared job lock/status/cancellation flow. A Closure color swatch controls cap colour across epochs for the current app session. Automatic caps are not anatomical reconstruction and require visual review; extra topology processing time is not benchmarked here. All verification uses synthetic geometry only.

Dissection imports now accept batches of up to 32 epochs (128 files / 16 GB total, retaining the 2 GB per-epoch limit). Each OBJ/GLB gets an editable epoch ID suggested from its filename. Shared OBJ sidecars are uploaded once and resolved from the actual OBJ/MTL references, not filename proximity; ambiguous duplicate filenames are rejected. The server owns the queue after upload and runs one Python process at a time, retaining normal per-epoch publication and GLB/preview generation. The original source directory is never rewritten. Failure/cancellation stops further work without removing completed epochs; the open dialog can retry only unfinished epochs. Closing the dialog does not stop server preparation; a server restart does not resume a pending batch automatically. Epoch progress and detailed cumulative timings are reported through the existing status endpoint. Synthetic server/Python/browser checks cover sequencing, mixed meshes, shared sidecars, duplicates, partial failure, cancellation, retry and mobile layout. No real user import was launched for this implementation.

Full session deletion now includes `Mesh/prepared` and `Mesh/imports` (prepared stages, previews, reports, visual closures, upload copies and job reports). Original source files directly under `Mesh` are preserved, but never automatically reloaded without prepared stages. The import state resets to idle, the reloaded catalog is empty, and another dissection can be imported. Deletion is blocked during active jobs/uploads and refuses symbolic-link target roots. This supersedes the earlier imaging-only reset policy.

The temporary OBJ/GLB comparison tabs have been replaced by one Dissection tab, rendering GLB only. Full-quality and preview caches, the 150 ms full-quality delay, neighbouring-stage prefetch, shared coordinates, boundaries and visual closures remain unchanged. The existing picker accepts a self-contained static GLB unchanged or an OBJ with its MTL and photographic texture for automatic GLB conversion. Existing stages and original source files are not rewritten or deleted. Direct GLB imports currently have no generated lightweight preview; prepared OBJ imports retain theirs. OBJ benchmark utilities remain available offline but are no longer part of the viewer. Synthetic tests cover import validation, conversion preservation, stage navigation, cache reuse and retry; user validation is still required on actual dissection stages.

### Optional anatomical brain masks (2026-12-02)

Generic scalar NIfTI references can use import mode `image`, which skips extraction and retains full-image slices without a brain surface. FA/RGB keep their existing native workflow. Compatible T2-weighted anatomy can still be imported first with automatic extraction, or attached later through the existing Add data dialog. Same-subject/session alignment is assumed and stated in the interface; grid checks and resampling do not perform anatomical registration.

Late T2 extraction stages outputs under `web/brain-masks/<version>` and publishes the mask pointer only after successful preparation. The original reference, quantitative values, and other attachments are retained. The uncorrected T2 is also published as a regular modality; its corrected brain image is reserved for registration. Mask resampling is nearest-neighbour. Shared display masks, comparison slices, and modality caches refresh when the new mask is published. Allen registration and brain-only controls stay unavailable for a generic reference until it has a mask. Declared metre/micron grids are normalized to millimetres in derived working references without interpolating reference voxels. Unknown spatial units retain the existing millimetre assumption.

Checks use synthetic data only: no user images are imported and no real extraction or registration is launched. The user must validate brain coverage and alignment on their own datasets.

### Dissection file import (2026-12-01)

Import data now has a Data type selector for Reference image or Dissection mesh. One multiple-file picker accepts one OBJ with its MTL and photographic texture, or a standalone self-contained static GLB. The OBJ instruction is bold. Selection validation rejects missing file categories, unsafe/duplicate filenames, multiple meshes, over 32 files and totals above 2 GB. Files stream individually to isolated Mesh/imports/jobs directories; the shared Stop action cancels transfer/preparation, and other mutations are blocked while an import holds the task slot. Python validates the actual OBJ/MTL references before conversion, rejects external paths and unsupported material maps, and currently supports one shared JPEG/PNG texture atlas. Complex multi-texture materials are explicitly rejected rather than silently altered.

Full OBJ conversion reuses the UV-seam-preserving converter and embeds original JPEG/PNG bytes without texture recompression or geometry decimation. Navigation previews are generated only if pymeshlab is installed; otherwise full quality remains usable. A supported self-contained GLB is copied unchanged, without generating a preview. Successful imports append numbered stages to a separate imported series, displayed with the existing viewer/cache/slider; opening after import selects the new stage. Source coordinates are retained and no automatic registration or hole closure is performed. Existing Mesh/prepared demo surfaces remain untouched; once user stages exist, the default dissection series is the imported series. Source uploads and prepared meshes are ignored by Git. Native-space reset remains scoped to native/connectivity data, not this separate mesh series. Series naming, ordering/removal and OBJ-vs-GLB performance comparison remain later milestones. Tests use synthetic meshes only; no supplied user OBJ or image was imported by the agent.

New dissection imports record wall-clock timings for associated-file validation, full OBJ loading/bounds, texture work, geometry checks, GLB encoding (including normals), disk writing, preview OBJ loading, texture decimation and UV seam rebuilding. Python writes timings.json in the prepared stage; the server also retains upload receive/write time, process duration (including Python startup), publication and end-to-end elapsed time in Mesh/imports/jobs/<id>/preparation-timings.json. The complete timing summary is appended separately in Technical log so it is not truncated with the twelve-line rolling log. Totals include their detailed steps and must not be added together. Hard-stopped jobs may only have server timings. Existing imports are not reprocessed and have no retroactive timings. No measured bottleneck or speedup is claimed until the user completes a representative import.

First OBJ reader optimization: the user's stage 03 timing report measured 452.67 s in Python, including 321.14 s for full OBJ reading/bounds and 88.07 s for preview decimation. Subsequent code uses the already-installed MeshLab reader for supported OBJ files at least 32 MB: positive triangular v/vt faces, two-component UVs, optional RGB vertex fields, and no explicit vn normals or other unsupported directives. Unsupported/small files and installations without pymeshlab retain the reference trimesh loader. Native vertex/face counts are checked before using its result. UV seams use exact binary keys at the viewer's float32 precision instead of a larger float64 index/UV table; position indices keep coincident disconnected surfaces separate. Explicit normal layouts remain on the reference path. Photo materials and original full-quality texture bytes are unchanged. Metadata/logs identify the reader; separate timing labels cover layout inspection, native loading, UV rebuilding and bounds.

Dissection imports now require an explicit Stage field instead of allocating the next unused number. The picker suggests IDs from explicit epo/stage/step filename markers or a bare numeric filename, never from subject/reference numbers; the user can override it. IDs normalize 8 to 08 and support one suffix letter (08b). Missing stages are allowed and the existing index-based slider visits only sorted available stages. Duplicate IDs are blocked in the form, before any file transfer on the server, and again at publication. Existing stages are never renumbered or replaced. Open dissection targets the just-imported ID, including an earlier stage inserted after later ones. Synthetic tests cover gaps, sorting, suffixes, ambiguous names, invalid/path-like IDs, duplicate preservation and publication conflicts. OBJ/GLB comparison remains a separate planned benchmark; no real-data benchmark or import was run for this change.

Differential synthetic checks cover per-corner positions/UVs/winding, disconnected coincident vertices, RGB-bearing textured meshes, original texture bytes, and reference fallbacks. GLB round-trip UV comparisons use 1e-7 absolute tolerance to account for float32 V-coordinate inversion. A reproducible synthetic-only benchmark is registration/src/benchmark_dissection_obj.py. On this machine, two alternating passes over a 717,602-triangle generated textured RGB grid (62.3 MB) measured reference loading+bounds at 6.00/5.90 s and the optimized path at 3.25/3.07 s. Earlier small-file tests did not improve, hence the size gate. These are reader-only synthetic measurements, not a projected speedup for the user's full import. No real user mesh was loaded or converted by the agent for this optimization; actual performance and visual comparison remain user validation tasks.
