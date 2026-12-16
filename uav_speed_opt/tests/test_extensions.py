"""Tests for the post-Phase-2 extensions: operating conditions, subsystem reliability,
per-leg route speeds and the Monte Carlo analysis."""
import numpy as np
import pytest

from uav_opt.model import (SPEED_SENSITIVE_SHARE, SUBSYSTEMS, UAV, Mission, air_density, energy_kj, hover_power_w,
                           reliability, subsystem_breakdown, usable_battery_kj)
from uav_opt.optimize import grid_search, weighted_sum_scipy
from uav_opt.route import Leg, evaluate_route, optimise_route_nsga2, optimise_route_slsqp, route_report
from uav_opt.uncertainty import Spread, monte_carlo


# operating conditions ------------------------------------------------------------------------
def test_isa_sea_level_density():
    assert air_density(0, 15) == pytest.approx(1.225, abs=1e-3)
    assert Mission().rho == 1.225


def test_thin_air_raises_hover_power_as_inverse_sqrt_density():
    u, m = UAV(), Mission(altitude_m=3000)
    ratio = hover_power_w(u, m.rho) / hover_power_w(u)
    assert ratio == pytest.approx((1.225 / m.rho) ** 0.5, rel=1e-6)
    assert energy_kj(15, u, m) > energy_kj(15, u, Mission())


def test_hot_air_costs_energy():
    assert energy_kj(15, UAV(), Mission(temp_c=45)) > energy_kj(15, UAV(), Mission())


def test_battery_derating_cold_and_ageing():
    u = UAV(battery_kJ=200)
    assert usable_battery_kj(u, Mission()) == pytest.approx(200)
    assert usable_battery_kj(u, Mission(temp_c=0)) == pytest.approx(170)
    assert usable_battery_kj(UAV(battery_kJ=200, battery_health=0.8), Mission()) == pytest.approx(160)


def test_cold_battery_can_make_a_mission_infeasible():
    u, m = UAV(v_max=20, battery_kJ=70), Mission(distance_km=5)
    assert grid_search(u, m).v_star is not None
    assert grid_search(u, Mission(distance_km=5, temp_c=-20)).v_star is None


def test_defaults_leave_phase2_results_unchanged():
    u, m = UAV(v_max=25, battery_kJ=300), Mission()
    assert grid_search(u, m).v_star == pytest.approx(grid_search(UAV(v_max=25, battery_kJ=300, rel_model="uniform"), m).v_star)
    assert weighted_sum_scipy(u, m).v_star is not None


# subsystem reliability -------------------------------------------------------------------------
def test_subsystem_shares_sum_to_one():
    assert sum(s for _, s, _ in SUBSYSTEMS) == pytest.approx(1.0, abs=1e-3)
    assert SPEED_SENSITIVE_SHARE == pytest.approx(0.4204, abs=1e-4)


@pytest.mark.parametrize("model", ["uniform", "subsystem"])
def test_breakdown_matches_mission_reliability(model):
    u, m = UAV(rel_model=model), Mission(distance_km=8)
    parts = subsystem_breakdown(15.0, u, m)
    assert np.prod([1 - p["p_fail"] for p in parts]) == pytest.approx(float(reliability(15.0, u, m)), rel=1e-9)


def test_subsystem_model_is_less_speed_sensitive():
    m = Mission(distance_km=5)
    r_uni, r_sub = reliability(20, UAV(), m), reliability(20, UAV(rel_model="subsystem"), m)
    assert r_sub > r_uni                                   # less of the rate grows with speed
    assert reliability(0.01 + 5, UAV(rel_model="subsystem"), m) == pytest.approx(
        reliability(0.01 + 5, UAV(), m), rel=1e-3)          # same at low speed


def test_unknown_reliability_model_rejected():
    with pytest.raises(ValueError):
        reliability(10, UAV(rel_model="magic"), Mission())


# per-leg route optimisation ----------------------------------------------------------------------
def test_one_leg_route_equals_single_speed_problem():
    u, m = UAV(v_max=25, battery_kJ=300), Mission(distance_km=5)
    r = optimise_route_slsqp(u, [Leg(5)], m, 0.5)
    assert r.v_legs[0] == pytest.approx(grid_search(u, m, 0.5).v_star, abs=0.1)


def test_route_totals_add_up():
    u, m = UAV(v_max=25), Mission()
    legs = [Leg(2, 3, 1.0), Leg(3, -3, 0.0)]
    ev = evaluate_route(np.array([15.0, 12.0]), u, legs, m)
    e0 = energy_kj(15.0, u.with_payload(1.0), Mission(distance_km=2, headwind_ms=3))
    assert ev["E_leg"][0] == pytest.approx(float(e0))
    assert ev["E_kJ"] == pytest.approx(ev["E_leg"].sum())


def test_slsqp_matches_two_leg_grid_and_nsga2():
    u, m = UAV(v_max=25, battery_kJ=400), Mission()
    legs, w = [Leg(4, 5, 0), Leg(4, -5, 0)], 0.8
    s = optimise_route_slsqp(u, legs, m, w)
    V = np.arange(5.5, 25.0001, 0.05)
    G = np.stack(np.meshgrid(V, V, indexing="ij"), -1)
    ev = evaluate_route(G, u, legs, m)
    J = np.where(ev["feasible"], w * ev["E_kJ"] / s.e_ref + (1 - w) * ev["T_min"] / s.t_ref, np.inf)
    best = G.reshape(-1, 2)[np.argmin(J)]
    assert s.v_legs == pytest.approx(best, abs=0.15)
    n = optimise_route_nsga2(u, legs, m, w)
    assert n.v_legs == pytest.approx(s.v_legs, abs=0.6)
    assert s.v_legs[0] > s.v_legs[1]                      # faster into the wind, slower with it


def test_per_leg_speeds_never_worse_than_constant_speed():
    u, m = UAV(v_max=25, battery_kJ=400), Mission()
    for w in (0.2, 0.5, 0.8, 1.0):
        out = route_report(u, [Leg(4, 5, 0), Leg(4, -5, 0)], m, w)
        n = out["normalisers"]
        J = lambda r: w * r["E"] / n["E"] + (1 - w) * r["T"] / n["T"]
        assert J(out["optimal"]) <= J(out["constant"]) + 1e-6


def test_infeasible_route_reported():
    out = route_report(UAV(v_max=20, battery_kJ=20), [Leg(10), Leg(10)], Mission())
    assert out["ok"] is False


# Monte Carlo --------------------------------------------------------------------------------------
def test_monte_carlo_without_spread_matches_nominal():
    u, m = UAV(v_max=25, battery_kJ=300), Mission()
    r = monte_carlo(u, m, 0.5, Spread(headwind_sd=0, mass_sd=0, battery_sd=0, lam0_factor=1, n=200))
    assert r["v_star"]["p50"] == pytest.approx(r["v_nominal"], abs=0.11)
    assert r["at_nominal"]["p_success"] == pytest.approx(float(reliability(r["at_nominal"]["V"], u, m)), rel=1e-9)


def test_monte_carlo_is_reproducible_and_bounded():
    u, m = UAV(v_max=25, battery_kJ=300), Mission(distance_km=8, headwind_ms=2)
    sp = Spread(n=500, seed=3)
    a, b = monte_carlo(u, m, 0.5, sp), monte_carlo(u, m, 0.5, sp)
    assert np.array_equal(a["p_success"], b["p_success"])
    assert np.all((a["p_success"] >= 0) & (a["p_success"] <= 1))
    assert np.all(a["p_success"] <= a["p_battery"] + 1e-12)


def test_robust_speed_meets_target():
    u, m = UAV(v_max=25, battery_kJ=300), Mission(distance_km=5)
    r = monte_carlo(u, m, 0.5, Spread(n=1000), success_target=0.99)
    assert r["v_robust"] is not None and r["at_robust"]["p_success"] >= 0.99


def test_speed_histogram_counts_every_feasible_sample_and_ends_at_vmax():
    u, m = UAV(v_max=20.1, battery_kJ=500), Mission(distance_km=5)
    r = monte_carlo(u, m, 0.5, Spread(n=800, seed=2))
    hist, bins = r["v_star"]["hist"], r["v_star"]["bins"]
    assert bins[-1] == pytest.approx(20.1) and np.all(np.diff(bins) > 0.2)
    assert hist.sum() == round(r["v_star"]["share_feasible"] * 800)


def test_batched_monte_carlo_matches_single_batch(monkeypatch):
    import uav_opt.uncertainty as unc
    u, m = UAV(v_max=22, battery_kJ=300), Mission(distance_km=7, headwind_ms=2)
    sp = Spread(n=2500, seed=5)
    a = unc.monte_carlo(u, m, 0.6, sp)
    monkeypatch.setattr(unc, "BATCH", 10_000)
    b = unc.monte_carlo(u, m, 0.6, sp)
    assert np.allclose(a["p_success"], b["p_success"]) and a["v_robust"] == b["v_robust"]
    assert np.array_equal(a["v_star"]["hist"], b["v_star"]["hist"])
