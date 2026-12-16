/* Category browsing is independent of the active flight until the user
   explicitly chooses "Plan with this category". */
const renderBenchmark = (() => {
  const table = $("bm"), category = $("bmCategory"), search = $("aircraftSearch");
  const columns = [
    ["Company", "Company", ""], ["Airframe", "Airframe", ""],
    ["MTOW / TOW (kg)", "Mass", "kg"], ["Max payload (kg)", "Payload", "kg"],
    ["Max flight time (min)", "Flight time", "min"], ["Max speed (m/s)", "Max speed", "m/s"],
    ["Wind resistance (m/s)", "Wind", "m/s"], ["IP rating", "IP rating", ""],
    ["Robustness score (/100)", "Robustness", "/100"], ["Source link", "Source", ""]
  ];
  const order = $("fleetOrder"), more = $("fleetMore"), artwork = $("fleetDrone");
  const compact = matchMedia("(max-width: 740px)");
  const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  let sortIndex = -1, direction = 1;
  const headers = table.tHead.insertRow();
  columns.forEach(([, label, unit], i) => {
    const th = document.createElement("th");
    th.scope = "col";
    if (i === columns.length - 1) {
      th.textContent = label;
    } else {
      for (const [dir, symbol] of [[1, "↑"], [-1, "↓"]]) {
        order.add(new Option(label + " " + symbol, i + "/" + dir));
      }
      const button = document.createElement("button");
      button.type = "button";
      button.title = "Sort by " + label.toLowerCase();
      button.innerHTML = `<span>${label}${unit ? ` <small>${unit}</small>` : ""}</span>
        <svg viewBox="0 0 12 18" aria-hidden="true"><path d="m2 7 4-4 4 4"/><path d="m2 11 4 4 4-4"/></svg>`;
      button.onclick = () => {
        direction = i === sortIndex ? -direction : 1;
        sortIndex = i;
        order.value = i + "/" + direction;
        renderRows();
      };
      th.append(button);
    }
    headers.append(th);
  });

  // Keep one set of data for both table and compact list layouts.
  order.onchange = () => {
    [sortIndex, direction] = order.value ? order.value.split("/").map(Number) : [-1, 1];
    renderRows();
  };
  function expand(expanded) {
    const size = table.tBodies[0].rows.length;
    more.hidden = size <= (compact.matches ? 2 : 5);
    table.classList.toggle("expanded", expanded);
    more.setAttribute("aria-expanded", String(expanded));
    more.textContent = expanded ? "Show fewer" : "Show all " + size + " aircraft";
  }
  more.onclick = () => {
    const wasExpanded = table.classList.contains("expanded");
    expand(!wasExpanded);
    if (wasExpanded) table.closest(".fleet-browser").scrollIntoView({block:"start"});
  };
  compact.addEventListener("change", () => expand(table.classList.contains("expanded")));
  function renderRows() {
    const k = category.value;
    if (!CATS?.[k]) return;
    const query = search.value.trim().toLowerCase();
    const rows = CATS[k].companies.filter(row =>
      [row.Company, row["Flagship model"]].some(value => value?.toLowerCase().includes(query)));
    if (sortIndex >= 0) {
      const key = columns[sortIndex][0];
      rows.sort((a, b) => {
        const x = a[key], y = b[key];
        if (x == null || y == null) return Number(x == null) - Number(y == null);
        return direction * (typeof x === "number" && typeof y === "number" ? x - y : names.compare(x, y));
      });
    }
    [...headers.cells].forEach((cell, i) => {
      if (i === sortIndex) cell.setAttribute("aria-sort", direction > 0 ? "ascending" : "descending");
      else cell.removeAttribute("aria-sort");
    });
    table.tBodies[0].replaceChildren(...rows.map(item => {
      const row = document.createElement("tr");
      for (const [key, label, unit] of columns) {
        const cell = row.insertCell(), value = item[key];
        cell.dataset.label = label + (unit === "/100" ? " (out of 100)" : unit ? " (" + unit + ")" : "");
        cell.textContent = value == null ? "–" : typeof value === "number" ? +value.toFixed(2) : value;
        if (value == null) cell.classList.add("muted");
        if (key === "Company") {
          const model = document.createElement("span");
          model.textContent = item["Flagship model"] || "–";
          cell.append(model);
        } else if (key === "Source link") {
          cell.textContent = "–";
          if (value && /^https?:\/\//.test(value)) {
            const link = document.createElement("a");
            link.href = value;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.title = `Source for ${item.Company} · ${item["Flagship model"]} (new tab)`;
            link.setAttribute("aria-label", link.title);
            link.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M13 3h8v8M9 15 21 3"/></svg>';
            cell.replaceChildren(link);
          }
        } else if (key === "Robustness score (/100)" && value != null) {
          const meter = document.createElement("meter");
          meter.min = 0;
          meter.max = 100;
          meter.value = value;
          meter.setAttribute("aria-hidden", "true");
          cell.append(meter);
        }
      }
      return row;
    }));
    $("emptyFleet").hidden = !!rows.length;
    expand(false);
    table.parentElement.scrollTop = 0;
  }
  search.oninput = renderRows;
  $("emptyFleet").querySelector("button").onclick = () => {
    search.value = "";
    renderRows();
    search.focus();
  };
  category.onchange = () => select(category.value);
  $("planCategory").onclick = event => {
    if (!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) && CATS?.[category.value]) {
      selectCat(category.value);
    }
  };

  const measures = [
    ["Median mass", "mass_kg", "kg", 2, '<path d="M6 8h12l3 13H3z"/><circle cx="12" cy="5" r="3"/>'],
    ["Median max speed", "v_max", "m/s", 1, '<path d="M4 18a10 10 0 1 1 16 0H4ZM12 13l5-6"/><circle cx="12" cy="13" r="1"/>'],
    ["Median flight time", "endurance_min", "min", 1, '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>'],
    ["Median robustness", "robustness", "/100", 1, '<path d="M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5zM9 12l2 2 4-4"/>']
  ];
  $("bmSummary").innerHTML = measures.map(([label, key, , , icon]) =>
    `<div><span><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${label}</span><b id="median-${key}"></b></div>`
  ).join("");

  artwork.addEventListener("load", () => {
    if (!chartMotion() || !artwork.animate) return;
    artwork.animate([{ opacity: .2, transform: "translateY(11px) scale(.96)" }, { opacity: 1, transform: "none" }],
      { id: "uav-reveal", duration: 450, easing: "cubic-bezier(.2,.7,.26,1)" });
  });

  function select(k) {
    const { meta, title } = CATS[k];
    category.value = k;
    $("fleetTitle").textContent = title;
    $("fleetCount").textContent = `${meta.n_companies} companies · ${meta.n_multirotor} free-flight multirotors`;
    artwork.src = `/static/fleet/${k}.webp`;
    $("planCategory").setAttribute("aria-label", "Plan a mission with " + title);
    for (const [, key, unit, digits] of measures) {
      setReading("median-" + key, fmt(meta[key], digits) + (unit === "/100" ? "" : " ") + unit);
    }
    sortIndex = -1;
    order.value = "";
    search.value = "";
    table.parentElement.scrollLeft = 0;
    renderRows();
  }
  return select;
})();
