"""API tests for the Flask web app (no browser needed)."""
import csv
from pathlib import Path

import pytest

from uav_opt.benchmark import CARGO_CATEGORIES
from web.server import app

BASE = dict(mass=3.1, vmax=20.1, endurance=42, payload=0, distance=5, headwind=0, rmin=0.995, w=0.5)


@pytest.fixture()
def client():
    app.config.update(TESTING=True)
    return app.test_client()


def test_health_and_categories(client):
    assert client.get("/api/health").get_json()["status"] == "ok"
    cats = client.get("/api/categories").get_json()
    assert set(cats) == {"Delivery", "SAR", "Agricultural", "Surveillance", "Mapping", "Inspection"}


@pytest.mark.parametrize("algo", ["grid", "scipy", "nsga2"])
def test_optimize(client, algo):
    d = client.post("/api/optimize", json={**BASE, "algo": algo}).get_json()
    assert d["ok"] and 1 <= d["v_star"] <= 20.1
    assert d["air_density"] == pytest.approx(1.225)
    assert d["battery_kJ"] == pytest.approx(d["battery_rated_kJ"])


def test_optimize_conditions_change_the_answer(client):
    a = client.post("/api/optimize", json=BASE).get_json()
    b = client.post("/api/optimize", json={**BASE, "altitude": 4000, "temp": -10, "soh": 0.8}).get_json()
    assert b["E"] > a["E"] and b["battery_kJ"] < a["battery_kJ"] and b["energy_pct"] > a["energy_pct"]


@pytest.mark.parametrize("payload,msg", [
    ({"distance": "far"}, "'distance' must be a number"),
    ({"distance": -1}, "'distance' must be between"),
    ({"rmin": 1.5}, "'rmin' must be between"),
    ({"algo": "magic"}, "'algo' must be one of"),
    ({"rel_model": "magic"}, "'rel_model' must be one of"),
])
def test_bad_input_gives_400(client, payload, msg):
    r = client.post("/api/optimize", json={**BASE, **payload})
    assert r.status_code == 400 and msg in r.get_json()["error"]


def test_non_object_body_rejected(client):
    r = client.post("/api/optimize", json=[1, 2])
    assert r.status_code == 400


def test_unknown_api_path_is_json_404(client):
    r = client.get("/api/nothing")
    assert r.status_code == 404 and "error" in r.get_json()


def test_compare(client):
    rows = client.post("/api/compare", json=BASE).get_json()
    assert [r["method"] for r in rows] == ["Grid search", "Weighted sum (SciPy)", "NSGA-II (pymoo)"]


def test_route(client):
    d = client.post("/api/route", json={**BASE, "legs": [{"distance": 3, "headwind": 4, "payload": 1.5},
                                                          {"distance": 3, "headwind": -4}]}).get_json()
    assert d["ok"] and len(d["optimal"]["V"]) == 2
    assert d["optimal"]["E"] == pytest.approx(sum(d["optimal"]["E_leg"]), rel=1e-4)
    assert "constant" in d and "fixed10" in d


@pytest.mark.parametrize("legs", [None, [], [{"distance": 1}] * 9, [{"headwind": 2}], ["x"]])
def test_route_bad_legs(client, legs):
    assert client.post("/api/route", json={**BASE, "legs": legs}).status_code == 400


def test_uncertainty(client):
    d = client.post("/api/uncertainty", json={**BASE, "samples": 500}).get_json()
    assert d["n"] == 500 and len(d["V"]) == len(d["p_success"])
    assert 0 <= d["at_nominal"]["p_success"] <= 1


def test_reliability_breakdown(client):
    d = client.post("/api/reliability", json={**BASE, "rel_model": "subsystem"}).get_json()
    assert len(d["subsystems"]) == 6 and 0.99 < d["R"] < 1
    assert d["subsystems"][0]["speed_sensitive"] and not d["subsystems"][1]["speed_sensitive"]


# ---------- payload is not counted twice; 10 m/s comparison says when it fails ----------
PHASE2 = {r["category"]: r for r in csv.DictReader(open(Path(__file__).parents[1] / "results" / "category_results.csv"))}


def planner_defaults(cat):
    """What the web page sends for a category before the user touches anything."""
    d = cat["defaults"]
    return dict(mass=d["mass"], vmax=d["vmax"], endurance=d["endurance"], lam0=d["lam0"],
                payload=cat["load"]["typical_kg"], load_ref=cat["load"]["typical_kg"],
                payload_max=cat["load"]["max_kg"], distance=5, headwind=0, rmin=0.995, w=0.5, k=2)


def test_category_defaults_reproduce_phase2(client):
    cats = client.get("/api/categories").get_json()
    for key, cat in cats.items():
        ref = PHASE2[cat["title"]]
        d = client.post("/api/optimize", json=planner_defaults(cat)).get_json()
        assert d["total_mass"] == pytest.approx(float(ref["mass_kg"]), abs=0.01), key
        assert d["battery_rated_kJ"] == pytest.approx(float(ref["battery_kJ"]), abs=0.1), key
        assert d["v_star"] == pytest.approx(float(ref["V_star"]), abs=0.05), key
        assert d["E"] == pytest.approx(float(ref["E_star_kJ"]), abs=0.1), key


def test_loaded_categories_split_into_empty_drone_and_load(client):
    cats = client.get("/api/categories").get_json()
    fc = cats["Delivery"]
    assert fc["load"]["typical_kg"] == pytest.approx(16)       # median of 2 kg (M2) and 30 kg (FlyCart 30)
    assert fc["defaults"]["mass"] == pytest.approx(37.25)       # 53.25 kg take-off minus that load
    assert cats["SAR"]["load"]["typical_kg"] == 0               # SAR masses are the drones' own weight
    agri = cats["Agricultural"]
    assert agri["load"]["typical_kg"] == pytest.approx(30)       # median of 40, 10 and 30 kg spray tanks
    assert agri["defaults"]["mass"] == pytest.approx(37)        # 67 kg take-off minus that tank


def test_sensor_categories_keep_their_payload_on_the_drone(client):
    """Cameras and sensors never leave the drone, so only cargo categories are split. The drone
    slider then starts at the Phase-2 mass and examples with no payload fly the Phase-2 drone."""
    cats = client.get("/api/categories").get_json()
    for key, cat in cats.items():
        if key in CARGO_CATEGORIES:
            continue
        assert cat["load"]["typical_kg"] == 0, key
        assert cat["defaults"]["mass"] == pytest.approx(float(PHASE2[cat["title"]]["mass_kg"]), abs=0.01), key
    # Acecore publishes 11.95 kg with a 5 kg sensor payload: that stays part of the drone
    assert cats["Inspection"]["defaults"]["mass"] == pytest.approx(11.95)
    assert cats["Inspection"]["load"]["max_kg"] == pytest.approx(6)  # median of 6, 5 and 8.7 kg


def test_payload_above_published_maximum_is_rejected(client):
    r = client.post("/api/optimize", json={**BASE, "payload": 12, "payload_max": 10})
    assert r.status_code == 400 and "maximum" in r.get_json()["error"]


def test_route_leg_payload_above_published_maximum_is_rejected(client):
    legs = [{"distance": 2, "payload": 8}, {"distance": 2, "payload": 12}]
    r = client.post("/api/route", json={**BASE, "payload_max": 10, "legs": legs})
    assert r.status_code == 400 and r.get_json()["error"].startswith("leg 2: ")
    ok = client.post("/api/route", json={**BASE, "payload_max": 10, "legs": legs[:1]})
    assert ok.status_code == 200


def test_baseline_reports_when_10ms_fails(client):
    ok = client.post("/api/optimize", json=BASE).get_json()["baseline"]
    assert ok["completes"] and ok["fails_on"] is None
    # "Heavy cargo into wind": the optimal speed delivers, 10 m/s runs out of battery
    cargo = dict(mass=37.25, load_ref=16, vmax=21.1, endurance=18, lam0=0.0143, rmin=0.995, w=0.5,
                 payload=15, payload_max=30, distance=6, headwind=6)
    d = client.post("/api/optimize", json=cargo).get_json()
    assert d["ok"] and d["baseline"]["fails_on"] == "battery" and not d["baseline"]["completes"]
    # A 12 m/s headwind over 2 km: the optimal speed still makes progress, 10 m/s cannot
    wind = client.post("/api/optimize", json={**BASE, "headwind": 12, "distance": 2}).get_json()
    assert wind["ok"] and wind["baseline"]["fails_on"] == "headwind" and not wind["baseline"]["completes"]
    assert wind["baseline"]["E"] is None and wind["baseline"]["T"] is None
    assert wind["baseline"]["energy_saved"] is None and wind["baseline"]["time_saved"] is None
