"""Monte Carlo uncertainty analysis for the speed decision.

The optimiser treats wind, mass, battery energy and failure rate as exact numbers. In practice
each of them is uncertain, so we sample them and look at:

- the spread of the optimal speed V* (re-optimised for every sample),
- energy, time and reliability at the recommended speed, as percentiles,
- the probability that the mission succeeds at each speed: the battery lasts AND no failure,
  P_success(V) = mean over samples of [E_i(V) <= battery_i] * R_i(V),
- a robust speed: the best weighted-sum speed among those with P_success >= the target
  (and the safest speed, the one with the highest P_success, when no speed meets it).

Default spreads (1 sigma) are ASSUMPTIONS: wind 2 m/s, take-off mass 5 %, usable battery 5 %
(pack-to-pack and ageing), failure rate x/÷ 2 (log-normal, since lambda0 is the least known input).
"""
from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np

from .model import UAV, Mission, energy_kj, failure_rate_per_h, time_s, usable_battery_kj
from .optimize import grid_search

BATCH = 1000   # samples evaluated at once


@dataclass(frozen=True)
class Spread:
    headwind_sd: float = 2.0      # m/s
    mass_sd: float = 0.05         # fraction of take-off mass
    battery_sd: float = 0.05      # fraction of usable battery energy
    lam0_factor: float = 2.0      # 1-sigma multiplicative spread of lambda0
    n: int = 2000
    seed: int = 0


def _pct(x, q=(5, 50, 95)):
    x = x[np.isfinite(x)]
    return dict(zip([f"p{v}" for v in q], np.percentile(x, q))) if x.size else {f"p{v}": None for v in q}


def monte_carlo(uav: UAV, mission: Mission, w: float = 0.5, spread: Spread = Spread(),
                success_target: float | None = None, step: float = 0.1) -> dict:
    rng = np.random.default_rng(spread.seed)
    n = spread.n
    wind = mission.headwind_ms + spread.headwind_sd * rng.standard_normal(n)
    mass = uav.mass_kg * np.clip(1 + spread.mass_sd * rng.standard_normal(n), 0.5, 1.5)
    batt = float(usable_battery_kj(uav, mission)) * np.clip(1 + spread.battery_sd * rng.standard_normal(n), 0.3, 1.5)
    lam0 = uav.lam0 * np.exp(np.log(spread.lam0_factor) * rng.standard_normal(n))

    V = np.minimum(np.round(np.arange(1.0, uav.v_max + 1e-9, step), 6), uav.v_max)   # (M,), never above Vmax
    target = mission.r_min if success_target is None else success_target

    def outcomes(i0, i1, v):
        """Energy (kJ), time (s) and reliability for samples i0..i1 at speed(s) v (broadcast)."""
        U = replace(uav, mass_kg=mass[i0:i1, None], lam0=lam0[i0:i1, None])
        M = replace(mission, headwind_ms=wind[i0:i1, None])
        T = time_s(v, M)
        return energy_kj(v, U, M), T, np.exp(-failure_rate_per_h(v, U) * T / 3600.0)

    # Samples are processed in batches so memory stays small even at 20,000 samples:
    # per speed we only keep running sums, per sample only its optimal speed.
    n_ok = np.zeros(V.size); sum_R = np.zeros(V.size)
    sum_E = np.zeros(V.size); n_fly = np.zeros(V.size); sum_T = np.zeros(V.size)
    v_star_s = np.full(n, np.nan)
    for i0 in range(0, n, BATCH):
        i1 = min(i0 + BATCH, n)
        E, T, R = outcomes(i0, i1, V[None, :])                     # (batch, M)
        flyable = np.isfinite(T)
        batt_ok = flyable & (E <= batt[i0:i1, None])
        n_ok += batt_ok.sum(0); sum_R += np.where(batt_ok, R, 0.0).sum(0)
        sum_E += np.where(batt_ok, E, 0.0).sum(0)
        n_fly += flyable.sum(0); sum_T += np.where(flyable, T, 0.0).sum(0)

        # V* for every sample: same weighted-sum rule as the planner, on that sample's numbers
        feas = batt_ok & (R >= mission.r_min)
        e_min = np.where(feas, E, np.inf).min(1, keepdims=True)
        t_min = np.where(feas, T, np.inf).min(1, keepdims=True)
        J = np.where(feas, w * E / np.where(np.isfinite(e_min), e_min, 1)
                     + (1 - w) * T / np.where(np.isfinite(t_min), t_min, 1), np.inf)
        v_star_s[i0:i1] = np.where(feas.any(1), V[np.argmin(J, 1)], np.nan)
    p_battery, p_success = n_ok / n, sum_R / n
    has = np.isfinite(v_star_s)

    # robust speed: weighted sum of the mean energy and time, over speeds that meet the target
    with np.errstate(invalid="ignore", divide="ignore"):           # a speed where no sample finishes
        e_mean, t_mean = sum_E / n_ok, sum_T / n_fly / 60.0
    ok = (p_success >= target) & np.isfinite(e_mean) & np.isfinite(t_mean)
    v_robust = None
    if ok.any():
        Jr = np.where(ok, w * e_mean / e_mean[ok].min() + (1 - w) * t_mean / t_mean[ok].min(), np.inf)
        v_robust = float(V[np.argmin(Jr)])

    # 0.5 m/s bins for the V* histogram; the last bin ends exactly at Vmax
    edges = np.arange(1.0, uav.v_max, 0.5)
    if uav.v_max - edges[-1] < 0.25 and edges.size > 1:
        edges = edges[:-1]
    edges = np.append(edges, uav.v_max)

    nominal = grid_search(uav, mission, w)
    v_safest = float(V[np.argmax(p_success)])   # highest success probability, if no speed meets the target
    out = dict(n=n, success_target=target, V=V, p_success=p_success, p_battery=p_battery,
               v_nominal=nominal.v_star, v_robust=v_robust, v_safest=v_safest, p_success_max=float(p_success.max()),
               v_star=dict(**_pct(v_star_s), share_feasible=float(has.mean()),
                           hist=np.histogram(v_star_s[has], bins=edges)[0] if has.any() else None, bins=edges))
    for key, v in (("at_nominal", nominal.v_star), ("at_robust", v_robust), ("at_safest", v_safest)):
        if v is None:
            continue
        j = int(np.argmin(np.abs(V - v)))
        E, T, R = (x[:, 0] for x in outcomes(0, n, np.array([V[j]])))
        fly = np.isfinite(T)
        out[key] = dict(V=float(V[j]), p_success=float(p_success[j]), p_battery=float(p_battery[j]),
                        E=_pct(np.where(fly, E, np.nan)), T=_pct(T / 60.0),
                        R=_pct(R), battery_margin=_pct(np.where(fly, batt - E, np.nan)))
    return out
