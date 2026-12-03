"""Lossless voxel reindexing for the native viewer's RAS working reference."""
from pathlib import Path

import nibabel as nib
import numpy as np
from nibabel.orientations import inv_ornt_aff, io_orientation, ornt_transform


def save_reindexed(image, transform, output: Path) -> None:
    # Reorient stored values, not scaled floats that would be quantized again on save.
    proxy = image.dataobj
    if hasattr(proxy, "get_unscaled"):
        raw = type(image)(proxy.get_unscaled(), image.affine, image.header)
        result = raw.as_reoriented(transform)
        result.header.set_slope_inter(proxy.slope, proxy.inter)
    else:
        result = image.as_reoriented(transform)
    new_to_old = inv_ornt_aff(transform, image.shape)
    for get_form, set_form in ((image.get_qform, result.set_qform),
                               (image.get_sform, result.set_sform)):
        form, code = get_form(coded=True)
        set_form(form @ new_to_old if form is not None else None, int(code))
    nib.save(result, output)


def working_reference(source: Path, output: Path) -> Path:
    image = nib.load(source)
    if len(image.shape) != 3:
        raise ValueError(f"Expected a 3D reference image, received shape {image.shape}")
    qform, sform = image.get_qform(coded=True)[0], image.get_sform(coded=True)[0]
    if qform is None and sform is None:
        raise ValueError("Cannot determine native orientation: the NIfTI has no coded qform or sform.")
    for form in (qform, sform):
        if form is not None and (not np.isfinite(form).all() or np.linalg.matrix_rank(form[:3, :3]) != 3):
            raise ValueError("Invalid NIfTI spatial transform.")
    if qform is not None and sform is not None and nib.aff2axcodes(qform) != nib.aff2axcodes(sform):
        raise ValueError("The NIfTI qform and sform disagree on axis directions. Verify the reference header.")
    axes = nib.aff2axcodes(image.affine)
    if axes == ("R", "A", "S"):
        return source
    print(f"[INFO] Reordering reference axes {''.join(axes)} -> RAS without interpolation", flush=True)
    save_reindexed(image, io_orientation(image.affine), output)
    return output


def millimetre_reference(source: Path, output: Path) -> Path:
    image = nib.load(source)
    factor = {"meter": 1000, "micron": .001, "mm": 1, "unknown": 1}[image.header.get_xyzt_units()[0]]
    if factor == 1:
        return source
    proxy = image.dataobj
    raw = proxy.get_unscaled() if hasattr(proxy, "get_unscaled") else np.asarray(proxy)
    affine = image.affine.copy()
    affine[:3] *= factor
    result = type(image)(raw, affine, image.header.copy())
    result.header.set_xyzt_units("mm")
    for getter, setter in ((image.get_qform, result.set_qform), (image.get_sform, result.set_sform)):
        form, code = getter(coded=True)
        if form is not None:
            form = form.copy(); form[:3] *= factor
        setter(form, int(code))
    if hasattr(proxy, "get_unscaled"):
        result.header.set_slope_inter(proxy.slope, proxy.inter)
    temporary = output.with_name("reference-mm.nii.gz")
    nib.save(result, temporary)
    temporary.replace(output)
    return output


def matching_reindex(source, reference):
    """Return the axis change only if voxel centres already coincide in world space."""
    transform = ornt_transform(io_orientation(source.affine), io_orientation(reference.affine))
    shape = np.asarray(source.shape)[np.argsort(transform[:, 0])]
    affine = source.affine @ inv_ornt_aff(transform, source.shape)
    if tuple(shape) == reference.shape and np.allclose(affine, reference.affine, rtol=1e-5, atol=1e-4):
        return transform
    return None
