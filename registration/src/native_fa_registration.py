"""Experimental cross-contrast registration; subject data stay in native space."""
from pathlib import Path

import numpy as np


def register_fa(ants, atlas, subject, prefix: Path, quick: bool):
    values = subject.numpy()
    if not np.isfinite(values).all() or np.count_nonzero(values) < 100:
        raise ValueError("FA registration requires a finite, non-empty scalar image.")
    # Explicit metrics: the anatomical SyN preset can override syn_metric with CC.
    rigid = ants.registration(
        fixed=atlas, moving=subject, type_of_transform="Rigid", aff_metric="mattes",
        outprefix=str(prefix) + "rigid_", random_seed=1, singleprecision=True,
    )
    affine = ants.registration(
        fixed=atlas, moving=subject, type_of_transform="Affine",
        initial_transform=rigid["fwdtransforms"],
        aff_metric="mattes", aff_sampling=32,
        aff_iterations=(1000, 500, 250, 100),
        aff_shrink_factors=(8, 4, 2, 1), aff_smoothing_sigmas=(3, 2, 1, 0),
        outprefix=str(prefix) + "affine_", random_seed=1, singleprecision=True,
    )
    affine_atlas = ants.apply_transforms(
        fixed=subject, moving=atlas, transformlist=affine["invtransforms"],
        interpolator="linear", whichtoinvert=[True],
    )
    result = ants.registration(
        fixed=atlas, moving=subject, type_of_transform="SyNOnly",
        initial_transform=affine["fwdtransforms"],
        syn_metric="mattes", syn_sampling=32, grad_step=0.1,
        reg_iterations=(60, 30, 10) if quick else (100, 70, 40, 10),
        outprefix=str(prefix) + "syn_", random_seed=1, singleprecision=True,
        write_composite_transform=True,
    )
    # Composite files include the initialization affine, not only the SyN field.
    result["fwdtransforms"] = [result["fwdtransforms"]]
    result["invtransforms"] = [result["invtransforms"]]
    return result, affine_atlas


def prepare_fa_reference(source: Path, destination: Path) -> None:
    import nibabel as nib

    image = nib.load(source)
    if len(image.shape) != 3:
        raise ValueError("FA registration requires a scalar 3D reference.")
    if not image.header.get_qform(coded=True)[1] and not image.header.get_sform(coded=True)[1]:
        raise ValueError("Native registration requires a coded NIfTI qform or sform.")
    factor = {"meter": 1000, "micron": .001, "mm": 1, "unknown": 1}[image.header.get_xyzt_units()[0]]
    affine = image.affine.copy()
    affine[:3] *= factor
    if not np.isfinite(affine).all() or abs(np.linalg.det(affine[:3, :3])) < 1e-12:
        raise ValueError("Invalid native spatial transform.")
    # Change physical units only; no regridding or intensity resampling.
    reference = nib.Nifti1Image(np.asarray(image.dataobj, dtype=np.float32), affine)
    reference.header.set_xyzt_units("mm")
    nib.save(reference, destination)


def export_native_inspection(output: Path, reference: Path) -> None:
    import nibabel as nib

    target = nib.as_closest_canonical(nib.load(reference))
    destination = output / "native-web"
    destination.mkdir(exist_ok=True)
    for source, name, dtype in (
        ("allen_labels_in_input_space.nii.gz", "native-labels.bin", "<u4"),
        ("allen_template_in_input_space.nii.gz", "native-template.bin", "<f4"),
        ("allen_affine_in_input_space.nii.gz", "native-affine.bin", "<f4"),
    ):
        image = nib.as_closest_canonical(nib.load(output / source))
        if image.shape != target.shape or not np.allclose(image.affine, target.affine, atol=1e-4):
            raise ValueError("Registered atlas does not match the native reference grid.")
        values = np.asarray(image.dataobj, dtype=dtype)
        if dtype == "<f4":
            foreground = values[np.isfinite(values) & (values > 0)]
            if not foreground.size:
                raise ValueError("The registered atlas is empty. Check initialization.")
            low, high = np.percentile(foreground, [1, 99])
            values = np.asarray(np.clip((np.nan_to_num(values) - low) / max(high - low, 1e-6), 0, 1), dtype=dtype)
        values.tofile(destination / name)
