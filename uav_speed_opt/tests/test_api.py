"""API tests for the Flask web app (no browser needed)."""
import pytest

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
