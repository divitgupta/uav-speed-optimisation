/* Mission replay: drone A flies at the optimal speed V*, drone B at a chosen speed, through the same scene.
   Each drone category has its own scene (city delivery, search area, crop field, site perimeter, survey
   area, power line / pipeline / wind turbine) and its own task counter. The drawn route is always
   exactly the mission distance D, and every number comes from the planner's /api/optimize response:
   P = E/T, the battery drains at P, and R(t) = exp(-λ t). */
(() => {
  const NAMES = ["Drone A", "Drone B"];
  const ROLE = ["Optimal speed", "Comparison speed"];
  const rp = { d: null, drones: [], t: 0, end: 0, playing: false, last: null, sc: null };
  const el = (id) => document.getElementById(id);
  const panels = [...document.querySelectorAll(".rp-panel")];
  const controls = document.querySelectorAll(".rp-controls button, .rp-controls select, .rp-controls input");
  const views = [];
  const timeline = el("rpTime");
  const clockLabel = el("rpClock");
  const f = (x, dp = 1) => (x == null || !isFinite(x) ? "–" : Number(x).toFixed(dp));
  const pct = (x) => `${Math.round(100 * Math.min(Math.max(x, 0), 1))}%`;
  const clock = (s) => { s = Math.max(0, Math.round(s)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

  /* ---------- route geometry ---------- */
  function geom(pts) {
    const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
    const cum = [0]; seg.forEach((s) => cum.push(cum[cum.length - 1] + s));
    return { pts, seg, cum, len: cum[cum.length - 1] };
  }
  function pointAt(g, frac) {
    const target = Math.min(Math.max(frac, 0), 1) * g.len;
    let i = 0;
    while (i < g.seg.length - 1 && g.cum[i + 1] < target) i++;
    const u = g.seg[i] ? (target - g.cum[i]) / g.seg[i] : 0;
    const [x0, y0] = g.pts[i], [x1, y1] = g.pts[i + 1];
    return { x: x0 + u * (x1 - x0), y: y0 + u * (y1 - y0), i, ang: Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI };
  }
  function pathUpTo(g, frac, from = 0) {
    const pos = pointAt(g, frac);
    if (frac * g.len <= g.cum[from] + 1e-6) return "";
    return g.pts.slice(from, pos.i + 1).concat([[pos.x, pos.y]]).map((q) => q.map((v) => v.toFixed(1)).join(",")).join(" ");
  }
  const workFrac = (g, frac, zs) => (g.len - g.cum[zs] > 0 ? (frac * g.len - g.cum[zs]) / (g.len - g.cum[zs]) : 0);

  /* ---------- scene artwork ---------- */
  const T = (x, y, txt, anchor = "middle", cls = "") => `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${txt}</text>`;
  // Nested contours, roads and water give each illustrative map some relief.
  function landscape(river = false) {
    const hill = (x, y, angle) => `<g transform="translate(${x} ${y}) rotate(${angle})">
      ${[1, .78, .58, .4, .24].map((scale) => `<path transform="scale(${scale})"
        d="M-245 0C-213-90-130-65-68-109S75-153 117-110 232-72 218-9 137 61 105 85 55 149-49 110-175 138-204 67Z"
        fill="var(--map-hill, #77c788)" fill-opacity=".14" stroke="var(--map-contour, #81b683)" stroke-opacity=".29" stroke-width="1.5"/>`).join("")}
      </g>`;
    return `<rect width="640" height="300" fill="var(--map-land, #e8f3df)"/>
      ${hill(110, 13, -12)}${hill(523, 286, -14)}${hill(640, -70, 18)}
      <g stroke="var(--map-road, white)" stroke-width="5" fill="none" opacity=".9">
        <path d="M-10 157 Q42 195 104 190 T241 228 Q252 250 292 264 T350 310"/>
        <path d="M650 126 Q610 149 595 200 T504 260 T456 310"/>
      </g>
      ${river ? `<path d="M-10 60C90 30 111 131 204 120S293 177 337 188 420 178 460 224 570 231 650 255"
        fill="none" stroke="var(--map-water, #a2d8f4)" stroke-width="13"/>` : ""}`;
  }
  function cityDecor() {
    const vs = [-50, 40, 130, 220, 310, 400, 490, 580, 670], hs = [-30, 40, 110, 180, 262, 332];
    let s = `<rect width="640" height="300" fill="var(--map-road, #fdfdfc)"/>
      <path d="M-5 110H645M310-5V310" fill="none" stroke="var(--map-arterial, #ffe5a5)" stroke-width="9"/>`;
    for (let i = 0; i < vs.length - 1; i++) for (let j = 0; j < hs.length - 1; j++) {
      const x = vs[i] + 7, y = hs[j] + 7, w = vs[i + 1] - vs[i] - 14, h = hs[j + 1] - hs[j] - 14;
      if ((i * 3 + j) % 7 === 1) {
        s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="var(--map-park, #bfe9c4)"/>
          <path d="M${x} ${y + h / 2}q30 -8 42 0t34 0" stroke="var(--map-road, white)" stroke-width="2" fill="none"/>
          <circle cx="${x + 16}" cy="${y + h - 11}" r="6" fill="var(--map-tree, #9ad9ad)"/><circle cx="${x + 58}" cy="${y + 12}" r="7" fill="var(--map-tree, #9ad9ad)"/>`;
        continue;
      }
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="var(--map-block, #efeee9)"/>`;
      const n = 2 + ((i + j) % 2);
      for (let b = 0; b < n; b++) {
        const bw = (w - 8 - (n - 1) * 5) / n, bh = h - 12 - ((i * 7 + j * 5 + b) % 3) * 6;
        s += `<rect x="${x + 4 + b * (bw + 5)}" y="${y + h - 5 - bh}" width="${bw}" height="${bh}" rx="2" fill="var(--map-building, #dddfde)"/>`;
      }
    }
    return s + `<path d="M602 310C556 217 686 228 646 90" stroke="var(--map-water, #b2ddf7)" stroke-width="46" fill="none"/>`;
  }
  function terrainDecor(flood) {
    return landscape(true)
      + (flood ? `<path d="M370 70 C430 40 520 60 525 110 S480 175 420 165 S340 120 370 70Z" fill="var(--map-water, #a9d9f4)" stroke="var(--map-shore, #88c6ed)"/>` : "")
      + `<circle cx="440" cy="118" r="80" fill="#ffb83b" fill-opacity=".09" stroke="var(--map-boundary, #df8f1d)" stroke-width="2" stroke-dasharray="7 6"/>`
      + T(440, 220, flood ? "Flood zone" : "Search area", "middle", "amber");
  }
  function fieldDecor() {
    return landscape() + `<path d="M120-8L165 310M-5 112L135 90" stroke="var(--map-road, #fff)" stroke-width="9" fill="none"/>
      <rect x="192" y="60" width="414" height="200" rx="10" fill="var(--map-plot, #c2e3aa)" stroke="var(--map-hedge, #86bc7d)"/>
      ${Array.from({length: 21}, (_, i) => `<path d="M200 ${70 + i * 9}h398" stroke="var(--map-crop, #abd398)" stroke-width="4" stroke-linecap="round"/>`).join("")}
      <path d="M56 214l14-12 14 12v14H56z" fill="white" stroke="#8c9886" stroke-width="2"/>
      <path d="M53 215l17-15 17 15" stroke="#bf7757" stroke-width="4" fill="none"/>` + T(388, 44, "Crop field", "middle", "green");
  }
  function siteDecor(coast) {
    let s = landscape() + (coast ? `<path d="M0 0H640V22C560 34 480 14 400 26S240 36 160 22 40 30 0 22Z" fill="var(--map-water, #a8dafa)"/>` : "");
    s += `<rect x="110" y="64" width="420" height="176" rx="7" fill="var(--map-block, #f5f1e7)" stroke="var(--map-boundary, #cd8f30)" stroke-width="2" stroke-dasharray="7 5"/>
      <path d="M128 0V300M122 165H500M248 165V213M395 165V100" stroke="var(--map-road, white)" stroke-width="8" fill="none"/>`;
    [[150, 95, 90, 42], [270, 90, 110, 48], [410, 100, 80, 38], [160, 175, 70, 40], [300, 185, 150, 36], [470, 176, 40, 44]].forEach(([x, y, w, h]) => {
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="var(--map-building, #dddeda)" stroke="var(--map-roof, #c2c3bf)"/>`;
    });
    return s + T(320, 159, coast ? "Coastal site" : "Secured site", "middle", "amber");
  }
  function surveyDecor() {
    return landscape(true) + `<rect x="252" y="48" width="336" height="204" rx="8" fill="var(--map-survey, #fbfbff)" fill-opacity=".45" stroke="var(--map-survey-edge, #9477c8)" stroke-width="2" stroke-dasharray="6 5"/>`
      + T(360, 34, "Survey area", "middle", "violet");
  }
  function pylon(x, y) {
    return `<g transform="translate(${x} ${y})" class="tower" stroke="var(--map-tower, #687b77)" stroke-width="1.4" fill="none">
      <path d="M-7 16 L0 -16 L7 16 M-9 -8 H9 M-6 2 H6 M-4 -8 L4 2 M4 -8 L-4 2"/></g>`;
  }
  function lineDecor(g) {
    const P = g.pts.slice(1).map(([x, y]) => [x, y + 22]);
    let s = landscape(true);
    for (let i = 0; i < P.length - 1; i++) {
      const [x0, y0] = P[i], [x1, y1] = P[i + 1];
      s += `<path d="M${x0} ${y0 - 14} Q ${(x0 + x1) / 2} ${(y0 + y1) / 2 - 2} ${x1} ${y1 - 14}" fill="none" stroke="var(--map-line, #9c7a45)" stroke-width="1.2"/>`;
    }
    return s + P.map(([x, y], i) => pylon(x, y).replace('class="tower"', `class="tower" data-t="${i}"`)).join("");
  }
  function pipeDecor(g) {
    const P = g.pts.map(([x, y]) => `${x},${y + 18}`).join(" ");
    return landscape(true) + `<polyline points="${P}" fill="none" stroke="var(--map-line, #ba975c)" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>`
      + g.pts.slice(1, -1).map(([x, y]) => `<rect x="${x - 5}" y="${y + 13}" width="10" height="10" rx="2" fill="#f6f7fa" stroke="var(--map-line, #8c713e)"/>`).join("");
  }
  function turbineDecor() {
    return landscape(true) + `<path d="M555 105V290" stroke="#7d9298" stroke-width="5"/>
      <g transform="translate(555 105)"><g class="blades" fill="white" stroke="#83989a">
        ${[0, 120, 240].map((angle) => `<path d="M0 0C-7-10-6-30 0-38C4-30 5-10 0 0Z" transform="rotate(${angle})"/>`).join("")}
      </g><circle r="4" fill="#657c80"/></g>`;
  }

  /* ---------- scenes by category ---------- */
  function sceneFor(cat, ex) {
    const dest = ex ? ex.dest : null, p = state.p;
    if (cat === "Delivery") return {
      title: "City delivery", start: "Hub", end: dest || "Customer", zs: 0, foot: false,
      pts: [[40, 262], [40, 180], [220, 180], [220, 110], [400, 110], [400, 40], [580, 40]], decor: cityDecor,
      task: ["Parcel", (s) => p.payload > 0
        ? (s.arrived ? [`Delivered ✓ · ${f(p.payload)} kg`, "ok"] : s.empty ? ["Not delivered", "bad"] : [`${s.t > 0 ? "On board" : "Loaded"} · ${f(p.payload)} kg`, ""])
        : (s.arrived ? ["Arrived ✓ (no payload set)", "ok"] : ["No payload set", ""])],
    };
    if (cat === "SAR") {
      const flood = !!(dest && /flood/i.test(dest));
      return {
        title: flood ? "Flood rescue" : "Search area", start: "Rescue base", end: dest || "Last known location", zs: 3, foot: true,
        pts: [[60, 250], [180, 215], [300, 170], [430, 118], [450, 118], [450, 138], [410, 138], [410, 98], [470, 98], [470, 158], [390, 158], [390, 78], [490, 78]],
        decor: () => terrainDecor(flood),
        task: ["Search", (s) => s.arrived ? [flood ? "Life jacket dropped ✓" : "Target found ✓", "ok"] : s.empty ? ["Search not finished", "bad"]
          : s.wf <= 0 ? [s.t > 0 ? "Flying to the search area" : "Ready", ""] : [`Searching · ${pct(s.wf)} of pattern`, ""]],
      };
    }
    if (cat === "Agricultural") return {
      title: "Crop field", start: "Farm", end: dest || "Field", zs: 1, foot: false, spray: true,
      pts: [[50, 262], [210, 240], [590, 240], [590, 200], [210, 200], [210, 160], [590, 160], [590, 120], [210, 120], [210, 80], [590, 80]], decor: fieldDecor,
      task: [p.payload > 0 ? "Field sprayed" : "Field scouted", (s) => [`${pct(s.wf)}${s.arrived ? " ✓" : ""}${p.payload > 0 ? ` · ${f(p.payload)} kg tank` : ""}`, s.arrived ? "ok" : s.empty ? "bad" : ""]],
    };
    if (cat === "Surveillance") {
      const coast = !!(dest && /coast/i.test(dest));
      return {
        title: coast ? "Coastal site patrol" : "Perimeter patrol", start: "Dock", end: dest || "Patrol end", zs: 0, foot: true,
        pts: [[86, 262], [86, 40], [554, 40], [554, 262], [330, 262]], decor: () => siteDecor(coast),
        task: ["Perimeter covered", (s) => [`${pct(s.wf)}${s.arrived ? " ✓" : ""}`, s.arrived ? "ok" : s.empty ? "bad" : ""]],
      };
    }
    if (cat === "Mapping") {
      const pts = [[50, 250], [270, 240]];
      [270, 320, 370, 420, 470, 520, 570].forEach((x, i) => { if (i) pts.push([x, i % 2 ? 60 : 240]); pts.push([x, i % 2 ? 240 : 60]); });
      return {
        title: "Aerial survey", start: "Launch point", end: dest || "Survey area", zs: 1, foot: true, photos: true, pts, decor: surveyDecor,
        task: ["Photos taken", (s) => [`${Math.floor((s.workKm * 1000) / 40)} · ${pct(s.wf)} of area`, s.arrived ? "ok" : s.empty ? "bad" : ""]],
      };
    }
    // Inspection: power line (default), pipeline or wind turbine
    if (dest && /turbine/i.test(dest)) return {
      title: "Wind-turbine inspection", start: "Base", end: "Wind turbine", zs: 4, foot: true,
      pts: [[50, 250], [170, 215], [300, 175], [420, 140], [555, 62], [598, 105], [555, 148], [512, 105], [555, 62]], decor: turbineDecor,
      task: ["Turbine", (s) => s.arrived ? ["Blade inspection done ✓", "ok"] : s.empty ? ["Inspection not finished", "bad"]
        : s.wf <= 0 ? [s.t > 0 ? "Flying to the turbine" : "Ready", ""] : [`Inspecting blades · ${pct(s.wf)}`, ""]],
    };
    const pipe = !!(dest && /pipe/i.test(dest));
    const pts = [[50, 250], [150, 205], [255, 218], [360, 150], [465, 128], [580, 70]];
    return {
      title: pipe ? "Pipeline patrol" : "Power-line inspection", start: "Base", end: dest || "End of line", zs: 0, foot: true, line: !pipe,
      pts, decor: (g) => (pipe ? pipeDecor(g) : lineDecor(g)),
      task: pipe ? ["Pipeline checked", (s) => [`${f(s.distKm, 2)} km${s.arrived ? " ✓" : ""}`, s.arrived ? "ok" : s.empty ? "bad" : ""]]
        : ["Towers inspected", (s) => [`${s.towers} / ${pts.length - 1}${s.arrived ? " ✓" : ""}`, s.arrived ? "ok" : s.empty ? "bad" : ""]],
    };
  }

  /* ---------- panel markup ---------- */
  const STATS = [["status", "Status", true], ["task", "Task", true], ["clock", "Mission clock"], ["dist", "Distance"], ["air", "Airspeed"], ["ground", "Ground speed"],
    ["power", "Power draw"], ["energy", "Energy used"], ["batt", "Usable battery left", true], ["rel", "Reliability"], ["deliv", "Finished at"]];
  function droneSVG() {
    return `<g class="drone">
      <circle class="rp-beacon" r="20" fill="none" stroke="var(--rp-route)" stroke-width="2"/>
      <circle r="20" fill="var(--rp-pin, var(--rp-route))" stroke="white" stroke-width="3"/>
      <g fill="none" stroke="white" stroke-width="2.3"><path d="M-5 -5L5 5M5 -5L-5 5"/>
        <circle cx="-7" cy="-7" r="4"/><circle cx="7" cy="-7" r="4"/><circle cx="-7" cy="7" r="4"/><circle cx="7" cy="7" r="4"/>
      </g><rect x="-3.5" y="-3.5" width="7" height="7" rx="2" fill="white"/></g>`;
  }
  function panelHTML(k, sc) {
    const g = sc.g;
    const [b, e] = [g.pts[0], g.pts[g.pts.length - 1]];
    const ex = Math.min(e[0], 628 - sc.end.length * 5), ey = e[1] < 60 ? e[1] + 41 : e[1] - 28;
    const route = g.pts.map((q) => q.join(",")).join(" ");
    const photos = sc.photos ? Array.from({ length: 42 }, (_, i) => {
      const fr = g.cum[sc.zs] / g.len + ((i + 0.5) / 42) * (1 - g.cum[sc.zs] / g.len), q = pointAt(g, fr);
      return `<rect class="photo" data-f="${fr.toFixed(4)}" x="${(q.x - 5).toFixed(1)}" y="${(q.y - 5).toFixed(1)}" width="10" height="10" rx="1.5" fill="none" stroke="var(--rp-route)" stroke-opacity=".6" visibility="hidden"/>`;
    }).join("") : "";
    return `<div class="rp-overview">
        <h3><i></i>${NAMES[k]}</h3>
        <strong></strong>
        <span>${ROLE[k]}</span><span></span>
      </div>
      <svg class="rp-map rp-enter" viewBox="0 0 640 300" role="img" aria-label="${NAMES[k]}, ${sc.title.toLowerCase()} route from ${sc.start} to ${sc.end}">
        <g class="rp-terrain">${sc.decor(g)}</g>
        ${sc.spray ? `<polyline class="spray" points="" fill="none" stroke="var(--map-spray, #289954)" stroke-opacity=".38" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
        ${photos}
        <g fill="none" stroke="var(--rp-route)" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="${route}" stroke="var(--map-route-edge, white)" stroke-width="8" stroke-opacity=".9"/>
          <polyline points="${route}" stroke-width="3.5" stroke-dasharray="6 8" stroke-opacity=".8"/>
          <polyline class="trail" points="" stroke-width="5.5"/>
        </g>
        <circle cx="${b[0]}" cy="${b[1]}" r="9" fill="#586373" stroke="white" stroke-width="3"/>
        ${b[1] > 255 ? T(b[0] + 30, 285, sc.start, "start") : T(Math.max(b[0], 12 + sc.start.length * 5), 290, sc.start)}
        <circle cx="${e[0]}" cy="${e[1]}" r="11" fill="#19834a" stroke="white" stroke-width="3"/><circle cx="${e[0]}" cy="${e[1]}" r="3.5" fill="white"/>
        ${T(ex, ey, sc.end, "middle", "green")}
        <g class="dropped" visibility="hidden" transform="translate(${e[0]} ${e[1]})"><rect x="-10" y="-10" width="20" height="20" rx="3" fill="#ffc160" stroke="#815617" stroke-width="1.5"/><path d="M-10 -2H10M0-10V10" stroke="#815617" stroke-width="1.8"/></g>
        <g class="found" visibility="hidden" transform="translate(${e[0]} ${e[1]})"><circle r="17" fill="#19834a" stroke="white" stroke-width="3"/><circle cy="-7" r="3" fill="white"/><path d="M0 -3V5 M-7-1H7 M0 5L-4 11M0 5L4 11" stroke="white" stroke-width="2"/></g>
        ${sc.foot ? `<circle class="rp-footprint" r="30" fill="var(--rp-route)" fill-opacity=".08" stroke="var(--rp-route)" stroke-opacity=".55" stroke-dasharray="3 4"/>` : ""}
        <g class="empty" visibility="hidden"><circle r="17" fill="#b92f29" stroke="white" stroke-width="3"/><path d="M-6 -6L6 6M6 -6L-6 6" stroke="white" stroke-width="3" stroke-linecap="round"/></g>
        ${droneSVG()}
        <g class="carry" visibility="hidden"><rect x="-6" y="-6" width="12" height="12" rx="2" fill="#ffc160" stroke="#815617" stroke-width="1.3"/><path d="M0-6V6" stroke="#815617" stroke-width="1.3"/></g>
      </svg>
      <div class="rp-scene"><span>${sc.title}</span><span></span><span></span><span></span></div>
      <div class="rp-stats">${STATS.map(([key, label, wide]) => key === "batt"
        ? `<div class="rp-stat wide rp-battrow" data-s="batt"><div class="rp-battline"><span>${label}</span><b>–</b></div><div class="rp-batt"><i></i></div></div>`
        : `<div class="rp-stat${wide ? " wide" : ""}${key === "task" ? " rp-taskrow" : ""}" data-s="${key}"><span>${key === "task" ? sc.task[0] : label}</span><b>–</b></div>`).join("")}</div>`;
  }

  // Keep the scene and its node references until the route changes. A speed
  // adjustment only changes the headings, simulation and telemetry.
  function mountPanel(panel, k, sc) {
    panel.innerHTML = panelHTML(k, sc);
    const q = selector => panel.querySelector(selector);
    const parts = ["drone", "rp-beacon", "rp-footprint", "trail", "spray", "carry", "dropped", "found", "empty"];
    return {
      speed: q(".rp-overview strong"), kmh: q(".rp-overview span:last-child"),
      scene: panel.querySelectorAll(".rp-scene span"), task: q(".rp-taskrow span"),
      stats: Object.fromEntries(STATS.map(([key]) => [key, q(`[data-s="${key}"] b`)])),
      parts: Object.fromEntries(parts.map(key => [key, q("." + key)])),
      photos: panel.querySelectorAll(".photo"), towers: panel.querySelectorAll(".tower"),
      battery: q(".rp-batt i")
    };
  }
  function write(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function attribute(node, name, value) {
    if (node && node.getAttribute(name) !== value) node.setAttribute(name, value);
  }

  /* ---------- drones from the planner response ---------- */
  function fromCurve(d, V) {
    const c = d.curves; let best = 0;
    c.V.forEach((v, i) => { if (Math.abs(v - V) < Math.abs(c.V[best] - V)) best = i; });
    return { V: c.V[best], E: c.E[best], T: c.T[best], R: c.R[best] };
  }
  function makeDrone(pt) {
    const p = state.p, battery = rp.d.battery_kJ, vg = pt.V - p.headwind;
    const dr = { V: pt.V, vg, stuck: vg <= 0.05 || pt.T == null || pt.E == null };
    if (dr.stuck) return Object.assign(dr, { end: 0 });
    const Ts = pt.T * 60;
    dr.P = (pt.E * 1000) / Ts;
    dr.lam = -Math.log(Math.max(pt.R, 1e-12)) / Ts;
    dr.tEmpty = (battery * 1000) / dr.P;
    dr.arrive = Ts <= dr.tEmpty + 1e-6 ? Ts : null;
    dr.end = Math.min(Ts, dr.tEmpty);
    dr.Etot = (dr.P * dr.end) / 1000; dr.Rend = Math.exp(-dr.lam * dr.end);
    return dr;
  }
  function rebuild() {
    const d = rp.d, ok = d && d.ok;
    if (el("rpNone").hidden !== !!ok) el("rpNone").hidden = !!ok;
    if (el("rpPanels").hidden !== !ok) el("rpPanels").hidden = !ok;
    controls.forEach(control => { if (control.disabled !== !ok) control.disabled = !ok; });
    if (!ok) {
      pause();
      rp.sc = null;
      el("rpHeadline").textContent = "";
      clockLabel.textContent = "00:00 / 00:00";
      timeline.value = 0;
      timeline.setAttribute("aria-valuetext", "No replay available");
      window.fillRange(timeline);
      return;
    }
    const vb = +el("rpVb").value;
    rp.drones = [makeDrone({ V: d.v_star, E: d.E, T: d.T, R: d.R }), makeDrone(fromCurve(d, vb))];
    rp.drones[1].V = vb;
    const ends = rp.drones.filter((x) => !x.stuck).map((x) => x.end);
    rp.end = Math.max(...ends) * (rp.drones.some((x) => x.stuck) ? 1.15 : 1);
    rp.t = 0; pause();
    const next = sceneFor(state.cat, state.example);
    const enter = !rp.sc || rp.sc.title !== next.title || rp.sc.end !== next.end;
    next.g = enter ? geom(next.pts) : rp.sc.g;
    rp.sc = next;
    const p = state.p;
    panels.forEach((panel, k) => {
      if (enter) views[k] = mountPanel(panel, k, next);
      const v = views[k], speed = rp.drones[k].V;
      write(v.speed, `${f(speed)} m/s`);
      write(v.kmh, `${f(speed * 3.6, 0)} km/h`);
      write(v.scene[1], `${f(p.distance)} km`);
      write(v.scene[2], windLabel(p.headwind));
      write(v.scene[3], p.payload ? `${f(p.payload)} kg payload` : "");
      if (v.scene[3].hidden !== !p.payload) v.scene[3].hidden = !p.payload;
      write(v.task, next.task[0]);
    });
    headline();
    draw();
  }

  function headline() {
    const [a, b] = rp.drones, p = state.p, h = el("rpHeadline");
    if (Math.abs(a.V - b.V) < 0.05) { h.innerHTML = "Both drones are flying at the same speed. Move the drone B slider to compare."; return; }
    if (b.stuck) { h.innerHTML = `At ${f(b.V)} m/s drone B <b class="bad">cannot make headway</b> against the ${f(p.headwind)} m/s headwind. Drone A finishes in <b>${f(a.arrive / 60)} min</b>.`; return; }
    if (b.arrive == null) {
      h.innerHTML = `Drone B <b class="bad">runs out of usable battery after ${f((b.vg * b.end) / 1000)} km</b> of the ${f(p.distance)} km route. Drone A finishes in <b>${f(a.arrive / 60)} min</b> using <b>${f((100 * a.Etot) / rp.d.battery_kJ, 0)}%</b> of its battery.`;
      return;
    }
    const dt = (b.arrive - a.arrive) / 60, dE = 1 - a.Etot / b.Etot;
    let s = `At the optimal ${f(a.V)} m/s, drone A finishes <b class="${dt >= 0 ? "" : "bad"}">${f(Math.abs(dt))} min ${dt >= 0 ? "sooner" : "later"}</b>`
      + ` and uses <b class="${dE >= 0 ? "" : "bad"}">${pct(Math.abs(dE))} ${dE >= 0 ? "less" : "more"} energy</b> than drone B at ${f(b.V)} m/s.`;
    if (b.Rend < p.rmin) s += ` Drone B's reliability (${percent(b.Rend, 2)}) <b class="bad">falls below the ${percent(p.rmin, 2)} target</b>.`;
    h.innerHTML = s;
  }

  /* ---------- per-frame drawing ---------- */
  // Only skip invisible cards during playback. Explicit seeks, resets and
  // completed flights still synchronise both cards and the shared timeline.
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) entry.target.classList.toggle("offscreen", !entry.isIntersecting);
    }, { rootMargin: "80px 0px" });
    panels.forEach(panel => observer.observe(panel));
  }
  function draw(visibleOnly = false) {
    const p = state.p, sc = rp.sc, g = sc && sc.g;
    if (!g) return;
    panels.forEach((panel, k) => {
      if (visibleOnly && panel.classList.contains("offscreen")) return;
      const view = views[k];
      const dr = rp.drones[k]; if (!dr) return;
      const tt = dr.stuck ? 0 : Math.min(rp.t, dr.end);
      const done = !dr.stuck && rp.t >= dr.end - 1e-6, arrived = done && dr.arrive != null, empty = done && dr.arrive == null;
      const distKm = dr.stuck ? 0 : arrived ? p.distance : (dr.vg * tt) / 1000, frac = Math.min(distKm / p.distance, 1);
      const pos = pointAt(g, frac);
      const at = (key, name, value) => attribute(view.parts[key], name, value);
      at("drone", "transform", `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)}) rotate(${(pos.ang + 45).toFixed(1)})`);
      at("rp-beacon", "visibility", dr.stuck || done ? "hidden" : "visible");
      at("rp-footprint", "cx", pos.x.toFixed(1)); at("rp-footprint", "cy", pos.y.toFixed(1));
      at("trail", "points", pathUpTo(g, frac));
      if (sc.spray) at("spray", "points", p.payload > 0 ? pathUpTo(g, frac, sc.zs) : "");
      if (sc.photos) view.photos.forEach((n) => attribute(n, "visibility", +n.dataset.f <= frac ? "visible" : "hidden"));
      let towers = 0;
      if (sc.line) view.towers.forEach((n) => {
        const i = +n.dataset.t, hit = frac * g.len >= g.cum[i + 1] - 1e-6;
        if (hit) towers++;
        attribute(n, "stroke", hit ? "var(--map-inspected, #137446)" : "var(--map-tower, #687b77)");
      });
      const carry = state.cat === "Delivery" && p.payload > 0 && !arrived && !empty;
      at("carry", "visibility", carry ? "visible" : "hidden");
      if (carry) at("carry", "transform", `translate(${pos.x + 14} ${pos.y + 12})`);
      const showResult = arrived && (state.cat === "SAR" || (state.cat === "Delivery" && p.payload > 0));
      at("drone", "visibility", empty || showResult ? "hidden" : "visible");
      at("dropped", "visibility", arrived && state.cat === "Delivery" && p.payload > 0 ? "visible" : "hidden");
      at("found", "visibility", arrived && state.cat === "SAR" ? "visible" : "hidden");
      at("empty", "visibility", empty ? "visible" : "hidden");
      if (empty) at("empty", "transform", `translate(${pos.x} ${pos.y})`);

      const set = (key, text, cls = "") => {
        const b = view.stats[key];
        write(b, text);
        if (b.className !== cls) b.className = cls;
      };
      let status, scls;
      if (dr.stuck) { status = "Cannot make headway against the headwind"; scls = "rp-status bad"; }
      else if (rp.t <= 0) { status = "Ready at base"; scls = "rp-status"; }
      else if (!done) { status = "Flying"; scls = "rp-status fly"; }
      else if (arrived) { status = "Mission complete ✓"; scls = "rp-status ok"; }
      else { status = "Out of usable battery"; scls = "rp-status bad"; }
      set("status", status, scls);
      const wf = Math.max(0, workFrac(g, frac, sc.zs));
      const [tv, tc] = sc.task[1]({ t: rp.t, arrived, empty, wf, workKm: wf * p.distance * (1 - g.cum[sc.zs] / g.len), distKm, towers });
      set("task", tv, `rp-status ${tc}`);
      set("clock", clock(tt));
      set("dist", `${f(distKm, 2)} / ${f(p.distance)} km`);
      set("air", `${f(dr.V)} m/s`);
      set("ground", `${f(dr.vg)} m/s`, dr.vg <= 0 ? "bad-val" : "");
      set("power", dr.stuck ? "–" : `${f(dr.P, 0)} W`);
      const E = dr.stuck ? 0 : (dr.P * tt) / 1000;
      set("energy", dr.stuck ? "–" : `${f(E, E < 100 ? 1 : 0)} kJ`);
      const left = dr.stuck ? 1 : Math.max(0, 1 - E / rp.d.battery_kJ);
      set("batt", `${f(100 * left, 0)}% of ${f(rp.d.battery_kJ, 0)} kJ`, left < 0.15 ? "bad-val" : "");
      view.battery.style.transform = `scaleX(${left})`;
      view.battery.style.backgroundColor = left > 0.5 ? "#30b557" : left > 0.2 ? "#ed9a15" : "#df4238";
      const R = dr.stuck ? 1 : Math.exp(-dr.lam * tt);
      set("rel", percent(R, 2), R < p.rmin ? "bad-val" : "");
      set("deliv", dr.arrive != null && rp.t > 0 ? (rp.t >= dr.arrive ? `${f(dr.arrive / 60)} min` : "on the way") : "–");
    });
    const tick = rp.end ? Math.round((1000 * rp.t) / rp.end) : 0;
    if (!visibleOnly || +timeline.value !== tick) {
      timeline.value = tick;
      window.fillRange(timeline);
    }
    const now = clock(rp.t), end = clock(rp.end);
    write(clockLabel, `${now} / ${end}`);
    attribute(timeline, "aria-valuetext", `${now} of ${end}`);
  }

  /* ---------- playback ---------- */
  function frame(ts) {
    if (!rp.playing) return;
    if (rp.last != null) rp.t += ((ts - rp.last) / 1000) * +el("rpSpeed").value;
    rp.last = ts;
    if (rp.t >= rp.end) { rp.t = rp.end; draw(); pause(); return; }
    draw(true);
    rp.frame = requestAnimationFrame(frame);
  }
  function play() {
    if (!rp.d || !rp.d.ok) return;
    if (rp.t >= rp.end) rp.t = 0;
    rp.playing = true; rp.last = null; el("rpPlay").textContent = "Pause";
    el("rpPlay").classList.add("playing");
    el("rpPanels").classList.add("playing");
    rp.frame = requestAnimationFrame(frame);
  }
  function pause() {
    if (!rp.playing) return;
    cancelAnimationFrame(rp.frame);
    rp.playing = false;
    el("rpPlay").textContent = "Play";
    el("rpPlay").classList.remove("playing");
    el("rpPanels").classList.remove("playing");
  }
  el("rpPlay").onclick = () => {
    if (rp.playing) { pause(); draw(); }
    else play();
  };
  el("rpRestart").onclick = () => { rp.t = 0; draw(); };
  timeline.addEventListener("input", (e) => { pause(); rp.t = (+e.target.value / 1000) * rp.end; draw(); });
  function refreshComparison() {
    const vb = el("rpVb"), speed = `${f(+vb.value)} m/s`;
    el("rpVbOut").textContent = speed;
    vb.setAttribute("aria-valuetext", speed);
    window.fillRange(vb);
    if (rp.d) rebuild();
  }
  el("rpVb").addEventListener("input", refreshComparison);

  /* called by app.js every time the planner gets a new result */
  window.updateReplay = (d) => {
    rp.d = d;
    const vb = el("rpVb"), vmax = Math.floor(state.p.vmax * 2) / 2;
    vb.max = vmax;
    if (+vb.value > vmax) vb.value = vmax;
    refreshComparison();
  };
})();
