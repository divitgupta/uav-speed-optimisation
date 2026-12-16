/* Shared mission analysis. The two solvers run on demand. The much smaller
   reliability report follows the active planner result while its tab is open. */
(() => {
  const jobs = new Map();
  window.cancelStudy = panelId => {
    jobs.get(panelId)?.abort();
    jobs.delete(panelId);
    $(panelId).setAttribute("aria-busy", "false");
  };
  window.runStudy = async (panelId, url, body) => {
    window.cancelStudy(panelId);
    const controller = new AbortController();
    jobs.set(panelId, controller);
    $(panelId).setAttribute("aria-busy", "true");
    try {
      const data = await request(url, body, controller.signal);
      return controller.signal.aborted ? null : data;
    } catch (error) {
      if (controller.signal.aborted) return null;
      if (error instanceof TypeError) throw new Error("Couldn’t reach the model. Check the connection and try again.");
      throw error;
    } finally {
      if (jobs.get(panelId) === controller) {
        jobs.delete(panelId);
        $(panelId).setAttribute("aria-busy", "false");
      }
    }
  };

  const tabs = [...document.querySelectorAll(".study-tabs button")];
  const risk = $("reliabilityStudy"), status = $("riskStatus"), speed = $("riskSpeed");
  const outcome = $("riskR").parentElement;
  outcome.classList.add("risk-outcome");
  outcome.insertAdjacentHTML("afterbegin", `<svg viewBox="0 0 56 56" aria-hidden="true">
    <circle cx="28" cy="28" r="24"/>
    <circle class="risk-arc" cx="28" cy="28" r="24" pathLength="100" stroke-dasharray="100"/>
    <g transform="rotate(90 28 28) translate(16 16)" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
      <path d="M12 2 20 5v6c0 5-3 8-8 11-5-3-8-6-8-11V5z"/>
      <path class="risk-met" d="m8.5 12 2.3 2.3 4.8-5"/>
      <path class="risk-below" d="M12 7v5m0 4v.1"/>
    </g>
  </svg>`);
  let result, params;
  function selectPanel(panelId) {
    for (const tab of tabs) {
      const id = tab.getAttribute("aria-controls"), selected = id === panelId;
      tab.tabIndex = selected ? 0 : -1;
      tab.setAttribute("aria-selected", String(selected));
      $(id).hidden = !selected;
    }
    if (!risk.hidden && $("riskResults").hidden && !jobs.has(risk.id)) assess();
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => selectPanel(tab.getAttribute("aria-controls"));
    tab.onkeydown = event => {
      const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next == null) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      target.focus({ preventScroll: true });
      target.click();
    };
  });
  document.querySelectorAll("[data-study]").forEach(link => {
    link.onclick = () => selectPanel(link.dataset.study);
  });

  function clearRisk(message = "") {
    window.cancelStudy(risk.id);
    $("riskResults").hidden = true;
    $("checkRisk").disabled = false;
    status.classList.remove("study-error");
    status.textContent = message;
  }

  window.addEventListener("plannerchange", event => {
    params = event.detail.params;
    result = undefined;
    $("studyPanels").inert = false;
    const subsystem = params.rel_model === "subsystem";
    const description = subsystem
      ? "Only the power plant and airframe have higher failure rates at higher speeds."
      : "Higher speed increases the failure rate of all six subsystems.";
    $("studyContext").textContent = [
      SHORT[state.cat], fmt(params.distance) + " km", params.altitude.toLocaleString() + " m altitude",
      params.temp + " °C", percent(params.soh) + " battery health"
    ].join(" · ");
    $("riskModel").value = params.rel_model;
    $("relExplanation").textContent = description;
    $("riskExplanation").textContent = description + " This setting also updates the mission planner.";
    $("stressShare").textContent = subsystem
      ? "The power plant and airframe account for 42.04% of the base rate. Only that share changes with speed."
      : "Speed affects the full failure rate in the uniform model.";
    $("stressFactor").textContent = subsystem ? "0.4204" : "1";
    speed.max = params.vmax;
    clearRisk("Updating the mission…");
  });
  window.addEventListener("missionchange", event => {
    result = event.detail.data;
    if (!result) {
      clearRisk("The model is unavailable. Retry from the mission planner.");
      return;
    }
    if (speed.disabled) speed.value = result.ok ? result.v_star : params.vmax;
    if (!risk.hidden) assess();
  });
  $("riskModel").onchange = event => {
    $("relModel").value = event.target.value;
    $("relModel").dispatchEvent(new Event("change"));
  };
  $("riskMode").onchange = event => {
    const custom = event.target.value === "custom";
    speed.disabled = $("customRisk").hidden = !custom;
    speed.value = result?.ok ? result.v_star : params.vmax;
    clearRisk(custom ? "Choose a speed and check reliability to see the breakdown." : "");
    if (custom) {
      speed.focus();
      speed.select();
    } else assess();
  };
  speed.oninput = () => clearRisk("Check reliability to update the breakdown.");
  $("riskForm").onsubmit = event => { event.preventDefault(); assess(); };

  async function assess() {
    if (!params || result === undefined) return;
    if (result === null) return clearRisk("The model is unavailable. Retry from the mission planner.");
    if (speed.disabled && !result.ok) {
      return clearRisk("There’s no feasible recommendation. Choose a custom speed to explore reliability separately.");
    }
    if (!$("riskForm").reportValidity()) return;
    const V = speed.disabled ? result.v_star : speed.valueAsNumber;
    clearRisk("Calculating subsystem risks…");
    $("checkRisk").disabled = true;
    try {
      const data = await window.runStudy(risk.id, "/api/reliability", { ...params, V });
      if (!data) return;
      showRisk(data);
    } catch (error) {
      status.classList.add("study-error");
      status.textContent = error.message;
    } finally {
      if (!jobs.has(risk.id)) $("checkRisk").disabled = false;
    }
  }

  function showRisk(data) {
    $("riskV").textContent = +fmt(data.V, 3) + " m/s";
    $("riskR").textContent = percent(data.R, 3);
    $("riskTarget").textContent = percent(params.rmin, 3);
    $("riskR").className = data.R >= params.rmin ? "good" : "bad";
    outcome.querySelector("svg").classList.toggle("good", data.R >= params.rmin);
    outcome.querySelector("svg").classList.toggle("bad", data.R < params.rmin);
    outcome.querySelector(".risk-arc").setAttribute("stroke-dashoffset", 100 * (1 - data.R));
    status.textContent = (data.R >= params.rmin ? "Meets" : "Below") + " the reliability target." +
      (speed.disabled ? "" : " This check excludes the battery limit.");
    const peak = Math.max(...data.subsystems.map(part => part.p_fail));
    const rows = data.subsystems.map(part => {
      const row = document.createElement("div");
      row.className = "risk-row";
      row.innerHTML = '<div><b></b><small></small></div><span class="risk-bar" aria-hidden="true"><i></i></span><strong></strong>';
      row.querySelector("b").textContent = part.subsystem;
      const sensitivity = part.speed_sensitive ? "Speed-sensitive" : "Base rate only";
      row.querySelector("small").textContent = percent(part.share, 2) + " base share · " + fmt(part.lambda_per_h, 5) + "/h";
      row.querySelector("i").style.width = peak ? percent(part.p_fail / peak, 2) : "0%";
      row.querySelector("strong").textContent = percent(part.p_fail, 3);
      row.classList.toggle("sensitive", part.speed_sensitive);
      row.title = sensitivity;
      const label = document.createElement("span");
      label.className = "visually-hidden";
      label.textContent = sensitivity;
      row.append(label);
      return row;
    });
    $("riskBars").replaceChildren(...rows);
    $("riskSource").textContent = "Bars are relative to the highest risk. Failure rates are illustrative. Subsystem shares from " + data.source + ".";
    $("riskResults").hidden = false;
  }
})();
