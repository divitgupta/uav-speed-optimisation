const ORDER = ["Delivery", "SAR", "Agricultural", "Surveillance", "Mapping", "Inspection"];
const SHORT = { Delivery: "Delivery", SAR: "Disaster & SAR", Agricultural: "Agriculture", Surveillance: "Surveillance", Mapping: "Mapping", Inspection: "Inspection" };
const ICONS = {
  Delivery: '<path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>',
  SAR: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6"/>',
  Agricultural: '<path d="M12 21V11"/><path d="M12 11C12 6 8 4 4 4c0 5 3 7 8 7z"/><path d="M12 13c0-4 3-6 8-6 0 4-3 6-8 6z"/>',
  Surveillance: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  Mapping: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  Inspection: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
};
function fill(input) { const lo = +input.min || 0, hi = +input.max || 100; input.style.setProperty("--p", `${hi > lo ? (100 * (+input.value - lo)) / (hi - lo) : 0}%`); }
window.fillRange = fill;
const missionDefaults = { payload: 0, distance: 5, headwind: 0, rmin: 0.995, w: 0.5, k: 2, altitude: 0, temp: 15, soh: 1 };
const state = { cat: "SAR", algo: "grid", example: null, p: { ...missionDefaults, rel_model: "uniform" } };
let CATS, timer, ctrl, comparison;
const $ = (id) => document.getElementById(id);
const fmt = (x, dp = 1) => (x == null || Number.isNaN(x) ? "–" : Number(x).toFixed(dp));
const percent = (value, digits = 0) => `${fmt(value * 100, digits)}%`;
const windLabel = v => v ? `${fmt(Math.abs(v))} m/s ${v < 0 ? "tailwind" : "headwind"}` : "Calm air";

/* Keep the actual text and live region at the new value. Only the decorative
   reading interpolates, starting from the last visible digit on rapid edits. */
const setReading = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const active = new Map();
  const enabled = () => !reduced.matches && document.documentElement.dataset.motion !== "off";
  let frame;

  function tick(now) {
    for (const [node, item] of active) {
      const progress = Math.min(1, Math.max(0, (now - item.start) / 360));
      if (progress === 1) {
        item.value.classList.remove("visually-hidden");
        item.visual.remove();
        active.delete(node);
      } else {
        const n = item.to + (item.from - item.to) * (1 - progress) ** 3;
        item.visual.dataset.reading = fmt(n, item.digits) + item.unit;
      }
    }
    frame = active.size ? requestAnimationFrame(tick) : null;
  }
  function finishIfNeeded() {
    if (enabled() || !active.size) return;
    cancelAnimationFrame(frame);
    tick(Infinity);
  }
  reduced.addEventListener("change", finishIfNeeded);
  window.addEventListener("motionchange", finishIfNeeded);

  return (id, text, animate = true) => {
    const node = $(id);
    if (node.textContent === text && animate) return;
    const previous = active.get(node)?.visual.dataset.reading ?? node.textContent;
    active.delete(node);
    const from = parseFloat(previous);
    const match = text.match(/^(\d+(?:\.(\d+))?)(.*)$/);
    if (!animate || !enabled() || !Number.isFinite(from) || !match || from === +match[1]) {
      node.textContent = text;
      return;
    }
    const value = document.createElement("span"), visual = document.createElement("span");
    value.className = "visually-hidden";
    value.textContent = text;
    visual.className = "reading-tween";
    visual.setAttribute("aria-hidden", "true");
    visual.dataset.reading = previous;
    node.replaceChildren(value, visual);
    active.set(node, { value, visual, from, to: +match[1], digits: match[2]?.length || 0,
      unit: match[3], start: performance.now() });
    if (!frame) frame = requestAnimationFrame(tick);
  };
})();

function publishMission(data) {
  window.dispatchEvent(new CustomEvent("missionchange", {
    detail: { data, distance: state.p.distance, category: SHORT[state.cat] }
  }));
}

function setModelStatus(status, text) {
  $("modelState").className = `live ${status}`;
  $("modelState").textContent = text;
}
async function request(url, params, signal) {
  const response = await fetch(url, params ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params), signal
  } : {});
  if (!response.ok) {
    const info = await response.json().catch(() => null);
    throw new Error(info?.error || `Couldn’t reach the model (HTTP ${response.status}).`);
  }
  return response.json();
}

/* ---------- sliders ---------- */
const sliders = {};
document.querySelectorAll(".slider").forEach((el) => {
  const { key, min, max, step, label, unit } = el.dataset;
  const dp = +(el.dataset.dp ?? (step.split(".")[1] || "").length);
  el.innerHTML = `<div class="top"><label for="input-${key}">${label}</label><output for="input-${key}"></output></div>
    <input id="input-${key}" type="range" min="${min}" max="${max}" step="${step}">`;
  const input = el.querySelector("input"), out = el.querySelector("output");
  const show = () => {
    const value = +input.value;
    if (key === "rmin") out.textContent = percent(value, 2);
    else if (key === "soh") out.textContent = percent(value);
    else if (key === "headwind") out.textContent = windLabel(value);
    else if (key === "w") out.textContent = `${percent(value)} energy · ${percent(1 - value)} time`;
    else out.textContent = `${fmt(value, dp)} ${unit}`.trim();
    input.setAttribute("aria-valuetext", out.textContent);
    fill(input);
  };
  input.addEventListener("input", () => { state.p[key] = +input.value; show(); clearExample(); schedule(); });
  sliders[key] = { set(v) { input.value = v; state.p[key] = +input.value; show(); }, input };
});
function setSlider(key, v) { sliders[key].set(v); }
$("relModel").onchange = () => {
  state.p.rel_model = $("relModel").value;
  clearExample();
  schedule(0);
};
function setPressed(buttons, active) {
  buttons.forEach((b) => b.setAttribute("aria-pressed", b === active));
}

/* ---------- categories ---------- */
async function init() {
  $("requestError").hidden = true;
  setModelStatus("", "Connecting");
  $("reset").disabled = true;
  try {
    const [health, categories] = await Promise.all([request("/api/health"), request("/api/categories")]);
    if (health.status !== "ok") throw new Error("The flight model is unavailable.");
    CATS = categories;
    ORDER.forEach((k) => {
      const button = document.createElement("button");
      button.className = "chip";
      button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg><span>${SHORT[k]}</span>`;
      button.dataset.cat = k;
      button.title = CATS[k].title;
      button.onclick = () => selectCat(k);
      $("cats").appendChild(button);
      $("bmCategory").add(new Option(CATS[k].title, k));
    });
    $("reset").disabled = false;
    resetMission();
  } catch (error) {
    showError(error);
  }
}
function loadDrone(k) {
  const { defaults, load } = CATS[k];
  sliders.mass.input.max = Math.max(120, Math.ceil(defaults.mass * 1.5));
  Object.entries(defaults).forEach(([name, value]) => setSlider(name, value));
  // In cargo categories the benchmark mass already includes a typical cargo: the mass slider is
  // the drone without it and the payload slider starts at that cargo. Elsewhere the payload is
  // extra weight on top of the drone and its sensors, starting at 0. The slider stops at the
  // published payload limit.
  state.p.load_ref = load.typical_kg;
  state.p.payload_max = load.max_kg;
  sliders.payload.input.max = load.max_kg ?? 20;
  setSlider("payload", load.typical_kg);
}
function selectCat(k) {
  // An example's mission (distance, wind, target) belongs to its own category, so it is not
  // carried over to another category. Values the user set by hand are kept, except the
  // payload, which restarts at the new drone's typical cargo (see loadDrone).
  if (state.example) resetInputs();
  state.cat = k;
  setPressed(document.querySelectorAll(".chip"), document.querySelector(`[data-cat="${k}"]`));
  loadDrone(k);
  renderBenchmark(k);
  renderExamples(k);
  schedule(0);
}
function resetInputs() {
  Object.entries(missionDefaults).forEach(([k, v]) => setSlider(k, v));
  state.p.rel_model = $("relModel").value = "uniform";
}
function resetMission() {
  resetInputs();
  selectCat(state.cat);
}
$("reset").onclick = resetMission;

/* ---------- example missions (3 per category; drone values stay at the benchmark defaults) ---------- */
const EXAMPLES = {
  Delivery: [
    { name: "Medicine to a rural clinic", dest: "Rural clinic", note: "2 kg of medicines over 7 km with a light headwind. Arriving quickly matters more than saving battery.", p: { payload: 2, distance: 7, headwind: 2, rmin: 0.995, w: 0.3 } },
    { name: "Last-mile parcel drop", dest: "Customer", note: "A 5 kg parcel over 3 km in calm air, with slightly more weight on saving energy.", p: { payload: 5, distance: 3, headwind: 0, rmin: 0.995, w: 0.6 } },
    { name: "Heavy cargo into wind", dest: "Cargo yard", note: "15 kg of cargo over 6 km against a 6 m/s headwind.", p: { payload: 15, distance: 6, headwind: 6, rmin: 0.995, w: 0.5 } },
  ],
  SAR: [
    { name: "Missing hiker search", dest: "Last known location", note: "Fly 6 km to the hiker's last known location as fast as possible, into a 3 m/s wind.", p: { payload: 0, distance: 6, headwind: 3, rmin: 0.995, w: 0.2 } },
    { name: "Flood life-jacket drop", dest: "Flood zone", note: "Carry a 1.5 kg life jacket 4 km in strong wind, with a stricter reliability target (0.997).", p: { payload: 1.5, distance: 4, headwind: 5, rmin: 0.997, w: 0.3 } },
    { name: "Wide-area sweep", dest: "Search grid", note: "A 9 km sweep where battery matters most, so the drone flies at its minimum-energy speed.", p: { payload: 0, distance: 9, headwind: 0, rmin: 0.995, w: 1 } },
  ],
  Agricultural: [
    { name: "Crop spraying run", dest: "Spray field", note: "A full 20 kg spray tank over a 2 km run in calm air.", p: { payload: 20, distance: 2, headwind: 0, rmin: 0.995, w: 0.7 } },
    { name: "Field scouting flight", dest: "Crop field", note: "An empty tank and a 4 km flight to check crop health.", p: { payload: 0, distance: 4, headwind: 2, rmin: 0.995, w: 0.8 } },
    { name: "Spraying in gusty wind", dest: "Spray field", note: "15 kg of spray over 1.5 km into a 5 m/s wind.", p: { payload: 15, distance: 1.5, headwind: 5, rmin: 0.995, w: 0.6 } },
  ],
  Surveillance: [
    { name: "Night perimeter patrol", dest: "Patrol complete", note: "A routine 4 km patrol of a site boundary, saving battery for a long shift.", p: { payload: 0, distance: 4, headwind: 1, rmin: 0.995, w: 0.8 } },
    { name: "Intruder alarm response", dest: "Alarm point", note: "Reach an alarm 2 km away as fast as possible, with a stricter reliability target (0.998).", p: { payload: 0, distance: 2, headwind: 0, rmin: 0.998, w: 0.1 } },
    { name: "Coastline watch in wind", dest: "Coast checkpoint", note: "A 5 km coastal patrol against a 6 m/s sea breeze.", p: { payload: 0, distance: 5, headwind: 6, rmin: 0.995, w: 0.5 } },
  ],
  Mapping: [
    { name: "Battery-saver site survey", dest: "Construction site", note: "Fly 6 km to a construction site using as little battery as possible.", p: { payload: 0, distance: 6, headwind: 0, rmin: 0.995, w: 1 } },
    { name: "Road corridor mapping", dest: "Road corridor", note: "A 10 km road corridor. The reliability target is relaxed to 0.99 so the longer flight is allowed.", p: { payload: 0, distance: 10, headwind: 0, rmin: 0.99, w: 0.6 } },
    { name: "Quarry survey in wind", dest: "Quarry", note: "A 4 km quarry survey in a 6 m/s headwind.", p: { payload: 0, distance: 4, headwind: 6, rmin: 0.995, w: 0.5 } },
  ],
  Inspection: [
    { name: "Power-line inspection", dest: "Power line", note: "Follow 10 km of power line in a light headwind.", p: { payload: 0, distance: 10, headwind: 2, rmin: 0.995, w: 0.6 } },
    { name: "Wind-turbine check", dest: "Wind turbine", note: "A 3 km flight to a wind turbine in an 8 m/s wind, with a stricter reliability target (0.998).", p: { payload: 0, distance: 3, headwind: 8, rmin: 0.998, w: 0.4 } },
    { name: "Pipeline patrol", dest: "Pipeline", note: "A 20 km pipeline patrol. The reliability target is relaxed to 0.99 to allow the long flight.", p: { payload: 0, distance: 20, headwind: 0, rmin: 0.99, w: 0.8 } },
  ],
};
function renderExamples(k) {
  const select = $("examples");
  select.replaceChildren(new Option("Example missions", ""));
  EXAMPLES[k].forEach((ex, i) => select.add(new Option(`${ex.name} · ${ex.p.distance} km`, i)));
  clearExample();
}
$("examples").onchange = (event) => {
  const index = event.target.value;
  if (!index) return resetMission();
  const ex = EXAMPLES[state.cat][index];
  loadDrone(state.cat);
  resetInputs();
  Object.entries(ex.p).forEach(([key, v]) => setSlider(key, v));
  state.example = ex;
  $("exNote").textContent = ex.note;
  $("exNote").hidden = false;
  schedule(0);
};
function clearExample() {
  state.example = null;
  $("examples").value = "";
  $("exNote").hidden = true;
}
const algorithms = document.querySelectorAll("#algos button");
algorithms.forEach((button) => {
  button.onclick = () => {
    state.algo = button.dataset.algo;
    setPressed(algorithms, button);
    schedule(0);
  };
});

/* ---------- optimise ---------- */
function schedule(ms = 120) {
  if (!CATS) return;
  clearTimeout(timer);
  ctrl?.abort();
  window.dispatchEvent(new CustomEvent("plannerchange", { detail: { params: { ...state.p }, categoryKey: state.cat } }));
  $("requestError").hidden = true;
  $("results").setAttribute("aria-busy", "true");
  $("compare").disabled = true;
  $("compare").querySelector("span").textContent = "Run all three";
  if (comparison) {
    comparison.abort();
    comparison = null;
    comparisonNotice("Mission changed. Run the comparison again to update the results.");
  }
  timer = setTimeout(run, ms);
}
function showError(error) {
  console.error(error);
  lastCharts = null;
  publishMission(null);
  setModelStatus("offline", "Unavailable");
  $("requestMessage").textContent = error.message || "Couldn’t update the model.";
  $("requestError").hidden = false;
  $("results").setAttribute("aria-busy", "false");
  $("results").hidden = $("analysis").hidden = true;
  ["hvV", "hvE", "hvT", "hvR"].forEach((id) => setReading(id, "–"));
  $("chP").hidden = $("watchReplay").hidden = true;
  $("quickSpeed").textContent = "Model unavailable";
  $("paretoSpeed").hidden = true;
  if (CATS) window.updateReplay?.({ ok: false });
  $("rpNone").hidden = true;
  $("rpHeadline").textContent = "Replay is unavailable until the model reconnects.";
}
$("retry").onclick = () => CATS ? schedule(0) : init();
async function run() {
  ctrl = new AbortController();
  const { signal } = ctrl;
  try {
    const data = await request("/api/optimize", { ...state.p, algo: state.algo }, signal);
    if (signal.aborted) return;
    $("results").hidden = $("chP").hidden = false;
    render(data);
    $("compare").disabled = false;
    setModelStatus("online", "Model live");
    $("results").setAttribute("aria-busy", "false");
  } catch (error) {
    if (error.name !== "AbortError") showError(error);
  }
}

// Why the fixed 10 m/s comparison flight would not complete (baseline.fails_on from the API).
const FAILS_AT_10 = { battery: "the battery runs out", reliability: "it misses the reliability target",
  headwind: "it can't beat the headwind" };

function setGauge(name, ratio, description) {
  const metric = $(name + "Metric");
  metric.style.setProperty("--progress", Math.max(0, Math.min(100, ratio * 100)));
  metric.title = description;
}

function render(d) {
  $("infeasible").hidden = d.ok;
  $("recommendation").hidden = $("speedRange").hidden = !d.ok;
  $("metrics").classList.toggle("unavailable", !d.ok);
  $("flightComparison").hidden = !d.ok;
  $("watchReplay").hidden = !d.ok;
  $("algoTag").textContent = `${d.algo} · ${fmt(d.runtime_ms, d.runtime_ms < 10 ? 2 : 0)} ms · ${d.evaluations} evaluations`;
  const { vmax, distance, headwind, rmin } = state.p;
  const blocked = headwind >= vmax;
  $("analysis").hidden = blocked;
  if (!d.ok) {
    $("limitReason").textContent = blocked
      ? `The ${fmt(headwind)} m/s headwind stops forward flight. Reduce it or select a faster drone.`
      : "The battery or reliability limit is too restrictive. Try reducing the distance, payload or headwind.";
  }
  $("hvCat").textContent = `${SHORT[state.cat]} · ${fmt(distance)} km${headwind ? ` · ${windLabel(headwind)}` : ""}`;
  $("airDensity").textContent = fmt(d.air_density, 3) + " kg/m³";
  $("batteryBudget").textContent = `${fmt(d.battery_kJ)} / ${fmt(d.battery_rated_kJ)} kJ`;
  $("totalMass").textContent = fmt(d.total_mass, 2) + " kg";
  $("quickSpeed").textContent = d.ok ? `Optimal · ${fmt(d.v_star)} m/s` : "No feasible speed";
  setReading("hvV", d.ok ? fmt(d.v_star) : "–");
  setReading("hvT", d.ok ? fmt(d.T) : "–");
  setReading("hvR", d.ok ? percent(d.R, 2) : "–");
  const saved = d.baseline?.energy_saved;
  const extra = saved < 0;
  const energyLabel = extra ? "Extra energy" : "Energy saved";
  const energyText = saved == null ? "–" : percent(Math.abs(saved));
  const sameMeasure = $("hvELabel").textContent === energyLabel;
  setReading("hvE", energyText, sameMeasure);
  $("hvELabel").textContent = energyLabel;
  $("mRsub").textContent = `Target ${percent(rmin, 2)}`;
  $("savingMetric").classList.toggle("extra", extra);
  if (!d.ok) {
    // Keep the controls in place when a slider crosses the feasibility limit.
    setReading("batteryUsed", "–");
    setReading("mE", fmt(d.battery_kJ, 0) + " kJ usable", false);
    $("mTsub").textContent = fmt(state.p.endurance) + " min rated";
    $("savingContext").textContent = "No comparison";
    for (const name of ["battery", "time", "reliability", "saving"]) setGauge(name, 0, "No feasible speed");
  } else {
    const animate = !!lastCharts?.data.ok;
    setReading("vStarKmh", `${fmt(d.v_star * 3.6)} km/h`, animate);
    $("sbMax").textContent = `${fmt(vmax)} m/s`;
    const position = (v) => `${(100 * v) / vmax}%`;
    Object.assign($("sbBand").style, { left: position(d.feasible_min), width: position(d.feasible_max - d.feasible_min) });
    Object.assign($("sbPareto").style, { left: position(d.v_energy), width: position(d.v_time - d.v_energy) });
    $("sbStar").style.left = position(d.v_star);
    const zone = d.v_energy === d.v_time ? fmt(d.v_energy) : `${fmt(d.v_energy)}–${fmt(d.v_time)}`;
    $("zoneRange").textContent = `${zone} m/s`;
    $("speedbar").title = `Feasible ${fmt(d.feasible_min)}–${fmt(d.feasible_max)} m/s · Trade-off ${zone} m/s`;
    $("speedbar").setAttribute("aria-label", $("speedbar").title);
    setReading("mE", `${fmt(d.E, d.E < 100 ? 1 : 0)} kJ`, animate);
    setReading("batteryUsed", fmt(d.energy_pct, d.energy_pct < 1 ? 1 : 0) + "%", animate);
    $("mTsub").textContent = `of ${state.p.endurance} min rated`;
    $("groundSpeed").textContent = `Ground speed ${fmt(d.v_star - headwind)} m/s`;
    $("savingContext").textContent = saved == null ? "No baseline" : "vs 10 m/s";
    setGauge("battery", d.energy_pct / 100, `${fmt(d.E)} of ${fmt(d.battery_kJ)} kJ available`);
    setGauge("time", d.T / state.p.endurance, `${fmt(d.T)} min of ${fmt(state.p.endurance)} min published flight time`);
    setGauge("reliability", d.R, `Estimated reliability ${percent(d.R, 2)} · Target ≥ ${percent(rmin, 2)}`);
    setGauge("saving", Math.abs(saved ?? 0), saved == null ? "No comparison possible at 10 m/s" :
      `${energyLabel} compared with ${fmt(d.baseline.E)} kJ at 10 m/s`);
    const failsOn = d.baseline?.fails_on;
    if (failsOn) {
      $("mSsub").textContent = `At 10 m/s the mission fails: ${FAILS_AT_10[failsOn]}`;
    } else if (saved != null) {
      const time = d.baseline.time_saved;
      $("mSsub").textContent = time == null ? "Compared with 10 m/s" :
        `${percent(Math.abs(time))} ${time < 0 ? "more" : "less"} time vs 10 m/s`;
    } else {
      $("mSsub").textContent = "No comparison possible at 10 m/s";
    }
  }
  lastCharts = { data: d, rmin };
  chartRevision++;
  redrawCharts();
  publishMission(d);
  window.updateReplay?.(d);
}

/* ---------- charts ---------- */
function chartPalette() {
  return document.documentElement.dataset.theme === "dark" ? {
    blue: "#53acff", green: "#4bd68b", violet: "#b592ff", orange: "#ffab40", coral: "#ff737d",
    text: "#f5f5f7", muted: "#b5b5bf", panel: "#1c1c1e", grid: "#39393f", band: "rgba(64,156,255,.12)",
    feasible: "#8f96a2", tooltip: "#3a3a40", tooltipLine: "#56565e"
  } : {
    blue: "#0071e3", green: "#15804b", violet: "#7850cd", orange: "#e87700", coral: "#c53d46",
    text: "#1d1d1f", muted: "#66666c", panel: "#ffffff", grid: "#e7e8ed", band: "rgba(0,113,227,.065)",
    feasible: "#949ca7", tooltip: "#1d1d1f", tooltipLine: "#1d1d1f"
  };
}
let C = chartPalette(), lastCharts = null, chartRevision = 0;
// Load the local, scatter-capable Plotly build once. A hidden plot only
// needs the most recent result and palette when it comes back into view.
const chartGroups = [
  { node: $("analysis"), draw: ({ data, rmin }) => drawCurves(data, rmin) },
  { node: $("chP"), draw: ({ data }) => drawPareto(data) }
];
let loadingCharts = false;
function drawVisibleCharts() {
  if (!lastCharts || loadingCharts) return;
  const pending = chartGroups.filter(group => group.near && group.dirty && !group.node.hidden);
  if (!pending.length) return;
  if (!window.Plotly) {
    loadingCharts = true;
    const script = document.createElement("script");
    script.src = "/static/vendor/plotly.min.js?v=4.1.1-basic";
    script.onload = () => {
      loadingCharts = false;
      drawVisibleCharts();
    };
    script.onerror = () => {
      loadingCharts = false;
      document.querySelectorAll(".chart").forEach(node => {
        node.textContent = "Couldn’t load charts. Reload the page to try again.";
      });
    };
    document.head.appendChild(script);
    return;
  }
  for (const group of pending) {
    group.dirty = false;
    group.draw(lastCharts);
  }
}
if ("IntersectionObserver" in window) {
  const observeCharts = new IntersectionObserver(entries => {
    for (const entry of entries) {
      chartGroups.find(group => group.node === entry.target).near = entry.isIntersecting;
    }
    drawVisibleCharts();
  }, { rootMargin: "420px 0px" });
  chartGroups.forEach(({ node }) => observeCharts.observe(node));
} else {
  chartGroups.forEach(group => { group.near = true; });
}
function redrawCharts() {
  chartGroups.forEach(group => { group.dirty = true; });
  drawVisibleCharts();
}
window.addEventListener("themechange", () => {
  C = chartPalette();
  redrawCharts();
});
const chartConfig = { displayModeBar: false, responsive: true };
const chartFont = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
function chartLayout(title) {
  const axis = { zeroline: false, nticks: 5, ticks: "", ticklabelstandoff: 6, automargin: true, color: C.muted };
  return {
    uirevision: chartRevision, // Keep zoom and legend visibility when only the palette changes.
    title: { text: title, x: 0.04, xanchor: "left", y: 0.96, yanchor: "top",
      font: { size: 15, weight: 600, color: C.text } },
    paper_bgcolor: "transparent", plot_bgcolor: "transparent",
    font: { color: C.muted, size: 11, family: chartFont },
    margin: { l: 44, r: 12, t: 48, b: 46 }, showlegend: false,
    hovermode: "closest", dragmode: matchMedia("(pointer: coarse)").matches ? false : "zoom",
    hoverlabel: { bgcolor: C.tooltip, bordercolor: C.tooltipLine, font: { color: "white", family: chartFont, size: 12 } },
    xaxis: { ...axis, showgrid: false, showline: true, linecolor: C.grid,
      // A dotted guide drops from the hovered point to the axis.
      showspikes: true, spikemode: "across", spikesnap: "data", spikedash: "dot",
      spikethickness: 1, spikecolor: C.muted,
      title: { text: "Airspeed (m/s)", font: { size: 11 }, standoff: 7 } },
    yaxis: { ...axis, gridcolor: C.grid, griddash: "dot" },
  };
}

const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(",");

// Two wider, faint copies of a line drawn underneath it, so the curve glows like the
// rest of the interface. They ignore the pointer, so hover still reads the real curve.
function glow(x, y, rgb) {
  const alpha = document.documentElement.dataset.theme === "dark" ? 1 : 0.6;
  return [[14, 0.09], [7, 0.2]].map(([width, a]) => ({ x, y, mode: "lines", hoverinfo: "skip",
    showlegend: false, line: { color: `rgba(${rgb},${a * alpha})`, width } }));
}

// A soft ring behind the recommended point. Its uid gives it a stable class for the pulse in style.css.
function halo(x, y) {
  const rgb = rgbOf(C.orange);
  return { x: [x], y: [y], uid: "halo", mode: "markers", hoverinfo: "skip", showlegend: false, cliponaxis: false,
    marker: { size: 24, color: `rgba(${rgb},.16)`, line: { color: `rgba(${rgb},.5)`, width: 1 } } };
}

function emptyChart(id, title, message) {
  const layout = chartLayout(title);
  $(id).setAttribute("aria-label", `${title}. ${message}.`);
  layout.xaxis.visible = layout.yaxis.visible = false;
  layout.annotations = [{ text: message, x: 0.5, y: 0.5, xref: "paper", yref: "paper", showarrow: false, font: { size: 13 } }];
  Plotly.react(id, [], layout, chartConfig);
}

function recommendation(x, y, hovertemplate) {
  return { x: [x], y: [y], name: "Recommended", mode: "markers", hovertemplate,
    marker: { size: 11, color: C.orange, line: { color: C.panel, width: 2 } } };
}

// The chart loader pre-renders offscreen. Reveal each trace only on its first appearance.
const chartMotion = () => document.documentElement.dataset.motion !== "off"
  && !matchMedia("(prefers-reduced-motion: reduce)").matches;
const curveReveal = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    curveReveal.unobserve(target);
    if (chartMotion()) target.querySelector(".scatterlayer")?.animate?.(
      [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }],
      { id: "uav-reveal", duration: 540, easing: "cubic-bezier(.22,.65,.3,1)" });
  }
}, { threshold: 0.12 }) : null;

function drawCurves(d, rmin) {
  const { V, E, T, R } = d.curves;
  const speeds = [0, V[V.length - 1] * 1.05]; // Room for the marker even at peak speed.
  const dark = document.documentElement.dataset.theme === "dark";
  function curve(id, title, values, rgb, chosen, format, limit, range) {
    const graph = $(id);
    const color = `rgb(${rgb})`;
    const layout = chartLayout(title);
    layout.title.text = `<span style="color:${color}">●</span>  ${title}`;
    layout.title.x = 0;
    layout.title.y = 0.985;
    layout.title.font.size = 16;
    layout.font.size = layout.xaxis.title.font.size = 12;
    layout.margin = { l: id === "chR" ? 55 : 44, r: 12, t: 46, b: 49 };
    layout.hoverlabel = { bgcolor: dark ? "#222833" : "#ffffff", bordercolor: color,
      font: { color: C.text, size: 13, family: chartFont }, align: "left" };
    layout.xaxis.range = speeds;
    layout.yaxis.range = range;
    layout.yaxis.gridcolor = dark ? "rgba(205,224,255,.12)" : "rgba(51,82,120,.12)";
    layout.shapes = [];
    if (id === "chR") layout.yaxis.tickformat = ".1%";
    if (limit != null) {
      layout.shapes.push({ type: "line", xref: "paper", x0: 0, x1: 1, y0: limit, y1: limit, layer: "between",
        line: { color: C.coral, width: 1.5, dash: "5px,5px" } });
    }
    if (limit != null && limit > range[1]) {
      // Keep the low-speed asymptote out of view without hiding a high battery limit.
      layout.annotations = [{ xref: "paper", yref: "paper", x: 1, y: 1, xanchor: "right",
        yanchor: "bottom", yshift: 25, text: `Limit ${fmt(limit)} kJ`, showarrow: false,
        font: { color: C.muted, size: 12 } }];
    }
    const hover = `<b>${format}</b><br>%{x:.2f} m/s<extra></extra>`;
    // Anchor the gradient to the visible Y range, not the off-screen peak near zero ground speed.
    const traces = [...glow(V, values, rgb), { x: V, y: values, mode: "lines", line: { color, width: 2.7 },
      fill: "tozeroy", fillgradient: { type: "vertical", start: range[0], stop: range[1],
        colorscale: [[0, `rgba(${rgb},.015)`], [0.45, `rgba(${rgb},.16)`], [1, `rgba(${rgb},.39)`]] },
      hoveron: "points", hovertemplate: hover }];
    if (d.ok) {
      layout.shapes.push(
        { type: "rect", yref: "paper", x0: d.feasible_min, x1: d.feasible_max, y0: 0, y1: 1,
          fillcolor: C.band, line: { width: 0 }, layer: "below" },
        // Faint edges so the feasible band reads as a defined zone.
        ...[d.feasible_min, d.feasible_max].map(x => ({ type: "line", yref: "paper", x0: x, x1: x, y0: 0, y1: 1,
          line: { color: `rgba(${rgbOf(C.blue)},.35)`, width: 1, dash: "dot" }, layer: "below" })),
        { type: "line", yref: "paper", x0: d.v_star, x1: d.v_star, y0: 0, y1: 1,
          line: { color: C.orange, width: 1.5, dash: "dot" }, layer: "below" }
      );
      const point = recommendation(d.v_star, chosen, "Recommended<br>" + hover);
      // A large marker loses Plotly's hover tie-break to nearby samples.
      // Use the stroke for visual size so the centre reports the exact result.
      point.marker = { size: 6, color: C.orange, line: { color: C.orange, width: 5 } };
      traces.push(halo(d.v_star, chosen), point);
    }
    const previous = graph.layout?.uirevision;
    graph.setAttribute("role", "group");
    graph.setAttribute("aria-label", `${title} by airspeed. ` + (d.ok
      ? `${id === "chR" ? percent(chosen, 3) : fmt(chosen, 2)} at the recommended ${fmt(d.v_star, 2)} m/s.`
      : "No feasible speed."));
    Plotly.react(graph, traces, layout, chartConfig).then(() => {
      if (previous == null) return curveReveal?.observe(graph);
      if (previous === chartRevision || !chartMotion()) return;
      graph.querySelector(".js-fill")?.animate?.([{ opacity: 0.45 }, { opacity: 1 }],
        { id: "uav-reveal", duration: 290, easing: "ease-out" });
    });
  }

  const energy = E.filter(Number.isFinite), time = T.filter(Number.isFinite);
  if (!time.length) {
    ["Energy (kJ)", "Flight time (min)", "Reliability"].forEach((title, i) =>
      emptyChart(["chE", "chT", "chR"][i], title, "Headwind prevents flight"));
    return;
  }
  // Ignore the asymptote near zero ground speed so normal flight stays readable.
  const eMax = Math.min(Math.max(...energy) * 1.05, (d.ok ? d.E : Math.min(...energy)) * 3.5);
  const tMax = Math.min(Math.max(...time) * 1.05, (d.ok ? d.T : Math.min(...time)) * 5);
  const rMin = Math.max(0, Math.min(rmin, Math.max(...R)) - 0.003);
  curve("chE", "Energy (kJ)", E, dark ? "83,224,169" : "5,136,87", d.E, "%{y:,.1f} kJ", d.battery_kJ, [0, eMax]);
  curve("chT", "Flight time (min)", T, dark ? "98,184,255" : "0,108,218", d.T, "%{y:.2f} min", null, [0, tMax]);
  const reliability = R.map((r, i) => Number.isFinite(T[i]) ? r : null);
  const rMax = 1 + Math.max(0.0003, (1 - rMin) * 0.055);
  curve("chR", "Reliability", reliability, dark ? "193,160,255" : "119,74,198", d.R, "%{y:.3%}", rmin, [rMin, rMax]);
}

function drawPareto(d) {
  const graph = $("chP");
  graph.setAttribute("role", "group");
  if (!d.ok) return emptyChart("chP", "", "No feasible speeds for this mission");
  const dark = document.documentElement.dataset.theme === "dark";
  const { E, T, V, feasible } = d.curves;
  const times = [], energies = [], speeds = [];
  T.forEach((t, i) => {
    if (!feasible[i]) return;
    times.push(t);
    energies.push(E[i]);
    speeds.push(V[i]);
  });

  // Focus on the trade-off and a short stretch of slower feasible speeds.
  // If one speed wins on both objectives, show the full feasible curve instead.
  const front = d.pareto;
  const single = front.T.length < 2;
  const tMin = Math.min(d.T, ...times);
  const tFront = Math.max(d.T, ...front.T);
  const tMax = single ? Math.max(d.T, ...times) : tFront + (tFront - tMin) * 0.65;
  const eMin = Math.min(d.E, ...energies);
  const eMax = Math.max(d.E, ...energies.filter((_, i) => times[i] <= tMax));
  const dx = Math.max(tMax - tMin, d.T * 0.01);
  const dy = Math.max(eMax - eMin, d.E * 0.00025);
  const labelBelow = single || d.T - tMin > dx * 0.35;
  const layout = chartLayout("");
  layout.margin = { l: 58, r: 15, t: 10, b: 83 };
  layout.font.size = 12;
  layout.xaxis.range = [Math.max(0, tMin - dx * 0.085), tMin + dx * 1.05];
  layout.yaxis.range = [Math.max(0, eMin - dy * (labelBelow ? 0.24 : 0.12)), eMin + dy * (labelBelow ? 1.12 : 1.22)];
  layout.xaxis.title = { text: "Flight time (min)", font: { size: 12 }, standoff: 8 };
  layout.yaxis.title = { text: "Energy (kJ)", font: { size: 12 }, standoff: 8 };
  layout.yaxis.gridcolor = dark ? "rgba(205,224,255,.12)" : "rgba(51,82,120,.12)";
  layout.showlegend = true;
  layout.legend = { orientation: "h", xref: "container", yref: "container",
    x: 0.5, xanchor: "center", y: 0, yanchor: "bottom", font: { size: 12 } };
  layout.hoverlabel = { bgcolor: dark ? "#222833" : "#ffffff", bordercolor: C.blue,
    font: { color: C.text, size: 13, family: chartFont }, align: "left" };

  const detail = "%{y:,.2f} kJ · %{x:.3f} min<extra></extra>";
  const hover = "<b>%{customdata:.2f} m/s</b><br>" + detail;
  const fillgradient = { type: "vertical", start: layout.yaxis.range[0], stop: layout.yaxis.range[1],
    colorscale: [[0, "rgba(63,156,255,.02)"], [1, "rgba(63,156,255,.36)"]] };
  const traces = [{ x: times, y: energies, customdata: speeds, mode: "lines", name: "Feasible speeds",
    line: { color: single ? C.blue : C.feasible, width: single ? 3 : 2.2 },
    fill: "tozeroy", fillgradient, hoveron: "points", hovertemplate: hover }];
  // Only the blue curve the eye should follow gets the glow.
  if (single) traces.unshift(...glow(times, energies, rgbOf(C.blue)));
  else {
    // The server returns the Pareto front in increasing airspeed order.
    traces.push(...glow(front.T, front.E, rgbOf(C.blue)));
    traces.push({ x: front.T, y: front.E, customdata: speeds.slice(-front.T.length),
      name: "Pareto front", mode: "lines", line: { color: C.blue, width: 3.7 },
      fill: "tozeroy", fillgradient, hoveron: "points", hovertemplate: hover });
  }
  if (d.nsga_points) {
    traces.push({ x: d.nsga_points.T, y: d.nsga_points.E, mode: "markers", name: "NSGA-II",
      marker: { color: C.panel, size: 5, line: { color: C.violet, width: 1.5 } },
      hovertemplate: "<b>NSGA-II</b><br>" + detail });
  }
  const speed = `${fmt(d.v_star, 2)} m/s`;
  const point = recommendation(d.T, d.E, `<b>Recommended · ${speed}</b><br>${detail}`);
  point.marker = { size: 6, color: C.orange, line: { color: C.orange, width: 7 } };
  point.mode = "markers+text";
  const shared = single && Math.abs(d.v_energy - d.v_time) < 0.001;
  point.text = [`<b>${speed}</b>${shared ? " · Best for both" : ""}`];
  point.textposition = single ? "bottom right" : labelBelow ? "bottom center" : "top right";
  point.textfont = { color: dark ? "#ffbd65" : "#a94e00", size: 13 };
  traces.push(halo(d.T, d.E), point);
  graph.setAttribute("aria-label", `Energy vs flight time. Recommended speed ${speed}, ${fmt(d.E, 2)} kJ in ${fmt(d.T, 3)} minutes.`
    + (shared ? " This speed also minimises both energy and flight time." : ""));
  const previous = graph.layout?.uirevision;
  Plotly.react(graph, traces, layout, chartConfig).then(() => {
    if (previous == null) return curveReveal?.observe(graph);
    if (previous === chartRevision || !chartMotion()) return;
    graph.querySelector(".scatterlayer")?.animate?.([{ opacity: 0.55 }, { opacity: 1 }],
      { id: "uav-reveal", duration: 290, easing: "ease-out" });
  });
}

/* ---------- compare ---------- */
// The chart runs from energy on the left to time on the right. The planner
// stores the energy weight, so both controls write to one source of truth.
const priority = $("tradePriority");
priority.oninput = () => {
  const input = sliders.w.input;
  input.value = (100 - priority.valueAsNumber) / 100;
  input.dispatchEvent(new Event("input"));
};
window.addEventListener("plannerchange", ({ detail: { params } }) => {
  priority.disabled = false;
  priority.value = Math.round(100 * (1 - params.w));
  $("energyWeight").textContent = percent(params.w);
  $("timeWeight").textContent = percent(1 - params.w);
  priority.setAttribute("aria-valuetext", sliders.w.input.getAttribute("aria-valuetext"));
});
window.addEventListener("missionchange", ({ detail: { data } }) => {
  $("paretoSpeed").hidden = !data?.ok;
  if (data?.ok) $("paretoSpeed").textContent = fmt(data.E) + " kJ · " + fmt(data.T) + " min";
});

function comparisonNotice(text) {
  const row = document.createElement("tr");
  const cell = row.insertCell();
  cell.colSpan = 5;
  cell.textContent = text;
  $("cmp").tBodies[0].replaceChildren(row);
}
$("compare").onclick = async () => {
  comparison = new AbortController();
  const { signal } = comparison;
  const button = $("compare"), label = button.querySelector("span");
  button.disabled = true;
  label.textContent = "Running…";
  comparisonNotice("Running grid search, SciPy and NSGA-II…");
  try {
    const rows = await request("/api/compare", state.p, signal);
    if (signal.aborted) return;
    const names = { "Weighted sum (SciPy)": "SciPy", "NSGA-II (pymoo)": "NSGA-II" };
    const fields = [...$("cmp").tHead.rows[0].cells];
    const speed = n => n == null ? "–" : fmt(n, 2) + " m/s";
    $("cmp").tBodies[0].replaceChildren(...rows.map(r => {
      const row = document.createElement("tr");
      const values = [names[r.method] || r.method, speed(r.v_star), speed(r.v_energy),
        (r.evaluations ?? 0).toLocaleString(), fmt(r.runtime_ms, r.runtime_ms < 10 ? 2 : 0) + " ms"];
      values.forEach((value, i) => {
        const cell = row.insertCell();
        cell.dataset.label = fields[i].textContent;
        cell.textContent = value;
      });
      row.firstChild.title = r.method;
      return row;
    }));
    label.textContent = "Run again";
  } catch (error) {
    if (!signal.aborted) {
      comparisonNotice("Couldn’t complete the comparison. Please try again.");
      label.textContent = "Try again";
    }
  } finally {
    if (!signal.aborted) button.disabled = false;
  }
};

/* ---------- responsive section navigation ---------- */
const menu = $("menu");
const links = [...$("navigation").querySelectorAll("a")];
const sections = links.map((link) => document.querySelector(link.hash));
function setMenu(open) {
  $("navigation").classList.toggle("open", open);
  menu.setAttribute("aria-expanded", open);
  menu.querySelector("path").setAttribute("d", open ? "M5 5l14 14M5 19 19 5" : "M4 9h16M4 15h16");
}
menu.onclick = () => {
  const open = menu.getAttribute("aria-expanded") !== "true";
  setMenu(open);
  if (open) links[0].focus({ preventScroll: true });
};
document.addEventListener("click", (event) => {
  if (menu.getAttribute("aria-expanded") === "true" && !menu.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    menu.focus();
  }
});
document.querySelector(".nav").addEventListener("focusout", (event) => {
  if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false);
});
function markSection() {
  const atBottom = Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 1;
  let current = 0;
  sections.forEach((section, i) => {
    if (atBottom || section.getBoundingClientRect().top <= 130) current = i;
  });
  if (links[current].hasAttribute("aria-current")) return;
  links.forEach((link) => link.removeAttribute("aria-current"));
  links[current].setAttribute("aria-current", "location");
}
window.addEventListener("scroll", markSection, { passive: true });
window.addEventListener("resize", markSection);
function playFlight() {
  const play = $("rpPlay");
  if (!play.disabled && !play.classList.contains("playing")) play.click();
}
$("watchReplay").addEventListener("click", playFlight);
$("resultReplay").addEventListener("click", playFlight);
markSection();
// Wait for the replay and the analysis panels to register their listeners.
document.addEventListener("DOMContentLoaded", init, { once: true });
