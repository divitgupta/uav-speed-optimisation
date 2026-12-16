"""Route-level speed optimisation: a different airspeed on every leg of a mission.

A route is a list of legs. Each leg has its own length, headwind (negative = tailwind) and the
payload carried on it, so a delivery drone is heavy on the way out and light on the way back.
With one speed variable per leg the problem is

    minimise  {E(V1..Vn), T(V1..Vn)}       E = sum Ei,   T = sum Ti
    s.t.      R = exp(-sum lambda(Vi) Ti) >= R_min,   E <= usable battery,   Vi <= Vmax

A grid search needs 200^n evaluations here, so it is only practical for one or two legs. We use
SciPy SLSQP (gradient based, handles the coupled constraints) and NSGA-II with n variables,
and check them against each other and against the best single constant speed.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, replace

import numpy as np
from scipy.optimize import minimize

from .model import UAV, Mission, energy_kj, failure_rate_per_h, time_s, usable_battery_kj

V_MIN = 1.0


@dataclass(frozen=True)
class Leg:
    distance_km: float
    headwind_ms: float = 0.0
    payload_kg: float = 0.0


def _leg_bounds(uav: UAV, legs: list[Leg]) -> list[tuple[float, float]]:
    """A leg is only flyable above its headwind; keep a 0.5 m/s ground-speed margin."""
    return [(min(max(V_MIN, leg.headwind_ms + 0.5), uav.v_max), uav.v_max) for leg in legs]


def evaluate_route(V, uav: UAV, legs: list[Leg], mission: Mission) -> dict:
    """Per-leg and total energy, time and reliability. V has shape (..., n_legs)."""
    V = np.asarray(V, dtype=float)
    E = np.empty_like(V); T = np.empty_like(V); H = np.empty_like(V)
    for i, leg in enumerate(legs):
        u = uav.with_payload(leg.payload_kg)
        m = replace(mission, distance_km=leg.distance_km, headwind_ms=leg.headwind_ms)
        t = time_s(V[..., i], m)
        E[..., i] = energy_kj(V[..., i], u, m)
        T[..., i] = t / 60.0
        H[..., i] = failure_rate_per_h(V[..., i], uav) * t / 3600.0   # cumulative hazard
    E_tot, T_tot = E.sum(-1), T.sum(-1)
    R = np.exp(-H.sum(-1))
    cap = float(usable_battery_kj(uav, mission))
    feasible = np.isfinite(T_tot) & (R >= mission.r_min - 1e-9) & (E_tot <= cap + 1e-9) & np.all(V <= uav.v_max + 1e-9, -1)
    return dict(V=V, E_leg=E, T_leg=T, E_kJ=E_tot, T_min=T_tot, R=R, feasible=feasible, battery_kJ=cap)


def best_constant_speed(uav: UAV, legs: list[Leg], mission: Mission, e_ref: float, t_ref: float,
                        w: float = 0.5, step: float = 0.05) -> float | None:
    """The single speed for every leg that minimises the same weighted sum (grid search)."""
    lo = max(b[0] for b in _leg_bounds(uav, legs))
    V = np.arange(lo, uav.v_max + 1e-9, step)
    if V.size == 0:
        return None
    ev = evaluate_route(np.repeat(V[:, None], len(legs), 1), uav, legs, mission)
    if not ev["feasible"].any():
        return None
    J = np.where(ev["feasible"], w * ev["E_kJ"] / e_ref + (1 - w) * ev["T_min"] / t_ref, np.inf)
    return float(V[np.argmin(J)])


def _slsqp(fun, uav, legs, mission, starts):
    """Multi-start SLSQP with the reliability and battery constraints; best feasible result."""
    bounds = _leg_bounds(uav, legs)
    lam_cap = -np.log(mission.r_min)
    cap = float(usable_battery_kj(uav, mission))

    def hazard(v):
        return float(-np.log(evaluate_route(v, uav, legs, mission)["R"]))

    cons = [{"type": "ineq", "fun": lambda v: (lam_cap - hazard(v)) / lam_cap},
            {"type": "ineq", "fun": lambda v: (cap - float(evaluate_route(v, uav, legs, mission)["E_kJ"])) / cap}]
    best, nfev = None, 0
    for x0 in starts:
        x0 = np.clip(x0, [b[0] for b in bounds], [b[1] for b in bounds])
        r = minimize(fun, x0, method="SLSQP", bounds=bounds, constraints=cons, options={"ftol": 1e-10, "maxiter": 300})
        nfev += r.nfev
        if evaluate_route(r.x, uav, legs, mission)["feasible"] and (best is None or r.fun < best.fun):
            best = r
    return (None if best is None else best.x), nfev


@dataclass
class RouteResult:
    method: str
    v_legs: np.ndarray | None        # optimal speed on every leg
    v_energy_legs: np.ndarray | None  # min-energy speeds
    e_ref: float | None               # min feasible energy (normaliser)
    t_ref: float | None               # min feasible time (normaliser)
    runtime_ms: float
    evaluations: int
    front: np.ndarray | None = None   # NSGA-II Pareto set, shape (k, n_legs)


def optimise_route_slsqp(uav: UAV, legs: list[Leg], mission: Mission, w: float = 0.5) -> RouteResult:
    t0 = time.perf_counter()
    n = len(legs)
    vmax = np.full(n, uav.v_max)
    lo = np.array([b[0] for b in _leg_bounds(uav, legs)])
    starts = [vmax, 0.5 * (lo + vmax), np.maximum(lo, 0.7 * vmax)]

    E = lambda v: float(evaluate_route(v, uav, legs, mission)["E_kJ"])
    T = lambda v: float(evaluate_route(v, uav, legs, mission)["T_min"])
    vE, n1 = _slsqp(E, uav, legs, mission, starts)
    vT, n2 = _slsqp(T, uav, legs, mission, starts)
    if vE is None or vT is None:
        return RouteResult("SLSQP (SciPy)", None, None, None, None, (time.perf_counter() - t0) * 1e3, n1 + n2)
    e_ref, t_ref = E(vE), T(vT)
    J = lambda v: w * E(v) / e_ref + (1 - w) * T(v) / t_ref
    vS, n3 = _slsqp(J, uav, legs, mission, starts + [vE, vT])
    return RouteResult("SLSQP (SciPy)", vS, vE, e_ref, t_ref, (time.perf_counter() - t0) * 1e3, n1 + n2 + n3)


def optimise_route_nsga2(uav: UAV, legs: list[Leg], mission: Mission, w: float = 0.5,
                         pop: int = 60, gens: int = 120, seed: int = 1) -> RouteResult:
    from pymoo.algorithms.moo.nsga2 import NSGA2
    from pymoo.core.problem import Problem
    from pymoo.optimize import minimize as pymoo_minimize

    bounds = _leg_bounds(uav, legs)
    cap = float(usable_battery_kj(uav, mission))

    class RouteProblem(Problem):
        def __init__(self):
            super().__init__(n_var=len(legs), n_obj=2, n_ieq_constr=2,
                             xl=np.array([b[0] for b in bounds]), xu=np.array([b[1] for b in bounds]))

        def _evaluate(self, X, out, *args, **kwargs):
            ev = evaluate_route(X, uav, legs, mission)
            out["F"] = np.column_stack([ev["E_kJ"], ev["T_min"]])
            out["G"] = np.column_stack([mission.r_min - ev["R"], ev["E_kJ"] - cap])

    t0 = time.perf_counter()
    res = pymoo_minimize(RouteProblem(), NSGA2(pop_size=pop), ("n_gen", gens), seed=seed, verbose=False)
    rt = (time.perf_counter() - t0) * 1e3
    if res.X is None:
        return RouteResult("NSGA-II (pymoo)", None, None, None, None, rt, pop * gens)
    X, F = np.atleast_2d(res.X), np.atleast_2d(res.F)
    e_ref, t_ref = F[:, 0].min(), F[:, 1].min()
    J = w * F[:, 0] / e_ref + (1 - w) * F[:, 1] / t_ref
    order = np.argsort(F[:, 1])
    return RouteResult("NSGA-II (pymoo)", X[np.argmin(J)], X[np.argmin(F[:, 0])], float(e_ref), float(t_ref),
                       rt, pop * gens, X[order])


ROUTE_METHODS = {"slsqp": optimise_route_slsqp, "nsga2": optimise_route_nsga2}


def route_report(uav: UAV, legs: list[Leg], mission: Mission, w: float = 0.5, method: str = "slsqp") -> dict:
    """Optimise a route and compare it with the best constant speed and a fixed 10 m/s."""
    res = ROUTE_METHODS[method](uav, legs, mission, w)
    out = dict(method=res.method, runtime_ms=res.runtime_ms, evaluations=res.evaluations,
               battery_kJ=float(usable_battery_kj(uav, mission)), ok=res.v_legs is not None)
    if not out["ok"]:
        return out

    def summary(V):
        ev = evaluate_route(V, uav, legs, mission)
        return dict(V=np.asarray(V, float), E_leg=ev["E_leg"], T_leg=ev["T_leg"], E=float(ev["E_kJ"]),
                    T=float(ev["T_min"]), R=float(ev["R"]), feasible=bool(ev["feasible"]))

    out["normalisers"] = dict(E=res.e_ref, T=res.t_ref)
    out["optimal"] = summary(res.v_legs)
    out["min_energy"] = summary(res.v_energy_legs)
    vc = best_constant_speed(uav, legs, mission, res.e_ref, res.t_ref, w)
    if vc is not None:
        c = summary(np.full(len(legs), vc))
        c["energy_saved"] = 1 - out["optimal"]["E"] / c["E"]
        c["time_saved"] = 1 - out["optimal"]["T"] / c["T"]
        out["constant"] = c
    if all(10.0 > leg.headwind_ms for leg in legs) and uav.v_max >= 10:
        f = summary(np.full(len(legs), 10.0))
        f["energy_saved"] = 1 - out["optimal"]["E"] / f["E"]
        f["time_saved"] = 1 - out["optimal"]["T"] / f["T"]
        out["fixed10"] = f
    if res.front is not None:
        ev = evaluate_route(res.front, uav, legs, mission)
        out["front"] = dict(E=ev["E_kJ"], T=ev["T_min"])
    return out
