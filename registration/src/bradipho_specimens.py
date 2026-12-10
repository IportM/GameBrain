"""Known source identities; coordinates and hemisphere are never mirrored."""
SPECIMENS = {"01": "R", "02": "L"}


def specimen_identity(specimen="01"):
    if specimen not in SPECIMENS:
        raise ValueError("Unknown BraDiPho specimen; choose 01 or 02")
    side = SPECIMENS[specimen]
    return f"spc-{specimen}_hem-{side}", f"bradipho-{specimen}", "right" if side == "R" else "left"
