export type HelpStep = { title: string; text: string; targets: string[]; missing: string; advanceWhen?: string };
export type HelpGuide = { id: string; title: string; summary: string; steps: HelpStep[] };
const dataEntry = ["[data-tour='import-data']", "[data-tour='data-entry']"];
const entry: HelpStep = { title: "Open your data", text: "Click Import data above. If you see My data instead, open it and choose Import data at the bottom.", targets: dataEntry, missing: "Close the current dialog to return to the top bar.", advanceWhen: "[data-tour='import-kind']" };
const sources: HelpStep = { title: "Choose your workspace", text: "Use Allen, Imported image or Dissection to switch views. Your imported data stays available when you change views.", targets: [".source-selector"], missing: "This selector appears after importing an image or a dissection. Until then, you are in Allen space." };
const regions: HelpStep = { title: "Explore and select regions", text: "Hover to preview, click to select, and Shift-click to add regions. Use L / R or Both hemispheres for the side you need.", targets: [".region-picker"], missing: "Switch to Allen, or register Allen to your imported image. Open the left sidebar if it is collapsed." };
const slices: HelpStep = { title: "Inspect the slices", text: "Scroll over the image to change slice. Ctrl + wheel zooms toward the pointer; right or middle drag pans the image.", targets: [".native-slice-image", ".slice-image-wrap"], missing: "Close the current dialog and choose Allen or Imported image." };
const myData: HelpStep = { title: "Manage imported data", text: "Open My data to find your reference, attached images and registration. The Space selector in the top bar also switches native spaces without combining their coordinates.", targets: [".my-data-dialog", "[data-help-entry='my-data']"], missing: "Import a reference image first, choose Allen or Imported image, then open My data.", advanceWhen: ".my-data-dialog" };
export const HELP_GUIDES: HelpGuide[] = [
  { id: "viewer", title: "Discover the viewer", summary: "3D navigation, slices and region selection", steps: [
    { title: "Move around in 3D", text: "Left drag rotates the model. The wheel zooms; right or middle drag moves it. Try these gestures, then choose Next.", targets: [".native-scene canvas", ".viewer canvas"], missing: "Close open dialogs. A 3D surface requires an available model or brain mask." },
    { title: "Choose the display", text: "Whole brain shows the surface. Slice plane marks the current slice; Clipped brain reveals the cut. Use the retained-side control to change which part stays visible.", targets: [".sidebar-mode"], missing: "Open the left 3D sidebar in Allen or Imported image. Some modes require a brain surface." },
    regions,
    { title: "Isolate a selection", text: "After selecting regions, click Isolate to hide the context. The same button returns to the previous view. Click empty space to clear a selection.", targets: [".region-actions"], missing: "Select a region in the tree or a slice first. Isolate appears in its details at the bottom left." },
    { title: "Change the slice orientation", text: "Choose Coronal, Sagittal or Axial. The edge initials identify anatomical directions; L and R refer to the subject, not your screen.", targets: [".native-plane-tabs", ".slice-tabs"], missing: "Close dialogs and return to Allen or Imported image." },
    slices,
    { title: "Adjust slice layers", text: "The layer controls above the slice toggle visibility. Click the sliders icon beside a layer to open its settings. Only one panel opens at a time; closing it keeps your settings and the layer visible.", targets: [".slice-settings-dock"], missing: "Close dialogs and return to Allen or Imported image." },
    sources,
  ] },
  { id: "import", title: "Import your data", summary: "NIfTI reference, image type and attached data", steps: [
    entry,
    { title: "Choose the data category", text: "For a reference image, keep Reference image (NIfTI). Dissection mesh is a separate choice in this same menu.", targets: ["[data-tour='import-kind']"], missing: "Open Import data from the top bar or My data." },
    { title: "Choose your reference file", text: "Choose a .nii or .nii.gz file. This image defines a new native space; it does not replace the coordinates of another space.", targets: [".data-import-dialog .registration-file-picker > span"], missing: "In Import data, choose Reference image (NIfTI)." },
    { title: "Check the image type", text: "Use NIfTI image for a scalar map without extraction; T2-weighted anatomy for automatic brain masking; FA or RGB for diffusion data. Check the choice before importing.", targets: [".data-import-dialog .import-image-type"], missing: "Choose a NIfTI file first. The image-type menu then appears." },
    { title: "Start the import yourself", text: "Check the file and type, then click Import image when ready. The progress window tracks preparation. Wait for completion before continuing this walkthrough.", targets: [".data-import-dialog .registration-dialog-actions .is-primary", ".source-selector"], missing: "Return to the reference-image import dialog. You can skip this step without importing anything." },
    sources,
    myData,
    { title: "Attach data to this reference", text: "Click Add data for images or tractograms belonging to this space. They are assumed already anatomically aligned to the reference; adapting the grid does not align anatomy.", targets: ["[data-tour='add-data']"], missing: "Open My data after the reference import completes.", advanceWhen: ".modalities-dialog,[aria-labelledby='add-data-title']" },
    { title: "Choose the attached data", text: "For diffusion, select FA, RGB or Tractogram and choose its file. For scalar modalities, enter a name and choose the NIfTI. A compatible T2 anatomy can supply a missing brain mask. Start the import yourself when ready.", targets: [".modalities-dialog", "[aria-labelledby='add-data-title']"], missing: "Open My data, then Add data." },
    { title: "Check the result", text: "Display the reference or an attached image, inspect all three orientations and check units and alignment. Brain-only display needs a mask. Allen registration is optional and has its own walkthrough.", targets: [".native-slice-image", ".slice-image-wrap"], missing: "Close the data dialog and choose Imported image." },
  ] },
  { id: "registration", title: "Allen registration", summary: "Prepare, register and visually check the result", steps: [
    myData,
    { title: "Open registration", text: "Choose Set up registration or Review registration. Diffusion RGB needs an attached FA for this calculation; a generic scalar reference needs a compatible anatomical brain mask.", targets: ["[data-tour='registration-action']"], missing: "Import a reference first, then open My data.", advanceWhen: "[aria-labelledby='allen-registration-title']" },
    { title: "Review the settings", text: "Review the available registration options. Launch the calculation only when your reference and prerequisites are correct; the tutorial does not start it.", targets: ["[aria-labelledby='allen-registration-title']"], missing: "In My data, open Allen registration. If disabled, supply the missing FA or brain mask first." },
    { title: "Check the alignment", text: "After registration finishes, display Imported image and click Check registration (in Image settings for FA/RGB). Move the blend slider to compare Allen with your image in all three orientations.", targets: [".registration-qc-controls", "[data-tour='check-registration']", "[data-slice-settings='image']"], missing: "Wait for registration, close the dialog and choose Imported image. For FA/RGB, open Image settings above the slice." },
    { title: "Validate before using labels", text: "Check boundaries against anatomy at several slices, including the edges. A finished calculation is not anatomical validation. Review your registration with an experienced colleague if needed.", targets: [".native-slice-image", ".slice-image-wrap"], missing: "Return to the registered native image and its slices." },
    regions,
  ] },
  { id: "connectivity", title: "Connectivity", summary: "Find experiments and display their projection maps", steps: [
    { title: "Open connectivity", text: "Click Connectivity in the top bar. Start in Allen space; mapping an experiment to a native image requires an Allen registration first.", targets: ["[data-tour='connectivity-entry']"], missing: "Close the current dialog and choose Allen or Imported image, not Dissection." , advanceWhen: ".connectivity-dialog" },
    { title: "Explore injections in 3D", text: "Click Explore injections in 3D to display the experiment points on the Allen brain. This opens the catalogue without downloading an experiment map.", targets: ["[data-tour='explore-injections']"], missing: "Open Connectivity from the top bar, then find Explore injections in 3D at the bottom of the dialog.", advanceWhen: ".experiment-explorer-panel" },
    { title: "Choose an injection point", text: "Wait for the points to appear. Rotate the brain, hover a coloured point, then click it to select an experiment. You can also select a brain region to filter the points.", targets: [".viewer-stage canvas", ".experiment-explorer-panel"], missing: "In Connectivity, click Explore injections in 3D. Wait for the catalogue to finish loading.", advanceWhen: ".experiment-explorer-selection" },
    { title: "Load the selected map", text: "Check the experiment ID and injection region, then click Load map. Wait for preparation and display the map. Close the dialog, then open Connectivity settings above the slice.", targets: ["[data-tour='load-experiment-map']", ".connectivity-dialog .workflow-status", ".connectivity-dialog .registration-dialog-actions", "[data-slice-settings='connectivity']"], missing: "Click an injection point to select an experiment, or wait for preparation to finish.", advanceWhen: ".connectivity-session" },
    { title: "Adjust the map", text: "Open Connectivity settings using its sliders icon. The visibility checkbox toggles the map independently. Projections and Injection choose layers; Opacity and Min. density adjust visibility. Folding the panel keeps the map displayed.", targets: [".connectivity-session", "[data-slice-settings='connectivity']"], missing: "Display a downloaded experiment, close the dialog and find Connectivity above the slice." },
    slices,
    { title: "Switch downloaded experiments", text: "In Connectivity settings, use the list or arrows to switch prepared experiments, or return to injection points. To use an experiment ID, open Connectivity in the top bar and choose By identifier.", targets: [".connectivity-library", ".connectivity-explorer-return", "[data-slice-settings='connectivity']"], missing: "Display an experiment, then open Connectivity settings above the slice." },
  ] },
  { id: "tractography", title: "Tractography", summary: "Attach streamlines and inspect them in 3D and slices", steps: [
    { title: "Choose your diffusion space", text: "Choose Imported image, then use Space if needed to select your FA or RGB reference. Streamlines must already share its anatomical coordinates. Allen registration is not required for viewing tractograms.", targets: ["[data-tour='native-view']"], missing: "Import an FA or RGB reference first using Import data. Follow Import your data if needed.", advanceWhen: "[data-tour='native-view'][aria-pressed='true']" },
    myData,
    { title: "Attach a tractogram", text: "Click Add data for the current FA/RGB space. Choose Tractogram (.trk) in Data type; do not create a new reference space for the streamlines.", targets: ["[data-tour='attached-data-type']", "[data-tour='add-data']"], missing: "Open My data for an FA/RGB reference, then Add data.", advanceWhen: "[data-tour='attached-data-type']" },
    { title: "Choose the file and add it", text: "Select Tractogram (.trk), choose its file, then click Add tractogram yourself. Wait for completion and close the dialog. This walkthrough never selects a file or starts an import.", targets: ["[aria-labelledby='add-data-title']"], missing: "In My data, choose Add data for your diffusion reference." },
    { title: "Explore streamlines in 3D", text: "Above the 3D view, toggle individual tractograms. Local direction colours mean red: L/R, green: A/P, blue: S/I, not different anatomical bundles. Choose Bundle for one colour per tractogram.", targets: [".native-tractograms"], missing: "Finish adding a tractogram, close dialogs and display its FA/RGB space." },
    { title: "Inspect the cut", text: "Choose Clipped brain in the left sidebar. Full streamlines in the tractogram toolbar keeps entire trajectories visible; turn it off to clip them with the brain. These modes need a prepared brain surface.", targets: [".native-tract-full-toggle", ".sidebar-mode"], missing: "Display an FA/RGB space with a tractogram and an available brain surface." },
    { title: "Adjust tractograms on slices", text: "Use Tractograms above the slice to toggle intersections. Open its sliders icon for opacity, slice thickness, width and Fade with distance. Thickness includes nearby segments; it is not a connectivity-density map.", targets: [".slice-settings-panel[aria-label='Tractograms settings']:not([hidden])", "[data-slice-settings='tractograms']"], missing: "Return to the native slices after adding a tractogram." },
    slices,
  ] },
  { id: "dissection", title: "Dissection", summary: "Import epochs, navigate and fill openings", steps: [
    entry,
    { title: "Choose Dissection mesh", text: "Select Dissection mesh in Data type. You can import GLBs directly, or select each OBJ with its MTL and textures for conversion to GLB.", targets: ["[data-tour='import-kind']"], missing: "Open Import data from the top bar or My data." },
    { title: "Select the epoch files", text: "Choose files can accept several epochs together. Include the matching MTL and texture files for every OBJ; filenames must be distinct within the selection.", targets: ["[data-tour='dissection-files'] > span"], missing: "In Import data, change Data type to Dissection mesh." },
    { title: "Verify the epoch numbers", text: "Check or edit each epoch number. Gaps and suffixes such as 08b are allowed; existing numbers cannot be overwritten. Prepare visual closure adds separate cosmetic caps.", targets: [".dissection-epoch-list"], missing: "Choose your mesh files first. The editable epoch list appears below the picker." },
    { title: "Prepare the epochs", text: "Click Import epochs (or Import mesh for one). Preparation runs one epoch at a time. You can continue in background; after completion, choose Open dissection.", targets: [".data-import-dialog .registration-dialog-actions"], missing: "Return to the dissection import dialog. No import is launched by this walkthrough.", advanceWhen: ".dissection-stage-controls" },
    { title: "Browse the dissection", text: "Choose Specimen to switch between your dissection and prepared references such as BraDiPho. Move the slider or arrows between epochs. A preview may appear briefly before full quality. Each specimen keeps its own coordinates.", targets: [".dissection-stage-controls"], missing: "Open a prepared dissection after import, or a reference prepared on this installation." },
    { title: "Fill openings and choose a colour", text: "Fill all epochs prepares cosmetic caps for the selected specimen, including BraDiPho. Toggle Visual closure to compare and use Closure color for the caps. Original meshes stay unchanged: the caps are separate display surfaces, not reconstructed tissue.", targets: [".dissection-summary"], missing: "Open Dissection and expand its left sidebar." },
  ] },
  { id: "values", title: "Extract values", summary: "Measure registered regions and export CSV", steps: [
    { title: "Open a native image", text: "Click Imported image in the top bar to leave Dissection or Allen. Values are measured from NIfTI voxels, not from dissection meshes.", targets: ["[data-tour='native-view']"], missing: "Close any open dialog and look for Imported image. If it is absent, follow Import your data first: a dissection mesh alone has no scalar voxel values.", advanceWhen: "[data-tour='native-view'][aria-pressed='true']" },
    { title: "Open My data", text: "Click My data to choose the native space and the scalar image you want to measure.", targets: ["[data-help-entry='my-data']"], missing: "Choose Imported image first. My data is not available from the Dissection view.", advanceWhen: ".my-data-dialog" },
    { title: "Choose a scalar map", text: "Select your native space. Allen registration must be Ready. Under Attached data, click Show beside the scalar map to measure, such as a T1 map or T2 map. If needed, use Add data to attach an already aligned map.", targets: [".my-data-dialog"], missing: "Open My data. You need registered Allen labels and an attached scalar map before extracting values.", advanceWhen: "[data-tour='scalar-volume']" },
    regions,
    { title: "Inspect regional measurements", text: "Choose the modality, then select a region. Review the measurement panel and the zero-voxel policy. Changing contrast or palette changes the display, not the measured scalar values.", targets: [".region-measurements-panel", ".measurement-zero-policy"], missing: "Display a scalar modality in a registered native space, then select a region." },
    { title: "Open value export", text: "Click Export values. You can select one, several or all available regions; an existing selection is proposed automatically.", targets: ["[data-tour='export-values']"], missing: "Display a scalar modality in Imported image with Allen labels available." , advanceWhen: ".region-export-dialog" },
    { title: "Review and export", text: "Check the regions and zero-voxel policy, then create the CSV yourself. Keep the modality, region IDs, voxel counts and units with the exported results.", targets: [".region-export-dialog"], missing: "Open Export values from the native-image view." },
  ] },
];

export type HelpProgress = { guide: string; index: number };
export function validHelpProgress(value: unknown): HelpProgress | null {
  if (!value || typeof value !== "object") return null;
  const progress = value as HelpProgress;
  const guide = HELP_GUIDES.find((entry) => entry.id === progress.guide);
  return guide && Number.isInteger(progress.index) && progress.index >= 0 && progress.index < guide.steps.length ? { guide: guide.id, index: progress.index } : null;
}

export function helpPanelPosition(target: { left: number; top: number; right: number; bottom: number } | null, width: number, height: number, viewport: { width: number; height: number }) {
  const gap = 12;
  const clamp = (value: number, max: number) => Math.max(gap, Math.min(value, Math.max(gap, max)));
  let left = viewport.width - width - gap, top = viewport.height - height - gap;
  if (target) {
    if (target.right + gap + width <= viewport.width - gap) { left = target.right + gap; top = target.top; }
    else if (target.left - gap - width >= gap) { left = target.left - gap - width; top = target.top; }
    else if (target.bottom + gap + height <= viewport.height - gap) { left = target.left; top = target.bottom + gap; }
    else if (target.top - gap - height >= gap) { left = target.left; top = target.top - gap - height; }
  }
  return { left: clamp(left, viewport.width - width - gap), top: clamp(top, viewport.height - height - gap) };
}
