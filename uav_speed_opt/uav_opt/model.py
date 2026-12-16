"""UAV flight-speed model: power, energy, time and reliability as functions of airspeed V.

Power model: rotary-wing UAV model of Zeng, Xu & Zhang (2019), IEEE TWC 18(4).
Reliability model: illustrative exponential model R = exp(-lambda(V) * T), with a
speed-dependent failure rate lambda(V) = lambda0 * (1 + k (V/Vmax)^2) (Phase-1 assumption,
after Petritoli, Leccese & Ciani, 2018). lambda0 and k are ASSUMPTIONS, not company data.

Operating conditions (added after Phase 2):
- air density from altitude and air temperature (ISA pressure + ideal gas law). The Zeng
  coefficients are rescaled with density exactly as their definitions imply, so the default
  (sea level, 15 C) gives rho = 1.225 and reproduces the Phase-1 curve unchanged;
- usable battery energy falls in the cold and with battery ageing (state of health);
- "subsystem" reliability model: only the speed-sensitive subsystems carry the speed stress.
"""
from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np

# Reference coefficients, Zeng et al. (2019), Table I (aircraft weight W = 20 N).
ZENG = dict(P0=79.86, Pi=88.63, U_tip=120.0, v0=4.03, d0=0.6, rho=1.225, s=0.05, A=0.503)
M_REF = 20.0 / 9.81  # kg

# Subsystem shares of the system failure rate for a commercial drone, Petritoli, Leccese & Ciani
# (2018), Table 2 "incidence (%)". Power plant and airframe are the mechanical subsystems whose
# loads grow with airspeed, so in the "subsystem" model only they carry the speed-stress term.
SUBSYSTEMS = (
    ("Power plant (motors, ESCs, propellers)", 0.3288, True),
    ("Navigation (GPS, INS)", 0.3113, False),
    ("Electronics (power supply, data link)", 0.1657, False),
    ("Airframe", 0.0916, True),
    ("Ground control", 0.0662, False),
    ("Payload", 0.0364, False),
)
SPEED_SENSITIVE_SHARE = sum(sh for _, sh, sens in SUBSYSTEMS if sens)   # 0.4204
REL_MODELS = ("uniform", "subsystem")

# Usable share of the rated battery energy vs cell temperature (C). Typical Li-ion behaviour,
# full capacity from 15 C up; this is an ASSUMPTION to be replaced by the pack's datasheet curve.
BATTERY_TEMP_C = (-20.0, -10.0, 0.0, 10.0, 15.0, 40.0, 50.0)
BATTERY_TEMP_FACTOR = (0.55, 0.70, 0.85, 0.95, 1.00, 1.00, 0.95)


def air_density(altitude_m: float = 0.0, temp_c: float = 15.0) -> float:
    """Air density (kg/m^3): ISA pressure at the altitude, ideal gas at the actual temperature."""
    p = 101325.0 * (1 - 2.25577e-5 * altitude_m) ** 5.25588
    return p / (287.05 * (temp_c + 273.15))


def battery_temp_factor(temp_c):
    return np.interp(temp_c, BATTERY_TEMP_C, BATTERY_TEMP_FACTOR)


@dataclass(frozen=True)
class UAV:
    """A multirotor UAV. Coefficients are scaled from the Zeng reference by mass."""
    mass_kg: float = M_REF          # take-off mass incl. payload (kg)
    v_max: float = 20.0             # published max speed (m/s)
    battery_kJ: float = 250.0       # usable battery energy (kJ)
    lam0: float = 0.01              # base failure rate (per flight-hour) - ASSUMPTION
    k: float = 2.0                  # speed-stress factor - ASSUMPTION
    battery_health: float = 1.0     # state of health: usable share of the new-pack energy
    rel_model: str = "uniform"      # "uniform" (Phase 2) or "subsystem" (see SUBSYSTEMS)

    @property
    def scale(self) -> float:
        return self.mass_kg / M_REF

    def with_payload(self, payload_kg: float) -> "UAV":
        return replace(self, mass_kg=self.mass_kg + payload_kg)


@dataclass(frozen=True)
class Mission:
    distance_km: float = 5.0
    headwind_ms: float = 0.0        # positive = headwind along the route
    r_min: float = 0.995            # required mission reliability
    altitude_m: float = 0.0         # site altitude above sea level
    temp_c: float = 15.0            # air (and battery) temperature

    @property
    def rho(self) -> float:
        if self.altitude_m == 0 and self.temp_c == 15:
            return ZENG["rho"]          # ISA sea level, as in the Zeng reference
        return air_density(self.altitude_m, self.temp_c)


def power_w(V, uav: UAV, rho: float | None = None):
    """Propulsion power P(V) in W at air density rho (default: the Zeng sea-level value).

    P0 and Pi scale linearly with mass (rotor disc area grows with mass => constant disc
    loading, so v0 is unchanged); the parasite term scales with frontal area ~ m^(2/3).
    Density enters through the Zeng definitions. Multirotor rotors are fixed-pitch, so in thin
    air the rotor spins faster to make the same thrust (Omega ~ rho^-1/2). With P0 ~ rho Omega^3
    this gives P0 ~ rho^-1/2 and U_tip ~ rho^-1/2; also Pi ~ rho^-1/2, v0 ~ rho^-1/2 and
    parasite ~ rho. So hover power grows as 1/sqrt(rho): high or hot air costs more power.
    """
    V = np.asarray(V, dtype=float)
    z, s = ZENG, uav.scale
    r = 1.0 if rho is None else rho / z["rho"]
    v0, u_tip = z["v0"] / np.sqrt(r), z["U_tip"] / np.sqrt(r)
    blade = z["P0"] / np.sqrt(r) * s * (1 + 3 * V**2 / u_tip**2)
    induced = z["Pi"] / np.sqrt(r) * s * np.sqrt(np.sqrt(1 + V**4 / (4 * v0**4)) - V**2 / (2 * v0**2))
    parasite = 0.5 * z["d0"] * z["rho"] * r * z["s"] * z["A"] * s ** (2 / 3) * V**3
    return blade + induced + parasite


def hover_power_w(uav: UAV, rho: float | None = None) -> float:
    return float(power_w(0.0, uav, rho))


def usable_battery_kj(uav: UAV, mission: Mission):
    """Energy available for this flight: rated usable energy x state of health x cold derating."""
    return uav.battery_kJ * uav.battery_health * battery_temp_factor(mission.temp_c)


def ground_speed(V, mission: Mission):
    return np.asarray(V, dtype=float) - mission.headwind_ms


def time_s(V, mission: Mission):
    vg = ground_speed(V, mission)
    with np.errstate(divide="ignore"):
        return np.where(vg > 0, mission.distance_km * 1000.0 / np.where(vg > 0, vg, 1), np.inf)


def energy_kj(V, uav: UAV, mission: Mission):
    return power_w(V, uav, mission.rho) * time_s(V, mission) / 1000.0


def stress_share(uav: UAV) -> float:
    """Share of the base failure rate that grows with speed."""
    if uav.rel_model not in REL_MODELS:
        raise ValueError(f"unknown reliability model {uav.rel_model!r}")
    return SPEED_SENSITIVE_SHARE if uav.rel_model == "subsystem" else 1.0


def failure_rate_per_h(V, uav: UAV):
    V = np.asarray(V, dtype=float)
    return uav.lam0 * (1 + uav.k * stress_share(uav) * (V / uav.v_max) ** 2)


def subsystem_breakdown(V: float, uav: UAV, mission: Mission) -> list[dict]:
    """Failure rate and failure probability of each subsystem on this mission at speed V."""
    T_h = float(time_s(V, mission)) / 3600.0
    x2 = (V / uav.v_max) ** 2
    out = []
    for name, share, sens in SUBSYSTEMS:
        stressed = sens if uav.rel_model == "subsystem" else True
        lam = uav.lam0 * share * (1 + (uav.k * x2 if stressed else 0.0))
        out.append(dict(subsystem=name, share=share, speed_sensitive=stressed, lambda_per_h=lam,
                        p_fail=1 - np.exp(-lam * T_h)))
    return out


def reliability(V, uav: UAV, mission: Mission):
    return np.exp(-failure_rate_per_h(V, uav) * time_s(V, mission) / 3600.0)


def evaluate(V, uav: UAV, mission: Mission) -> dict:
    """All objectives and constraint values for speed(s) V."""
    V = np.asarray(V, dtype=float)
    E = energy_kj(V, uav, mission)
    T = time_s(V, mission) / 60.0
    R = reliability(V, uav, mission)
    feasible = (V <= uav.v_max + 1e-9) & (R >= mission.r_min) & (E <= usable_battery_kj(uav, mission)) & np.isfinite(T)
    return dict(V=V, P=power_w(V, uav, mission.rho), E_kJ=E, T_min=T, R=R, feasible=feasible)


def budget_from_endurance(uav_mass_kg: float, endurance_min: float, eta: float = 0.8) -> float:
    """Usable energy (kJ) implied by a published flight time: eta * P_hover * t."""
    return eta * hover_power_w(UAV(mass_kg=uav_mass_kg)) * endurance_min * 60 / 1000.0
