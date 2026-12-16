# UAV flight-speed optimiser (EL Phase 2)

Picks the flight speed that minimises energy and delivery time while keeping mission reliability above a target.

```
uav_opt/model.py        power (Zeng et al. 2019), energy, time (with headwind), reliability,
                        air density, battery derating, subsystem reliability
uav_opt/optimize.py     grid search, weighted sum (SciPy), NSGA-II (pymoo)
uav_opt/route.py        a different speed on every leg of a route (SLSQP and NSGA-II)
uav_opt/uncertainty.py  Monte Carlo over wind, mass, battery and failure rate
uav_opt/benchmark.py    loads category medians from data/UAV_Industry_Benchmark_v2.xlsx
run_phase2.py         all experiments -> results/*.csv and results/fig*.png
web/                  Website: Flask API (web/server.py) + custom HTML/CSS/JS front end (web/static)
app.py                earlier Streamlit prototype (kept for reference)
tests/                verification against the Phase-1 curve, the extensions and the web API (67 tests)
```

## Run

```bash
pip install -r requirements.txt pytest
python -m pytest -q tests
python run_phase2.py
python3 -m web.server        # then open http://localhost:8080
```

The reliability parameters (lambda0 = 0.01 per flight-hour, k = 2) are illustrative assumptions: no surveyed company publishes failure-rate data.
For comparison, Petritoli, Leccese & Ciani (2018) report a field failure rate of about 1 per 10^3 flight hours for drones, so our lambda0 is on the cautious side.

## Backend extensions (after Phase 2)

All new inputs default to the Phase-2 setting, so the Phase-2 results are unchanged.

- **Operating conditions.** Site altitude and air temperature set the air density (ISA pressure, ideal gas law). Multirotors have fixed-pitch rotors, so in thin air the rotor spins faster to make the same thrust; hover power then grows as 1/sqrt(density), about +20 % at 3000 m. Cold weather and battery ageing (state of health) reduce the usable battery energy. The temperature curve is an assumption to be replaced by the pack's datasheet.
- **Subsystem reliability.** The failure rate is split over six subsystems using the shares in Petritoli et al. (2018), Table 2. In the `subsystem` model only the power plant and airframe (42 % of failures) carry the speed-stress term; `uniform` is the Phase-2 model.
- **Payload is counted once.** Where a company publishes both a mass and a max payload, the mass is its loaded take-off weight (e.g. FlyCart 30: 95 kg including 30 kg). In the cargo categories (Delivery, SAR, Agricultural) the median mass is therefore split into the drone without cargo plus the typical cargo it already carries (Delivery: 37.25 kg + 16 kg; Agricultural: 37 kg + 30 kg), and the payload slider starts at that cargo and stops at the largest published payload. In Surveillance, Mapping and Inspection the payload is the camera or sensor package, which stays on the drone, so it remains part of the drone's mass and the slider adds extra weight from 0. The battery is always sized at the weight the published flight time refers to. At the defaults every category gives exactly the Phase-2 result.
- **Per-leg speeds.** A route has legs with their own length, wind and payload (heavy out, light back). SLSQP and NSGA-II optimise one speed per leg and agree with each other and with a two-leg grid search. The result is compared with the best single constant speed and with 10 m/s.
- **Uncertainty.** Monte Carlo over wind (2 m/s), take-off mass (5 %), battery energy (5 %) and failure rate (x/÷ 2). It reports the spread of V*, percentiles of energy, time and reliability, the probability of mission success at every speed, and a robust speed that meets the success target.

### API

| Endpoint | Body (JSON) | Returns |
|---|---|---|
| `GET /api/health` | | status |
| `GET /api/categories` | | benchmark medians and companies per category |
| `POST /api/optimize` | mass (empty drone), vmax, endurance, payload, load_ref, payload_max, distance, headwind, rmin, w, lam0, k, altitude, temp, soh, rel_model, algo | V*, E, T, R, curves, Pareto front, comparison with 10 m/s (and whether 10 m/s would complete) |
| `POST /api/compare` | same as optimize | V* from all three optimisers |
| `POST /api/route` | drone and mission fields + `legs: [{distance, headwind, payload}]`, method (`slsqp`/`nsga2`) | speed, energy and time per leg; best constant speed; 10 m/s |
| `POST /api/uncertainty` | mission fields + headwind_sd, mass_sd, battery_sd, lam0_factor, samples, success_target | V* spread, success probability vs speed, robust speed |
| `POST /api/reliability` | mission fields, optional V | failure probability per subsystem |

Every value is checked; a missing, non-numeric or out-of-range value returns HTTP 400 with a message saying which field is wrong.

## Flight films

The web app serves its videos and still frames locally from `web/static/films/`. The opening drone views (`orbit` and `daylight`) and the interactive close-ups (`details`) are original 3D renders. The drone is illustrative. The figures over the aerial footage come from the current mission settings.

The two aerial clips and their still frames are adapted from footage available under the [Mixkit Stock Video Free License](https://mixkit.co/license/#videoFree).

- `ridge` — [Aerial tour above a cloudy natural landscape](https://mixkit.co/free-stock-video/aerial-tour-above-a-cloudy-natural-landscape-39708/)
- `tide` — [Rock formations in the sea in a view from above](https://mixkit.co/free-stock-video/rock-formations-in-the-sea-in-a-view-from-above-44397/)
