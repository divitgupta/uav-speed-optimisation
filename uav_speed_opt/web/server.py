"""UAV Flight-Speed Optimiser web app: Flask API over the uav_opt optimisers + a custom HTML/JS front end.

Run from the uav_speed_opt folder:   python -m web.server      then open http://localhost:8080
"""
from __future__ import annotations

import math
import os
import sys
from pathlib import Path

import numpy as np
from flask import Flask, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from uav_opt.benchmark import CARGO_CATEGORIES, CATEGORIES, category_uav, load_rows  # noqa: E402
from uav_opt.model import (REL_MODELS, UAV, Mission, budget_from_endurance, energy_kj, evaluate,  # noqa: E402
                           subsystem_breakdown, usable_battery_kj)
from uav_opt.optimize import grid_search, nsga2, weighted_sum_scipy  # noqa: E402
from uav_opt.route import ROUTE_METHODS, Leg, route_report  # noqa: E402
from uav_opt.uncertainty import Spread, monte_carlo  # noqa: E402

STATIC = Path(__file__).parent / "static"
app = Flask(__name__, static_folder=str(STATIC), static_url_path="/static")
ROWS = load_rows()
ALGOS = {"grid": grid_search, "scipy": weighted_sum_scipy, "nsga2": nsga2}
ALGO_NAMES = {"grid": "Grid search", "scipy": "Weighted sum (SciPy)", "nsga2": "NSGA-II (pymoo)"}
SHOW_COLS = ["Company", "HQ", "Flagship model", "Airframe", "MTOW / TOW (kg)", "Max payload (kg)", "Max flight time (min)",
             "Max speed (m/s)", "Wind resistance (m/s)", "IP rating", "Robustness score (/100)", "Source link"]


def clean(x):
    """JSON-safe: numpy -> python, NaN/inf -> None."""
    if isinstance(x, dict):
        return {k: clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    if isinstance(x, np.ndarray):
        return clean(x.tolist())
    if isinstance(x, (np.floating, float)):
        return None if not math.isfinite(float(x)) else round(float(x), 5)
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, np.bool_):
        return bool(x)
    return x


@app.after_request
def no_cache(resp):
    """Always serve the latest page, script and styles (no stale copies in the browser)."""
    if not request.path.startswith("/static/vendor/"):
        resp.headers["Cache-Control"] = "no-store, max-age=0"
    return resp


class BadInput(ValueError):
    """A request value that is missing, not a number or out of range (answered with HTTP 400)."""


# name: (default, min, max). Ranges are wide enough for every drone in the benchmark.
PARAMS = {
    "mass": (2.04, 0.1, 200), "vmax": (20, 1, 60), "endurance": (30, 1, 2000), "payload": (0, 0, 100),
    "distance": (5, 0.05, 200), "headwind": (0, -30, 30), "rmin": (0.995, 0.5, 0.99999),
    "lam0": (0.01, 0, 1), "k": (2, 0, 20), "w": (0.5, 0, 1),
    "altitude": (0, 0, 6000), "temp": (15, -30, 50), "soh": (1, 0.3, 1),
    "load_ref": (0, 0, 100),
}


def num(params: dict, key: str, default=None, lo=None, hi=None, *, required=False) -> float:
    """Read a number from the request; planner fields take their default and range from PARAMS."""
    if default is None and lo is None and not required and key in PARAMS:
        default, lo, hi = PARAMS[key]
    raw = params.get(key, default)
    if raw is None:
        raise BadInput(f"'{key}' is required")
    try:
        x = float(raw)
    except (TypeError, ValueError):
        raise BadInput(f"'{key}' must be a number (got {raw!r})") from None
    if not math.isfinite(x) or (lo is not None and x < lo) or (hi is not None and x > hi):
        raise BadInput(f"'{key}' must be between {lo} and {hi} (got {raw!r})")
    return x


def choice(params: dict, key: str, options, default: str) -> str:
    val = params.get(key, default)
    if val not in options:
        raise BadInput(f"'{key}' must be one of {', '.join(options)} (got {val!r})")
    return val


def body() -> dict:
    p = request.get_json(silent=True)
    if p is None:
        p = {}
    if not isinstance(p, dict):
        raise BadInput("the request body must be a JSON object")
    return p


def check_payload(params: dict, payload: float, where: str = "") -> None:
    """Reject a payload above the drone's published maximum 'payload_max' (no limit if absent)."""
    if params.get("payload_max") is None:
        return
    cap = num(params, "payload_max", None, 0, 100, required=True)
    if payload > cap + 1e-9:
        raise BadInput(f"{where}'payload' exceeds this drone's published maximum of {cap:g} kg")


def build(params: dict) -> tuple[UAV, Mission]:
    """'mass' is the drone without cargo. The battery is sized from the published flight time at the
    mass that flight time refers to: that drone plus its typical cargo 'load_ref' (0 if none)."""
    f = lambda k: num(params, k)
    mass = f("mass")
    check_payload(params, f("payload"))
    uav = UAV(mass_kg=mass, v_max=f("vmax"), battery_kJ=budget_from_endurance(mass + f("load_ref"), f("endurance")),
              lam0=f("lam0"), k=f("k"), battery_health=f("soh"),
              rel_model=choice(params, "rel_model", REL_MODELS, "uniform")).with_payload(f("payload"))
    mission = Mission(distance_km=f("distance"), headwind_ms=f("headwind"), r_min=f("rmin"),
                      altitude_m=f("altitude"), temp_c=f("temp"))
    return uav, mission


@app.errorhandler(BadInput)
def bad_input(e):
    return jsonify(error=str(e)), 400


@app.errorhandler(HTTPException)
def http_error(e):
    if request.path.startswith("/api/"):
        return jsonify(error=e.description), e.code
    return e


@app.errorhandler(Exception)
def server_error(e):
    app.logger.exception("unhandled error")
    return jsonify(error="internal error while solving this mission"), 500


@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.get("/api/categories")
def categories():
    out = {}
    for key, title in CATEGORIES.items():
        uav, meta = category_uav(ROWS[key], cargo=key in CARGO_CATEGORIES)
        comps = [{c: r.get(c) for c in SHOW_COLS} for r in ROWS[key]]
        for c, r in zip(comps, ROWS[key]):
            c["Source link"] = r.get("Source link")
        # The drone sliders start at the drone without cargo; the payload slider starts at the cargo
        # the benchmark mass already includes, so the defaults give the same mission as Phase 2.
        out[key] = dict(title=title, defaults=dict(mass=round(meta["empty_mass_kg"], 2), vmax=round(uav.v_max, 1),
                                                   endurance=meta["endurance_min"], lam0=round(uav.lam0, 4)),
                        load=dict(typical_kg=round(meta["typical_load_kg"], 2), max_kg=meta["max_payload_kg"]),
                        meta=meta, companies=comps)
    return jsonify(clean(out))


@app.get("/api/health")
def health():
    return jsonify(status="ok", categories=len(ROWS))


@app.post("/api/optimize")
def optimize():
    p = body()
    uav, mission = build(p)
    w = num(p, "w")
    algo = choice(p, "algo", ALGOS, "grid")
    res = ALGOS[algo](uav, mission, w)
    V = np.arange(0.5, uav.v_max + 1e-9, 0.05)
    ev = evaluate(V, uav, mission)
    out = dict(algo=ALGO_NAMES[algo], runtime_ms=res.runtime_ms, evaluations=res.evaluations,
               battery_kJ=usable_battery_kj(uav, mission), battery_rated_kJ=uav.battery_kJ, total_mass=uav.mass_kg,
               air_density=mission.rho,
               curves=dict(V=V, E=ev["E_kJ"], T=ev["T_min"], R=ev["R"], feasible=ev["feasible"].astype(int)))
    if res.v_star is None:
        out.update(ok=False)
        return jsonify(clean(out))
    pt = evaluate(np.array([res.v_star]), uav, mission)
    pf = ev["feasible"] & (V >= res.v_energy - 1e-9)
    out.update(ok=True, v_star=res.v_star, v_energy=res.v_energy, v_time=res.v_time,
               E=pt["E_kJ"][0], T=pt["T_min"][0], R=pt["R"][0], energy_pct=100 * pt["E_kJ"][0] / out["battery_kJ"],
               feasible_min=V[ev["feasible"]].min(), feasible_max=V[ev["feasible"]].max(),
               pareto=dict(T=ev["T_min"][pf], E=ev["E_kJ"][pf]))
    if res.front is not None and algo == "nsga2":
        en = evaluate(res.front, uav, mission)
        out["nsga_points"] = dict(T=en["T_min"], E=en["E_kJ"])
    base = 10.0 if 10.0 <= uav.v_max else None
    if base:
        e10 = float(energy_kj(base, uav, mission))
        t10 = mission.distance_km * 1000 / (base - mission.headwind_ms) / 60 if base > mission.headwind_ms else None
        b = evaluate(np.array([base]), uav, mission)
        if not np.isfinite(b["T_min"][0]):
            reason = "headwind"
        elif b["E_kJ"][0] > out["battery_kJ"]:
            reason = "battery"
        elif b["R"][0] < mission.r_min:
            reason = "reliability"
        else:
            reason = None
        out["baseline"] = dict(V=base, E=e10, T=t10, energy_saved=1 - pt["E_kJ"][0] / e10 if math.isfinite(e10) else None,
                               time_saved=1 - pt["T_min"][0] / t10 if base > mission.headwind_ms else None,
                               completes=reason is None, fails_on=reason)
    return jsonify(clean(out))


@app.post("/api/compare")
def compare():
    p = body()
    uav, mission = build(p)
    w = num(p, "w")
    rows = []
    for key, fn in ALGOS.items():
        r = fn(uav, mission, w)
        rows.append(dict(method=ALGO_NAMES[key], v_star=r.v_star, v_energy=r.v_energy, v_time=r.v_time,
                         evaluations=r.evaluations, runtime_ms=r.runtime_ms))
    return jsonify(clean(rows))


@app.post("/api/route")
def route():
    """Different speed on every leg. Body: mission/drone fields + legs=[{distance, headwind, payload}]."""
    p = body()
    uav, mission = build({**p, "payload": 0})   # payload is given per leg
    legs_in = p.get("legs")
    if not isinstance(legs_in, list) or not 1 <= len(legs_in) <= 8:
        raise BadInput("'legs' must be a list of 1 to 8 legs")
    legs = []
    for i, leg in enumerate(legs_in, 1):
        if not isinstance(leg, dict):
            raise BadInput(f"leg {i} must be an object")
        payload = num(leg, "payload", 0, 0, 100)
        check_payload(p, payload, f"leg {i}: ")
        legs.append(Leg(distance_km=num(leg, "distance", None, 0.05, 100, required=True),
                        headwind_ms=num(leg, "headwind", 0, -30, 30), payload_kg=payload))
    method = choice(p, "method", ROUTE_METHODS, "slsqp")
    return jsonify(clean(route_report(uav, legs, mission, num(p, "w"), method)))


@app.post("/api/uncertainty")
def uncertainty():
    """Monte Carlo over wind, mass, battery and failure rate around the planner's mission."""
    p = body()
    uav, mission = build(p)
    spread = Spread(headwind_sd=num(p, "headwind_sd", 2.0, 0, 15), mass_sd=num(p, "mass_sd", 0.05, 0, 0.5),
                    battery_sd=num(p, "battery_sd", 0.05, 0, 0.5), lam0_factor=num(p, "lam0_factor", 2.0, 1, 10),
                    n=int(num(p, "samples", 2000, 100, 20000)), seed=int(num(p, "seed", 0, 0, 1e9)))
    target = num(p, "success_target", mission.r_min, 0.5, 0.99999)
    return jsonify(clean(monte_carlo(uav, mission, num(p, "w"), spread, target)))


@app.post("/api/reliability")
def reliability_breakdown():
    """Failure probability of each subsystem at speed V (default: the optimal speed)."""
    p = body()
    uav, mission = build(p)
    if "V" in p:
        V = num(p, "V", None, 0.5, uav.v_max, required=True)
    else:
        res = grid_search(uav, mission, num(p, "w"))
        V = res.v_star if res.v_star is not None else uav.v_max
    if V <= mission.headwind_ms:
        raise BadInput("the drone cannot make progress at this speed against the headwind")
    parts = subsystem_breakdown(V, uav, mission)
    return jsonify(clean(dict(V=V, rel_model=uav.rel_model, subsystems=parts,
                              R=float(np.prod([1 - x["p_fail"] for x in parts])),
                              source="Petritoli, Leccese & Ciani (2018), Sensors 18(9):3171, Table 2")))


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8080))
    print(f"\n  UAV Flight-Speed Optimiser running at  http://localhost:{port}\n")
    app.run(host="127.0.0.1", port=port, debug=False)
