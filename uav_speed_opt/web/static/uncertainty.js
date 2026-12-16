/* Monte Carlo analysis runs only on demand. The chart reuses the sampled speeds. */
(() => {
  const get = id => document.getElementById(id);
  const panel = get("uncertaintyStudy");
  const field = (name, label, value, min, max, step = "any") => `
    <label class="study-field">${label}
      <input id="uncertainty-${name}" type="number" name="${name}" value="${value}"
        min="${min}" max="${max}" step="${step}" ${name === "seed" ? 'placeholder="0"' : "required"}>
    </label>`;
  panel.innerHTML = `
    <div class="study-stage">
      <div class="study-visual mc-preview">
        <div class="mc-wind-caption"><span>Mean headwind</span><strong id="mcWindMean"></strong></div>
        <div class="mc-bell" aria-hidden="true">
          <svg viewBox="0 0 300 100" preserveAspectRatio="none">
            <defs>
              <linearGradient id="windFill" x1="0" y1="0" x2="0" y2="1">
                <stop stop-color="var(--blue)" stop-opacity=".68"/><stop offset="1" stop-color="var(--blue)" stop-opacity=".05"/>
              </linearGradient>
              <linearGradient id="windStroke"><stop stop-color="var(--violet)"/><stop offset=".5" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--violet)"/></linearGradient>
            </defs>
            <path id="mcBell" fill="url(#windFill)" stroke="url(#windStroke)" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
            <path id="mcInterval" fill="var(--blue)" fill-opacity=".2"/>
            <path id="mcBounds" stroke="var(--accent)" stroke-dasharray="4 4" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
          </svg>
        </div>
        <div id="mcWindCaption"></div>
      </div>
      <form id="uncertaintyForm" class="study-console">
        <div class="study-heading">
          <h3>Monte Carlo simulation</h3>
          <button type="reset" class="reset">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v6h6M4.5 9a8.5 8.5 0 1 1-.3 5"/></svg>Reset settings
          </button>
        </div>
        <p class="study-note">Estimate the chance of finishing the mission on one battery without a failure.</p>
        <div class="study-fields">
          ${field("success_target", "Success target (%)", +(state.p.rmin * 100).toFixed(3), 50, 99.999, 0.001)}
          ${field("samples", "Samples", 2000, 100, 20000, 1)}
          ${field("seed", "Random seed", 0, 0, 1000000000, 1)}
        </div>
        <details id="uncertaintySpreads">
          <summary class="glabel">Variation assumptions</summary>
          <p class="study-note">Each spread is one standard deviation. The failure rate varies by the factor shown in either direction. Use the same seed to repeat a run.</p>
          <div class="study-fields">
            ${field("headwind_sd", "Wind (m/s)", 2, 0, 15)}
            ${field("mass_sd", "Take-off mass (%)", 5, 0, 50)}
            ${field("battery_sd", "Usable energy (%)", 5, 0, 50)}
            ${field("lam0_factor", "Failure rate (× or ÷)", 2, 1, 10)}
          </div>
        </details>
        <div class="study-actions">
          <button type="submit" class="btn primary small" id="runUncertainty">Run simulation</button>
        </div>
      </form>
    </div>
    <p class="study-status" id="uncertaintyStatus" role="status" hidden></p>
    <p class="study-error" id="uncertaintyError" role="alert" hidden></p>
    <div id="uncertaintyResults" hidden></div>`;

  const form = get("uncertaintyForm"), run = get("runUncertainty");
  const status = get("uncertaintyStatus"), error = get("uncertaintyError"), results = get("uncertaintyResults");
  const target = form.elements.success_target;
  let followPlanner = true;
  run.disabled = !Number.isFinite(state.p.vmax);
  // The model samples headwind from a normal distribution. Show its input
  // range before the run, separately from the measured success probabilities.
  let lastWind;
  function drawWind() {
    const mean = state.p.headwind, sd = form.elements.headwind_sd.valueAsNumber;
    const key = mean + "/" + sd;
    if (key === lastWind) return;
    lastWind = key;
    get("mcWindMean").textContent = fmt(mean) + " m/s";
    const valid = form.elements.headwind_sd.validity.valid;
    get("mcWindCaption").textContent = !valid ? "Enter a wind spread from 0 to 15 m/s." : sd === 0
      ? "Fixed wind for every sample."
      : `About 68% of wind samples fall between ${fmt(mean - sd, 2)} and ${fmt(mean + sd, 2)} m/s.`;
    const unit = 150 * sd / Math.max(6, 3 * sd);
    const curve = (lo, hi) => Array.from({length: 81}, (_,i) => {
      const z = lo + i / 80 * (hi - lo);
      return `${i ? "L" : "M"}${(150 + z*unit).toFixed(2)} ${(100 - 95 * Math.exp(-.5*z*z)).toFixed(2)}`;
    }).join("");
    get("mcBell").setAttribute("d", valid ? sd ? curve(-3,3) : "M150 100V5" : "");
    get("mcInterval").setAttribute("d", valid && sd ? curve(-1,1) + `V100H${150-unit}Z` : "");
    get("mcBounds").setAttribute("d", valid && sd ? `M${150-unit} 100V42 M150 100V5 M${150+unit} 100V42` : "");
  }
  function invalidate() {
    drawWind();
    window.cancelStudy(panel.id);
    results.hidden = status.hidden = error.hidden = true;
    run.disabled = !Number.isFinite(state.p.vmax);
    run.textContent = "Run simulation";
  }
  window.addEventListener("plannerchange", ({ detail: { params } }) => {
    target.defaultValue = String(+(params.rmin * 100).toFixed(3));
    if (followPlanner) target.value = target.defaultValue;
    invalidate();
  });
  form.addEventListener("input", event => {
    if (event.target === target) followPlanner = false;
    invalidate();
  });
  form.addEventListener("reset", () => { followPlanner = true; invalidate(); requestAnimationFrame(drawWind); });
  form.addEventListener("invalid", event => {
    const details = event.target.closest("details");
    if (details) details.open = true;
  }, true);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    invalidate();
    const body = { ...state.p };
    for (const [key, value] of new FormData(form)) {
      const percentage = ["mass_sd", "battery_sd", "success_target"].includes(key);
      body[key] = percentage ? +value / 100 : +value;
    }
    run.disabled = true;
    run.textContent = "Running…";
    status.textContent = `Simulating ${body.samples.toLocaleString()} flights…`;
    status.hidden = false;
    try {
      const data = await window.runStudy(panel.id, "/api/uncertainty", body);
      if (!data) return;
      showResults(data);
    } catch (e) {
      status.hidden = true;
      error.textContent = e.message;
      error.hidden = false;
    }
    run.disabled = false;
    run.textContent = "Run simulation";
  });

  const speed = value => value == null ? "–" : fmt(value) + " m/s";
  const probability = value => value == null ? "–" : percent(value, 3).replace(/0%$/, "%");
  function showResults(d) {
    const point = d.at_robust ?? d.at_safest;
    const anySuccess = d.p_success_max > 0;
    const targetText = probability(d.success_target);
    status.textContent = d.at_robust
      ? `The robust speed meets the ${targetText} target while balancing energy and time.`
      : anySuccess
        ? `No speed meets the ${targetText} target. The safest speed has the highest estimated chance of success.`
        : "No tested speed produced a successful flight. Check the headwind, distance and usable battery.";
    const summary = [
      ["Grid optimum", speed(d.v_nominal)],
      ["Success at grid optimum", probability(d.at_nominal?.p_success)],
      [d.at_robust ? "Robust speed" : "Safest speed", anySuccess ? speed(point.V) : "–"],
      [d.at_robust ? "Success at robust speed" : "Highest success", probability(point.p_success)]
    ];
    const spread = d.v_star;
    const sampleText = spread.share_feasible
      ? `${percent(spread.share_feasible, 1)} of ${d.n.toLocaleString()} samples had a feasible speed. The median optimum was ${speed(spread.p50)}, with the middle 90% between ${fmt(spread.p5)} and ${speed(spread.p95)}.`
      : `None of the ${d.n.toLocaleString()} samples had a speed that met both planner limits.`;
    results.innerHTML = `
      <div class="study-summary">${summary.map(([title, value]) => `<div><span>${title}</span><strong>${value}</strong></div>`).join("")}</div>
      <div class="mc-results">
        <div><h4>Mission success by airspeed</h4>
          <div class="mc-legend"><span>Success</span><span>Target ${targetText}</span></div>
          <div id="uncertaintyChart"></div>
        </div>
        <div><h4>Outcomes by percentile</h4>
          <p class="study-note">${sampleText}</p>
          <div class="tbl-wrap" ${anySuccess ? "" : "hidden"}><table class="tbl">
            <thead><tr><th scope="col">At ${speed(point.V)}</th><th scope="col">5th</th><th scope="col">Median</th><th scope="col">95th</th></tr></thead>
            <tbody>${[["Energy (kJ)", point.E], ["Time (min)", point.T], ["Reliability", point.R], ["Battery margin (kJ)", point.battery_margin]]
              .map(([label, row]) => `<tr><td>${label}</td>${["p5", "p50", "p95"].map(k => `<td>${row === point.R ? probability(row[k]) : fmt(row[k])}</td>`).join("")}</tr>`).join("")}
            </tbody>
          </table></div>
        </div>
      </div>`;
    drawChart(d, point.V);
    if (spread.hist) showSpread(spread);
    results.hidden = false;
  }

  function showSpread({ hist, bins }) {
    const total = hist.reduce((sum, n) => sum + n, 0);
    if (!total) return;
    // Keep the intervals in speed order, so the bars read like a histogram.
    const ranked = hist.map((count, i) => ({ count, i })).filter(bin => bin.count);
    const details = document.createElement("details");
    details.className = "mc-hist";
    details.innerHTML = `
      <summary class="glabel">Distribution of optimal speeds</summary>
      <p class="study-note">Optimal airspeeds across ${total.toLocaleString()} feasible samples, in 0.5 m/s intervals from slowest to fastest. The last interval ends at the maximum speed.</p>
      <div class="mc-bins" tabindex="0" role="region" aria-label="Optimal speed intervals">
        ${ranked.map(({ count, i }) => `<div>
          <span>${fmt(bins[i])}–${fmt(bins[i + 1])} m/s</span>
          <div aria-hidden="true"><i style="width:${percent(count / total, 3)}"></i></div>
          <span>${count.toLocaleString()} · ${percent(count / total, 2)}</span>
        </div>`).join("")}
      </div>`;
    results.append(details);
  }

  function drawChart(d, chosen) {
    const end = d.V.length - 1;
    const x = i => end ? i / end * 100 : 50;
    const y = p => (1 - p) * 100;
    const line = d.p_success.map((p, i) => `${x(i).toFixed(3)},${y(p).toFixed(3)}`).join(" ");
    get("uncertaintyChart").innerHTML = `
      <div class="mc-plot">
        <div class="mc-axis"><span>100%</span><span>50%</span><span>0%</span></div>
        <div>
          <div class="mc-curve">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <defs><linearGradient id="successFill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--blue)" stop-opacity=".4"/><stop offset="1" stop-color="var(--blue)" stop-opacity=".015"/></linearGradient></defs>
              <polygon points="0,100 ${line} 100,100" fill="url(#successFill)"/>
              <polyline points="${line}" fill="none" stroke="var(--blue)" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
              <path d="M0 ${y(d.success_target)}h100" stroke="var(--amber)" stroke-width="1.6" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>
            </svg>
            <i class="mc-point"></i>
          </div>
          <input type="range" id="uncertaintySpeed" min="0" max="${end}" step="1" aria-label="Inspect success by airspeed" ${end ? "" : "disabled"}>
          <div class="mc-scale"><span>${speed(d.V[0])}</span><span>${end ? speed(d.V[end]) : ""}</span></div>
        </div>
      </div>
      <output for="uncertaintySpeed" class="study-note" id="uncertaintyReadout"></output>`;
    const slider = get("uncertaintySpeed"), marker = panel.querySelector(".mc-point");
    const inspect = () => {
      const i = +slider.value;
      marker.style.left = x(i) + "%";
      marker.style.top = y(d.p_success[i]) + "%";
      window.fillRange(slider);
      const reading = `${speed(d.V[i])} · ${probability(d.p_success[i])} success · ${probability(d.p_battery[i])} within battery budget`;
      slider.setAttribute("aria-valuetext", reading);
      get("uncertaintyReadout").textContent = reading;
    };
    slider.value = d.V.indexOf(chosen);
    slider.addEventListener("input", inspect);
    inspect();
  }
})();
