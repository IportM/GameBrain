"""Extract a T2 anatomy and transfer its mask to an already aligned scalar reference."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

import nibabel as nib
from nibabel.processing import resample_from_to
import numpy as np

from native_slices import display_grid
from prepare_modality_import import export_slices
from native_reference import working_reference
from task_progress import report_progress


def in_mm(image):
    factor = {"meter": 1000, "micron": .001, "mm": 1, "unknown": 1}[image.header.get_xyzt_units()[0]]
    affine = image.affine.copy()
    affine[:3] *= factor
    result = nib.Nifti1Image(np.asarray(image.dataobj), affine)
    result.header.set_xyzt_units("mm")
    return result


def transfer_mask(mask_image, anatomy, reference, output: Path, modalities: Path | None = None):
    if len(reference.shape) != 3 or len(mask_image.shape) != 3 or len(anatomy.shape) != 3:
        raise ValueError("The reference, anatomy and mask must be scalar 3D images.")
    target = in_mm(reference)
    mask = np.asarray(resample_from_to(in_mm(mask_image), target, order=0).dataobj) > .5
    if not mask.any():
        raise ValueError("The anatomical brain mask does not overlap the reference. Verify the input alignment.")
    brain = np.asarray(resample_from_to(in_mm(anatomy), target, order=1).dataobj, dtype=np.float32)
    brain[~mask] = 0
    output.mkdir(parents=True, exist_ok=True)
    # Keep the reference grid, including its declared spatial units. Source values are never corrected.
    for name, values in [("brain_mask.nii.gz", mask.astype(np.uint8)), ("brain_extracted.nii.gz", brain)]:
        image = nib.Nifti1Image(values, reference.affine, reference.header.copy())
        image.set_data_dtype(values.dtype)
        nib.save(image, output / name)
    np.asarray(display_grid(mask), dtype=np.uint8).tofile(output / "brain-mask.uint8")
    if modalities and modalities.exists():
        for directory in sorted(modalities.iterdir()):
            manifest_path = directory / "manifest.json"
            if not directory.is_dir() or not manifest_path.exists():
                continue
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            prepared = directory / "prepared.nii.gz"
            if not prepared.exists():
                raise ValueError(f"Missing prepared modality: {directory.name}")
            data = np.asarray(nib.load(prepared).dataobj, dtype=np.float32)
            if data.shape != reference.shape:
                raise ValueError("A prepared modality does not share the reference grid.")
            low, high = manifest["percentiles"]
            export_slices(data, mask, low, high, output / "modalities" / directory.name)
    return mask


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--reference", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--modalities", type=Path)
    parser.add_argument("--source-name", required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    source = nib.load(working_reference(args.input, args.output / "anatomical-ras.nii.gz"))
    if len(source.shape) != 3:
        raise ValueError("Choose a scalar 3D T2 anatomical image.")
    working = args.output / "anatomical-mm.nii.gz"
    nib.save(in_mm(nib.as_closest_canonical(source)), working)
    directory = Path(__file__).parent
    report_progress("Extracting the T2 brain")
    subprocess.run([sys.executable, str(directory / "extract_mouse_brain.py"), "--input", str(working),
        "--mask-output", str(args.output / "anatomical-mask.nii.gz"), "--brain-output", str(args.output / "anatomical-brain.nii.gz"),
        "--cache-dir", str(directory.parent / "resources/antsxnet")], check=True)
    report_progress("Transferring the mask to the reference grid")
    transfer_mask(nib.load(args.output / "anatomical-mask.nii.gz"), nib.load(args.output / "anatomical-brain.nii.gz"),
        nib.load(args.reference), args.output, args.modalities)
    subprocess.run([sys.executable, str(directory / "export_import_web.py"), "--input", str(args.reference),
        "--mask", str(args.output / "brain_mask.nii.gz"), "--output", str(args.output / "web")], check=True)
    report_progress("Preparing the anatomical image as attached data")
    # Keep the uncorrected acquisition available as a normal modality; only registration
    # uses the bias-corrected, extracted anatomy above.
    subprocess.run([sys.executable, str(directory / "prepare_modality_import.py"), "--input", str(working),
        "--reference", str(args.reference), "--mask", str(args.output / "brain_mask.nii.gz"),
        "--output", str(args.output / "anatomical-modality"), "--name", args.source_name,
        "--source-name", args.source_name], check=True)
    report_progress("Brain mask ready", 1, 1)


if __name__ == "__main__":
    main()
