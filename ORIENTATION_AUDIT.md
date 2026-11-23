# Allen Orientation Audit

Date: 2026-11-19. Diagnosis followed by hemisphere-naming and Allen scene-handedness corrections. Original experiment coordinates and camera settings remain unchanged.

## Confirmed: Hemisphere Names Are Reversed

The former site mapping assigned low ML coordinates to right and high ML to left. This is now corrected to Allen's low ML=left, high ML=right convention.

This is established independently of the camera and of approximate projection-volume sums:

| Experiment | Official injection hemisphere | Official maximum voxel AP/DV/ML (um) | Site catalogue point (um) |
| --- | --- | --- | --- |
| 180709230 | Right, hemisphere_id=2 | 3010 / 4370 / 7970 | 3010 / 4370 / 7970 |
| 475616836 | Left, hemisphere_id=1 | 3680 / 5000 / 2730 | 3680 / 5000 / 2730 |

The hemisphere comes from the injection record for structure 997 in ProjectionStructureUnionize. The opposite-side control uses metadata only, not another downloaded volume.

Corrected together: `SliceOrientation.tsx`, `regionSelection.ts` (shared atlasMLHemisphere and slice picking), `hemisphereGeometry.ts` (3D picking and clipping planes), and `regionHighlights.ts` (side masks), plus regression tests anchored to both official injection witnesses. The comparison CSV generator now uses the corrected naming too.

The previous use of BrainGlobe's ASR metadata was insufficient: the Allen grids and API records must be checked directly. The anatomical interpretation previously given for the displayed R/L labels should not be relied on until corrected.

## Confirmed: Marker And Injection Grid Agree

For 180709230, using the already downloaded 50um raw grid:

- Official marker: 3010 / 4370 / 7970 um.
- Nearest grid index AP/DV/ML: 60 / 87 / 159.
- Injection density there: 1.0.
- Injection density at the mirrored ML index: 0.0.
- All nonzero valid injection signal is in the high-ML half.
- Exported injection texture is byte-identical to the existing pooling/export algorithm applied to the source grid; the marker's pooled sample is 255/255.
- Three.js scene mathematics maps the marker and the corresponding volume texture location to the same world coordinate. All Allen objects now inherit `[1,-1,-1]`, a proper 180-degree rotation about AP with determinant +1. Neither marker nor volume has an independent reflection.

Thus there is no evidence that this experiment or its marker needs to be moved to the other hemisphere. Do not flip connectivity volumes or markers to compensate for mislabeled hemispheres.

## Corrected: Global 3D Handedness

The official site's public `svg_thumbnail_widget` uses `rotate_coordinate` followed by `project_coordinate`. At vertical rotation +90 degrees, screen right is AP+ and screen up is ML+.

The former parent transform `[1,-1,1]` had determinant -1: it was a reflection, not a rotation. Although camera rotation could match a particular 2D projection, that alone did not establish anatomical handedness. The earlier camera-only interpretation was incomplete.

Allen's AP/DV/ML frame (posterior, inferior, right increasing) is right-handed. The corrected transform `[1,-1,-1]` preserves that handedness while putting dorsal up. Increasing ML now projects up with the initial camera. A dorsal camera reproduces the official AP-right/ML-up projection. The raw points, textures and meshes are untouched; 3D hemisphere picking/clipping, surface-label lookup and cut-face normals are updated together. Six HTML anatomical initials are attached to the anatomical axes outside the atlas bounds for manual inspection. Imported-image transforms are deliberately unchanged pending independent verification of their source convention.

Scope: raw data, exported texture bytes, scene formulas and public Allen projection code were checked. No browser/GPU framebuffer was captured, and the untouched opposite-side control has not been downloaded as a volume. This is not a claim of exhaustive rendering validation for every experiment or for imported-space transforms.

## Reproduce

From the project root, using the configured Python environment:

```text
python registration/src/verify_connectivity_orientation.py
```

From `web`:

```text
node --experimental-strip-types scripts/verify-connectivity-orientation.mjs
```

Cached official records and machine-readable results are in `registration/connectivity/180709230/comparison/` (ignored by Git). The Python diagnostic requires the existing 180709230 grids and queries/caches only official metadata.

## Sources

- Allen SDK reference-space axes: https://allensdk.readthedocs.io/en/latest/_static/examples/nb/reference_space.html
- Allen hemisphere IDs: https://allensdk.readthedocs.io/en/latest/allensdk.core.mouse_connectivity_cache.html
- Official records: https://api.brain-map.org/api/v2/data/ProjectionStructureUnionize/query.json (criteria section_data_set_id=180709230 or 475616836).
- Inspected public viewer source: https://connectivity.brain-map.org/assets/manifests/projection_search_manifest-34a417bd2dc7006f94e44ab8daa6ec73.js

## Manual Validation

Reload the application to clear old in-memory camera/selection state. Verify that R selects the injection side of 180709230 and L selects the injection side of 475616836. On the 3D model, A must be by the olfactory bulbs, P by the cerebellum, D above and V below; R/L must stay attached to their anatomical sides when orbiting. Check all three cut planes, scrolling, hover/click agreement, Shift multi-selection, Both hemispheres and Isolate/Back. Native view remains a regression check, not an anatomically certified frame.
