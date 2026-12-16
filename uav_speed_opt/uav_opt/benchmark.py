"""Load per-category inputs from the UAV Industry Benchmark workbook."""
from __future__ import annotations

from pathlib import Path
from statistics import median

import openpyxl

from .model import UAV, budget_from_endurance, M_REF

DEFAULT_XLSX = Path(__file__).resolve().parents[1] / "data" / "UAV_Industry_Benchmark_v2.xlsx"
CATEGORIES = {
    "Delivery": "Delivery / Logistics", "SAR": "Disaster Relief & SAR", "Agricultural": "Agricultural",
    "Surveillance": "Surveillance & Security", "Mapping": "Mapping & Surveying", "Inspection": "Industrial Inspection",
}
# Categories whose payload is cargo that is delivered, dropped or sprayed during the mission.
# In the others the payload is the camera or sensor package, which stays on the drone for the
# whole flight, so it is part of the drone's own mass.
CARGO_CATEGORIES = {"Delivery", "SAR", "Agricultural"}
HEADER_ROW, FIRST, LAST = 5, 6, 15


def load_rows(xlsx: Path = DEFAULT_XLSX) -> dict[str, list[dict]]:
    wb = openpyxl.load_workbook(xlsx, data_only=True)
    out = {}
    for sheet in CATEGORIES:
        ws = wb[sheet]
        hdr = [c.value for c in ws[HEADER_ROW]]
        rows = []
        for cells in ws.iter_rows(min_row=FIRST, max_row=LAST):
            if not cells[0].value:
                continue
            row = {h: c.value for h, c in zip(hdr, cells)}
            # the sheet shows the word "link"; the real URL is stored as the cell's hyperlink target
            for h, c in zip(hdr, cells):
                if c.hyperlink is not None and c.hyperlink.target:
                    row[h] = c.hyperlink.target
            rows.append(row)
        out[sheet] = rows
    return out


def _med(rows, key, default):
    vals = [r[key] for r in rows if isinstance(r.get(key), (int, float))]
    return median(vals) if vals else default


def category_uav(rows: list[dict], lam0: float = 0.01, k: float = 2.0, eta: float = 0.8,
                 cargo: bool = False) -> tuple[UAV, dict]:
    """Representative free-flight multirotor for a category (medians over multirotor rows).

    cargo: the category carries cargo (see CARGO_CATEGORIES), so the load included in the
    published mass is reported separately as typical_load_kg."""
    mr = [r for r in rows if r.get("Airframe") == "Multirotor"]
    m = _med(mr, "MTOW / TOW (kg)", M_REF)
    vmax = _med(mr, "Max speed (m/s)", 20.0)
    endu = _med(mr, "Max flight time (min)", 30.0)
    rob = _med(rows, "Robustness score (/100)", 50.0)
    uav = UAV(mass_kg=m, v_max=vmax, battery_kJ=budget_from_endurance(m, endu, eta),
              lam0=lam0 * (1.5 - rob / 100), k=k)
    load, max_payload = typical_load(mr, cargo)
    load = min(load, 0.8 * m)   # never leave less than 20% of the mass as the empty drone
    return uav, dict(n_companies=len(rows), n_multirotor=len(mr), mass_kg=m, v_max=vmax, endurance_min=endu, robustness=rob,
                     typical_load_kg=load, empty_mass_kg=m - load, max_payload_kg=max_payload)


def typical_load(multirotors: list[dict], cargo: bool = True) -> tuple[float, float | None]:
    """Split the representative take-off mass into empty drone + the cargo it already includes.

    When a company publishes both a mass and a max payload, the mass is its maximum (loaded)
    take-off weight, e.g. DJI FlyCart 30: 95 kg MTOW including its 30 kg payload. Rows that
    publish a mass but no payload give the drone's own weight. The representative mass is the
    median of these masses, so in a cargo category it already carries a typical load: the median
    payload of the loaded rows. Adding the payload slider on top of it would count that load twice.
    In the other categories that payload is the drone's camera or sensors, which never leave it,
    so nothing is split off.

    Returns (typical load included in the median mass, largest payload the slider may set).
    The limit is the largest published payload of the loaded rows of a cargo category; otherwise
    the median published payload of the category's multirotors; with none, None (no limit known).
    """
    num = lambda v: isinstance(v, (int, float))
    loaded = [r["Max payload (kg)"] for r in multirotors
              if num(r.get("MTOW / TOW (kg)")) and num(r.get("Max payload (kg)"))]
    if cargo and loaded:
        return median(loaded), max(loaded)
    published = [r["Max payload (kg)"] for r in multirotors if num(r.get("Max payload (kg)"))]
    return 0.0, (median(published) if published else None)
