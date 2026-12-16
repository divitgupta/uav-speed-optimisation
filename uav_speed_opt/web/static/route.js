/* The planner supplies aircraft and operating conditions. Each leg owns its
   distance, wind and payload once the round trip has been edited. */
(() => {
  const id = name => document.getElementById(name);
  const panel = id("routeStudy");
  panel.innerHTML = `
    <div class="study-stage">
      <div class="study-visual route-preview">
        <div class="route-caption">
          <div><span id="routeKind"></span><strong id="routeLength"></strong></div>
          <span id="routeCount"></span>
        </div>
        <div class="route-diagram" id="routeDiagram" aria-hidden="true"></div>
        <div class="route-foot"><span id="routeFocus"></span><span>Not to scale</span></div>
      </div>
      <form id="routeForm" class="study-console">
        <div class="study-heading">
          <h3>Speed by leg</h3>
          <button class="reset" id="routeReset" type="button">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v6h6M4.5 9a8.5 8.5 0 1 1-.3 5"/></svg>Restore round trip
          </button>
        </div>
        <p class="study-note">The return leg starts empty. Use a negative headwind for a tailwind.</p>
        <div id="routeLegs"></div>
        <div class="study-actions route-actions">
          <button type="button" id="routeAdd" class="reset">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M7.5 12h9M12 7.5v9"/></svg>
            Add leg
          </button>
          <label class="study-field route-method">Solver
            <select id="routeMethod">
              <option value="slsqp">SLSQP</option>
              <option value="nsga2">NSGA-II</option>
            </select>
          </label>
          <button type="submit" id="routeRun" class="btn primary small" disabled>Optimise route</button>
        </div>
      </form>
    </div>
    <p class="study-status" id="routeStatus" role="status" hidden></p>
    <p class="study-error" id="routeError" role="alert" hidden></p>
    <div id="routeResults" hidden></div>`;

  const rows = id("routeLegs"), run = id("routeRun"), add = id("routeAdd");
  const status = id("routeStatus"), error = id("routeError"), results = id("routeResults");
  const fields = [
    ["distance", "Distance", "km", 0.05, 100],
    ["headwind", "Headwind", "m/s", -30, 30],
    ["payload", "Payload", "kg", 0, 100]
  ];
  let params = { ...state.p }, custom = false, version = 0;

  function appendLeg(leg) {
    const row = document.createElement("div");
    row.className = "route-leg";
    row.setAttribute("role", "group");
    row.innerHTML = `<b class="route-index"></b>` + fields.map(([key, name, unit, min, max]) =>
      `<label class="study-field"><span>${name} <span>(${unit})</span></span>
        <input type="number" name="${key}" min="${min}" max="${max}" step="any" required>
      </label>`
    ).join("") + `<button type="button" class="route-remove">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18L18 6"/></svg>
    </button>`;
    row.querySelectorAll("input").forEach(input => { input.value = leg[input.name]; });
    rows.append(row);
  }

  function numberLegs() {
    const count = rows.childElementCount;
    add.disabled = count >= 8;
    [...rows.children].forEach((row, i) => {
      const label = "Leg " + (i + 1);
      row.setAttribute("aria-label", label);
      row.querySelector("b").textContent = label;
      const remove = row.querySelector("button");
      remove.setAttribute("aria-label", "Remove leg " + (i + 1));
      remove.disabled = count === 1;
    });
  }

  // The editor has distances but no coordinates. The schematic shows the
  // sequence of legs, including the return to base on the default round trip.
  const diagram = id("routeDiagram");
  let focused = 0;
  function drawRoute() {
    const count = rows.childElementCount;
    const loop = count === 2 && (!custom || rows.firstElementChild.querySelector("input").valueAsNumber === rows.lastElementChild.querySelector("input").valueAsNumber);
    const layout = loop ? "loop" : String(count);
    id("routeKind").textContent = !custom ? "Round trip" : "Route distance";
    id("routeCount").textContent = count + (count === 1 ? " leg" : " legs");
    if (layout !== diagram.dataset.layout) {
      diagram.dataset.layout = layout;
      const points = loop ? [[13, 79], [87, 23], [13, 79]] :
        Array.from({ length: count + 1 }, (_, i) => [9 + 82 * i / count, 52 + 29 * Math.cos(i * Math.PI)]);
      const paths = points.slice(1).map(([x,y],i) => {
        const [a,b] = points[i], m = (a + x) / 2;
        const controls = loop ? (i === 0 ? "20 7 56 0" : "83 94 44 103") : [m,b,m,y].join(" ");
        return `<path d="M${a} ${b} C${controls} ${x} ${y}" pathLength="100" vector-effect="non-scaling-stroke"/>`;
      });
      const markers = points.slice(0,loop ? 2 : points.length).map(([x,y],i) =>
        `<span style="left:${x}%;top:${y}%">${i || '<svg viewBox="0 0 24 24"><path d="M4 10 12 3l8 7v10h-6v-6h-4v6H4Z"/></svg>'}</span>`);
      diagram.innerHTML = `
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none">
          <g class="path-shadow">${paths.join("")}</g>
          <g class="route-segments">${paths.join("")}</g>
        </svg>
        ${markers.join("")}`;
    }
    focused = Math.min(focused,count - 1);
    const input = rows.children[focused].querySelector('[name="distance"]');
    id("routeFocus").textContent = "Leg " + (focused + 1) + (input.validity.valid ? " · " + input.valueAsNumber + " km" : "");
    diagram.querySelectorAll(".route-segments path").forEach((path, i) => path.classList.toggle("active", i === focused));
  }
  rows.addEventListener("focusin", event => {
    focused = [...rows.children].indexOf(event.target.closest(".route-leg"));
    if (focused < 0) focused = 0;
    drawRoute();
  });

  function clearRoute() {
    version++;
    window.cancelStudy("routeStudy");
    run.disabled = !params.mass;
    run.textContent = "Optimise route";
    error.hidden = status.hidden = results.hidden = true;
    results.replaceChildren();
    const distances = [...rows.querySelectorAll('[name="distance"]')];
    const km = distances.reduce((sum, input) => sum + input.valueAsNumber, 0);
    id("routeLength").textContent = distances.every(input => input.validity.valid)
      ? `${+km.toFixed(3)} km` : "–";
    drawRoute();
  }

  function roundTrip() {
    custom = false;
    focused = 0;
    rows.replaceChildren();
    // A single leg is limited to 100 km, while the planner permits 200 km.
    const n = Math.ceil(params.distance / 100), distance = params.distance / n;
    for (let i = 0; i < n; i++) appendLeg({ distance, headwind: params.headwind, payload: params.payload });
    for (let i = 0; i < n; i++) appendLeg({ distance, headwind: -params.headwind, payload: 0 });
    numberLegs();
    clearRoute();
  }

  window.addEventListener("plannerchange", event => {
    const next = event.detail.params;
    const changed = fields.some(([key]) => params[key] !== next[key]);
    params = next;
    if (changed && !custom) roundTrip();
    else clearRoute();
  });
  id("routeReset").onclick = roundTrip;
  rows.addEventListener("input", () => { custom = true; clearRoute(); });
  id("routeMethod").onchange = clearRoute;
  add.onclick = () => {
    custom = true;
    appendLeg({ distance: Math.min(params.distance, 100), headwind: 0, payload: 0 });
    numberLegs();
    clearRoute();
    rows.lastElementChild.querySelector("input").focus();
  };
  rows.onclick = event => {
    const button = event.target.closest(".route-remove");
    if (!button || button.disabled) return;
    const row = button.parentElement, focus = row.nextElementSibling || row.previousElementSibling;
    custom = true;
    row.remove();
    numberLegs();
    clearRoute();
    focus.querySelector("input").focus();
  };

  function showReport(d) {
    status.hidden = false;
    if (!d.ok) {
      status.textContent = "No route met both limits. Try shorter legs, less payload or a lower reliability target.";
      return;
    }
    const best = d.optimal;
    status.textContent = `${d.method} · ${fmt(d.runtime_ms, 0)} ms · ${d.evaluations.toLocaleString()} evaluations`;
    const summary = [
      ["Total energy", fmt(best.E) + " kJ"], ["Flight time", fmt(best.T, 2) + " min"],
      ["Reliability", percent(best.R, 3)], ["Battery used", percent(best.E / d.battery_kJ, 1)]
    ];
    const change = (value, quantity) => Math.abs(value) < .0005 ? `similar ${quantity}` :
      `${percent(Math.abs(value), 1)} ${value > 0 ? "less" : "more"} ${quantity}`;
    const option = (label, plan) => {
      if (!plan) return `<tr><td>${label}</td><td colspan="5">Unavailable for these speed and flight constraints</td></tr>`;
      const speeds = [...new Set(plan.V.map(v => fmt(v, 2)))];
      const speed = speeds.length === 1 ? speeds[0] : plan.V.map(v => fmt(v, 2)).join(" / ");
      return `<tr><td>${label}</td><td>${speed}</td><td>${fmt(plan.E, 2)}</td><td>${fmt(plan.T, 2)}</td>
        <td>${percent(plan.R, 3)}</td><td class="${plan.feasible ? "route-ok" : "route-limit"}">${plan.feasible ? "Met" : "Exceeded"}</td></tr>`;
    };
    results.innerHTML = `
      <div class="study-summary">${summary.map(([label, value]) =>
        `<div><span>${label}</span><strong>${value}</strong></div>`).join("")}</div>
      <div class="route-speeds">
        ${best.V.map((speed, i) => `<div>
          <span>Leg ${i + 1}</span><strong>${fmt(speed, 2)} m/s</strong>
          <span class="route-speedbar" aria-hidden="true"><i style="width:${100 * speed / params.vmax}%"></i></span>
          <span>${fmt(best.E_leg[i], 2)} kJ</span><span>${fmt(best.T_leg[i], 2)} min</span>
        </div>`).join("")}
      </div>
      <details class="route-compare">
        <summary>Compare route strategies</summary>
        ${d.constant ? `<p class="study-note">Compared with the best constant speed, the optimised route uses
          ${change(d.constant.energy_saved, "energy")} and takes ${change(d.constant.time_saved, "time")}.</p>` : ""}
        <div class="tbl-wrap" tabindex="0" role="region" aria-label="Route strategy comparison">
          <table class="tbl">
            <thead><tr><th>Strategy</th><th>Speed by leg (m/s)</th><th>Energy (kJ)</th><th>Time (min)</th><th>Reliability</th><th>Limits</th></tr></thead>
            <tbody>${option("Optimised", best)}${option("Minimum energy", d.min_energy)}
              ${option("Best constant", d.constant)}${option("Fixed at 10 m/s", d.fixed10)}</tbody>
          </table>
        </div>
        <p class="study-note">The whole route must stay within ${fmt(d.battery_kJ)} kJ and meet ${percent(params.rmin, 3)} reliability.</p>
      </details>`;
    results.hidden = false;
    if (d.front?.T.length) showFront(d.front, best);
  }

  // The solver sorts its Pareto set by time. Reuse those points as the user
  // inspects the alternatives, without running another optimisation.
  function showFront({ T, E }, best) {
    // When a limit pins the solution, every Pareto point is the same route and there is no trade-off to plot.
    const distinct = new Set(T.map((t, i) => fmt(t, 3) + "|" + fmt(E[i], 3))).size;
    if (distinct < 2) {
      const note = document.createElement("p");
      note.className = "study-note";
      note.textContent = "NSGA-II found a single best route. The battery or reliability limit leaves no energy and time trade-off for these legs.";
      results.append(note);
      return;
    }
    const min = Math.min(...E), max = Math.max(...E), end = T.length - 1;
    const scale = (n, lo, hi) => hi > lo ? 100 * (n - lo) / (hi - lo) : 50;
    const x = i => scale(T[i], T[0], T[end]);
    const y = i => 100 - scale(E[i], min, max);
    const details = document.createElement("details");
    details.className = "route-compare route-front";
    details.innerHTML = `
      <summary>NSGA-II energy and time trade-off</summary>
      <p class="study-note">Each point represents one combination of leg speeds. Move the slider to inspect a route.</p>
      <div class="front-chart">
        <div class="front-scale"><span>${fmt(max, 2)} kJ</span><span>${fmt(min, 2)} kJ</span></div>
        <div class="front-plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="routeFill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--blue)" stop-opacity=".32"/><stop offset="1" stop-color="var(--blue)" stop-opacity=".01"/></linearGradient></defs>
            <polygon points="0,100 ${T.map((_, i) => x(i) + "," + y(i)).join(" ")} 100,100" fill="url(#routeFill)"/>
            <polyline points="${T.map((_, i) => x(i) + "," + y(i)).join(" ")}" fill="none" stroke="var(--blue)" stroke-width="2" vector-effect="non-scaling-stroke"/>
          </svg>
          ${T.map((_, i) => `<i style="left:${x(i)}%;top:${y(i)}%"></i>`).join("")}
          <b></b>
        </div>
        <div class="front-axis"><span>${fmt(T[0], 2)} min</span><span>${fmt(T[end], 2)} min</span></div>
      </div>
      <input type="range" min="0" max="${end}" step="1" id="routePoint" aria-label="Explore alternative route outcomes" ${end ? "" : "disabled"}>
      <output for="routePoint" class="study-note"></output>`;
    const slider = details.querySelector("input"), marker = details.querySelector("b");
    const chosen = T.findIndex((t, i) => t === best.T && E[i] === best.E);
    slider.value = Math.max(0, chosen);
    slider.oninput = () => {
      const i = +slider.value;
      marker.style.left = x(i) + "%";
      marker.style.top = y(i) + "%";
      const text = `${i === chosen ? "Recommended" : "Alternative"} · ${fmt(T[i], 3)} min · ${fmt(E[i], 3)} kJ`;
      details.querySelector("output").textContent = text;
      slider.setAttribute("aria-valuetext", text);
      window.fillRange(slider);
    };
    slider.oninput();
    results.append(details);
  }

  id("routeForm").onsubmit = async event => {
    event.preventDefault();
    if (run.disabled) return;
    clearRoute();
    const submitted = version;
    const legs = [...rows.children].map(row => Object.fromEntries(
      [...row.querySelectorAll("input")].map(input => [input.name, input.valueAsNumber])
    ));
    const blocked = legs.findIndex(leg => leg.headwind >= params.vmax);
    if (blocked >= 0) {
      error.textContent = `Leg ${blocked + 1} cannot make headway. Set its headwind below ${params.vmax} m/s.`;
      error.hidden = false;
      return;
    }
    run.disabled = true;
    run.textContent = "Optimising…";
    try {
      const data = await window.runStudy("routeStudy", "/api/route", { ...params, legs, method: id("routeMethod").value });
      if (data && version === submitted) showReport(data);
    } catch (e) {
      if (version !== submitted) return;
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      if (version === submitted) {
        run.disabled = !params.mass;
        run.textContent = "Optimise route";
      }
    }
  };
  roundTrip();
})();
