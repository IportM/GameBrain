import argparse
import importlib.util
import subprocess
import sys
from pathlib import Path
from task_progress import report_progress
from native_reference import working_reference, millimetre_reference


def require_module(name: str) -> None:
    if importlib.util.find_spec(name) is None:
        raise RuntimeError(
            f"Dépendance Python manquante : {name}. "
            "Installez registration/requirements-extraction.txt dans .venv-registration."
        )


def run_stage(label: str, command: list[str]) -> None:
    report_progress(label)
    print(label, flush=True)
    try:
        subprocess.run(command, check=True)
    except subprocess.CalledProcessError as error:
        raise RuntimeError(f"{label} a échoué (code {error.returncode}).") from error


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Extrait le cerveau et prépare un NIfTI natif pour le visualiseur"
    )
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--skip-extraction", action="store_true")
    args = parser.parse_args()

    if not args.skip_extraction:
        require_module("ants")
        require_module("antspynet")
        require_module("tensorflow")

    source_dir = Path(__file__).resolve().parent
    registration_dir = source_dir.parent
    output = args.output.resolve()
    work = output.parent / "extraction"
    work.mkdir(parents=True, exist_ok=True)
    mask = work / "brain_mask.nii.gz"
    brain = work / "brain_extracted.nii.gz"
    source = args.input.resolve()
    reference = working_reference(source, work / "reference-ras.nii.gz")
    reference = millimetre_reference(reference, work / "reference-ras.nii.gz")

    if args.skip_extraction:
        run_stage("Preparing image without a brain mask", [sys.executable, str(source_dir / "export_import_web.py"),
            "--input", str(reference), "--output", str(output),
            *(["--reindexed-reference"] if reference != source else [])])
        return

    run_stage(
        "Extraction du cerveau",
        [
            sys.executable,
            str(source_dir / "extract_mouse_brain.py"),
            "--input",
            str(reference),
            "--mask-output",
            str(mask),
            "--brain-output",
            str(brain),
            "--cache-dir",
            str(registration_dir / "resources" / "antsxnet"),
        ],
    )
    run_stage(
        "Préparation des coupes et du modèle 3D",
        [
            sys.executable,
            str(source_dir / "export_import_web.py"),
            "--input",
            str(reference),
            "--mask",
            str(mask),
            "--output",
            str(output),
            *(["--reindexed-reference"] if reference != source else []),
        ],
    )


if __name__ == "__main__":
    main()
