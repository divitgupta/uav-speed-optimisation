/* The product film runs on its own at the top. Scrolling moves the camera
   through the opening shot and then brings in the two mission comparisons. */
(() => {
  const doc = document.documentElement;
  const id = (name) => document.getElementById(name);
  const story = id("showcase"), stage = id("screen");
  const shots = [...stage.querySelectorAll(".shot")];
  const films = shots.map(shot => shot.querySelector("video"));
  const copy = shots.map(shot => shot.querySelector(".product-copy, .film-caption"));
  const chapters = [...stage.querySelectorAll(".chapters button")];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const toggle = id("motionToggle"), theme = id("themeToggle");
  const clamp = n => Math.min(1, Math.max(n, 0));
  const ease = (n, start, end) => {
    const p = clamp((n - start) / (end - start));
    return p * p * (3 - 2 * p);
  };
  let moving = !reduce.matches && !navigator.connection?.saveData;
  let active = -1, pendingFrame, visible = false, seekOrigin = null, scrubbing = false;
  let lastPosition = -1, previousFilm, pausedTime = 0;
  const scenes = ["Scroll to explore", "Next film", "Mission planner"];

  function updateTheme() {
    const dark = doc.dataset.theme === "dark";
    theme.title = dark ? "Switch to light theme" : "Switch to dark theme";
    theme.setAttribute("aria-label", theme.title);
    document.querySelector('meta[name="theme-color"]').content = dark ? "#000000" : "#ffffff";
    const orbit = films[0];
    if (orbit.hasAttribute("src")) {
      pausedTime = orbit.currentTime;
      orbit.pause();
      orbit.removeAttribute("src");
      orbit.load();
      previousFilm = null;
    }
    orbit.dataset.film = dark ? "orbit" : "daylight";
    orbit.poster = `/static/films/${orbit.dataset.film}.webp`;
  }
  theme.addEventListener("click", () => {
    doc.dataset.theme = doc.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("uav-theme", doc.dataset.theme); } catch {}
    updateTheme();
    window.dispatchEvent(new Event("themechange"));
    refresh();
  });
  function setMotion(value) {
    moving = value;
    doc.dataset.motion = moving ? "on" : "off";
    toggle.title = moving ? "Pause motion" : "Play motion";
    toggle.setAttribute("aria-label", toggle.title);
    if (!moving) document.getAnimations?.().filter(a => a.id === "uav-reveal").forEach(a => a.cancel());
    window.dispatchEvent(new Event("motionchange"));
    refresh();
  }
  toggle.addEventListener("click", () => setMotion(!moving));
  reduce.addEventListener("change", () => setMotion(!reduce.matches));

  function load(film) {
    if (film.hasAttribute("src")) return;
    film.muted = true;
    film.src = `/static/films/${film.dataset.film}.mp4`;
    if (film === films[0] && pausedTime) {
      film.addEventListener("loadedmetadata", () => {
        film.currentTime = pausedTime;
        pausedTime = 0;
      }, { once: true });
    }
  }
  function playOnly(film) {
    if (film === previousFilm) return;
    previousFilm?.pause();
    previousFilm = film;
    if (!film) return;
    load(film);
    film.play().catch(error => {
      // Autoplay policies may require a tap. Keep the poster and usable controls.
      if (previousFilm === film && error.name === "NotAllowedError") setMotion(false);
    });
  }

  function select(index) {
    if (active === index) return;
    active = index;
    stage.dataset.shot = index;
    shots.forEach((shot, i) => {
      shot.inert = i !== index;
      shot.setAttribute("aria-hidden", i !== index);
      if (i === index) chapters[i].setAttribute("aria-current", "step");
      else chapters[i].removeAttribute("aria-current");
    });
    id("exploreTitle").textContent = scenes[index];
    id("explore").setAttribute("aria-label", scenes[index]);
  }

  function paint(position) {
    const animate = moving && !reduce.matches;
    const first = animate ? ease(position, .05, .68) : Number(position >= .4);
    const second = animate ? ease(position, 1.09, 1.73) : Number(position >= 1.4);
    select(second >= .5 ? 2 : first >= .5 ? 1 : 0);
    // Keep the outgoing image solid underneath the incoming one for a true dissolve.
    shots[0].style.visibility = first === 1 ? "hidden" : "visible";
    shots[1].style.opacity = first;
    shots[2].style.opacity = second;
    copy[0].style.opacity = 1 - ease(first, 0, .56);
    copy[1].style.opacity = ease(first, .42, .96) * (1 - ease(second, 0, .56));
    copy[2].style.opacity = ease(second, .42, .96);
    if (animate) {
      copy[0].style.transform = `translateY(${-78 * first}px)`;
      films[0].style.transform = `translateY(${-14 * first}%) scale(${1 + 1.65 * first})`;
      copy[1].style.transform = `translateY(${(1 - first - second) * 96}px)`;
      copy[2].style.transform = `translateY(${(1 - second) * 96}px)`;
      films[1].style.transform = `scale(${1.15 - .15 * first + .22 * second})`;
      films[2].style.transform = `scale(${1.19 - .19 * second})`;
    } else {
      [...copy, ...films].forEach(el => el.style.removeProperty("transform"));
    }
  }

  function refresh() {
    pendingFrame = null;
    const rect = story.getBoundingClientRect();
    const navHeight = document.querySelector(".nav").offsetHeight;
    const distance = rect.height - stage.offsetHeight;
    const position = 2 * clamp((navHeight - rect.top) / distance);
    visible = rect.bottom > navHeight && rect.top < innerHeight && !document.hidden;
    if (position !== lastPosition) paint(position);
    lastPosition = position;
    if (!visible || !moving) {
      playOnly(null);
      return;
    }
    const orbit = films[0];
    scrubbing = active === 0 && !reduce.matches && position > .01 && orbit.readyState >= 1;
    if (scrubbing) {
      if (seekOrigin === null) seekOrigin = orbit.currentTime;
      // Short GOPs in the local product film allow seeking in either direction.
      const time = (seekOrigin + 4.6 * position) % orbit.duration;
      if (!orbit.seeking && Math.abs(orbit.currentTime - time) > .027) orbit.currentTime = time;
    } else {
      seekOrigin = null;
    }
    playOnly(active === 0 && scrubbing ? null : films[active]);
  }
  function scheduleRefresh() {
    if (!pendingFrame) pendingFrame = requestAnimationFrame(refresh);
  }
  function jump(index) {
    if (index === 3) {
      id("planner").scrollIntoView();
      return;
    }
    const start = story.getBoundingClientRect().top + scrollY - document.querySelector(".nav").offsetHeight;
    const target = start + (story.offsetHeight - stage.offsetHeight) * index / 2;
    window.scrollTo({ top: target, behavior: moving && !reduce.matches ? "smooth" : "instant" });
  }
  chapters.forEach((button, index) => button.addEventListener("click", () => jump(index)));
  id("explore").addEventListener("click", () => jump(active + 1));
  window.addEventListener("scroll", scheduleRefresh, { passive: true });
  window.addEventListener("resize", scheduleRefresh);
  document.addEventListener("visibilitychange", scheduleRefresh);
  window.addEventListener("pageshow", scheduleRefresh);
  window.addEventListener("motionchange", () => { lastPosition = -1; });
  films[0].addEventListener("seeked", () => { if (scrubbing && moving && visible) scheduleRefresh(); });

  // Every caption is derived from the current mission, including slower or
  // higher-energy cases and missions for which 10 m/s is not a valid baseline.
  window.addEventListener("missionchange", ({detail: {data, distance, category}}) => {
    const title = `${category} · ${distance.toFixed(1)} km`;
    const baseline = data?.baseline;
    const write = (name, figure, line, caption) => {
      id(name + "Figure").textContent = figure;
      id(name + "Text").textContent = line;
      id(name + "Caption").textContent = caption;
    };
    if (!data?.ok) {
      const caption = data ? "Try a shorter distance or adjust the flight conditions in the planner." : "Reconnect to the model in the mission planner.";
      write("energy", "Energy", "in flight.", caption);
      write("time", "Time", "in the air.", caption);
      shots[2].querySelector("a").href = "#planner";
      shots[2].querySelector("a").innerHTML = 'Open planner <span aria-hidden="true">›</span>';
      return;
    }
    shots[2].querySelector("a").href = "#replay";
    shots[2].querySelector("a").innerHTML = 'Compare flights <span aria-hidden="true">›</span>';
    const speed = data.v_star.toFixed(1);
    const saved = baseline?.energy_saved;
    const fails = baseline?.fails_on ? ` At 10 m/s the mission fails: ${FAILS_AT_10[baseline.fails_on]}.` : "";
    if (saved != null && Math.abs(saved) >= .005) {
      write("energy", Math.round(Math.abs(saved) * 100) + "%", saved > 0 ? "less energy." : "more energy.",
        `At ${speed} m/s, this ${distance} km flight uses ${data.E.toFixed(1)} kJ, compared with ${baseline.E.toFixed(1)} kJ at 10 m/s.${fails}`);
    } else {
      write("energy", data.E.toFixed(1) + " kJ", "for the flight.", `${title}. This mission uses ${data.energy_pct.toFixed(1)}% of the available battery at ${speed} m/s.`);
    }
    const minutes = baseline?.T - data.T;
    if (baseline?.time_saved != null && Math.abs(minutes) >= .05) {
      write("time", Math.abs(minutes).toFixed(1) + " min", minutes > 0 ? "sooner." : "later.",
        `The ${distance} km flight takes ${data.T.toFixed(1)} minutes at ${speed} m/s, compared with ${baseline.T.toFixed(1)} minutes at 10 m/s.${fails}`);
    } else {
      write("time", data.T.toFixed(1) + " min", "in the air.", `${title}. Estimated mission reliability is ${(100 * data.R).toFixed(2)}% at ${speed} m/s.`);
    }
  });

  // Only animate content that enters the viewport. Content stays fully visible
  // without animation support and when a section is opened via its anchor.
  function reveal(node, distance, delay, duration) {
    if (!moving || reduce.matches || !node.animate) return;
    node.animate([{ opacity: 0, transform: `translateY(${distance}px)` }, { opacity: 1, transform: "translateY(0)" }],
      { id: "uav-reveal", duration, delay, fill: "backwards", easing: "cubic-bezier(.2,.65,.25,1)" });
  }
  // Both directions are encoded in the same film, with 18 frames per
  // camera move at 30 fps. Play normally between stops, even on the way back.
  const detail = id("detailFilm"), formula = id("detailFormula");
  const topics = [...document.querySelectorAll(".model-topics details")];
  const step = 18 / 30, roundTrip = 2 * topics.length * step;
  let detailVisible = false, stopFrame, selected, move = 0;

  function showDetail() {
    const token = ++move;
    cancelAnimationFrame(stopFrame);
    detail.pause();
    if (!detailVisible || document.hidden) return;
    if (!detail.hasAttribute("src")) {
      detail.preload = "auto";
      load(detail);
    }
    if (detail.readyState < 1) return;
    const current = Math.min(detail.currentTime, roundTrip - detail.currentTime);
    const target = (selected + 1) * step;
    const distance = Math.abs(target - current);
    const reverse = current > target;
    const start = reverse ? roundTrip - current : current;
    const end = reverse ? roundTrip - target : target;
    function finish() {
      if (token !== move) return;
      detail.pause();
      if (Math.abs(detail.currentTime - end) > .016) detail.currentTime = end;
    }
    if (!moving || reduce.matches || distance < .04) {
      if (distance >= .016) finish();
      return;
    }
    if (Math.abs(detail.currentTime - start) > .016) detail.currentTime = start;
    detail.playbackRate = Math.max(1.25, distance / .72);
    function checkStop() {
      if (detail.currentTime >= end - .008 || detail.ended) finish();
      else stopFrame = requestAnimationFrame(checkStop);
    }
    detail.play().then(() => { if (token === move) checkStop(); }, finish);
  }
  function selectTopic() {
    const index = topics.findIndex(topic => topic.open);
    if (index === selected) return;
    selected = index;
    formula.hidden = index < 0;
    topics.forEach((topic, i) => { id(topic.dataset.formula).hidden = i !== index; });
    if (index >= 0) {
      formula.dataset.topic = topics[index].dataset.formula;
      if (detailVisible) {
        reveal(formula, 10, 35, 310);
        reveal(topics[index].querySelector("p"), 5, 0, 260);
      }
    }
    showDetail();
  }
  topics.forEach(topic => topic.addEventListener("toggle", () => {
    if (topic.open) topics.forEach(other => { if (other !== topic) other.open = false; });
    selectTopic();
  }));
  selectTopic();
  window.addEventListener("missionchange", ({ detail: { data } }) => {
    // The API returns energy in kJ and duration in minutes. E / T gives
    // average power, equal to propulsion power for this constant-speed flight.
    const values = data?.ok ? [
      Math.round(data.E * 1000 / (data.T * 60)) + " W",
      data.T.toFixed(1) + " min · " + data.E.toFixed(1) + " kJ",
      (100 * data.R).toFixed(2) + "%",
      data.v_star.toFixed(1) + " m/s"
    ] : null;
    ["powerValue", "flightValue", "reliabilityValue", "optimumValue"].forEach((name, i) => {
      id(name).textContent = values ? values[i] : data ? "No feasible speed" : "Unavailable";
    });
  });
  detail.addEventListener("loadedmetadata", showDetail, { once: true });
  window.addEventListener("motionchange", showDetail);
  document.addEventListener("visibilitychange", showDetail);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      detailVisible = entry.isIntersecting;
      showDetail();
    }).observe(detail);
  } else {
    detailVisible = true;
    showDetail();
  }

  updateTheme();
  setMotion(moving);
  if (active === 0 && visible) {
    [...copy[0].children].forEach((el, i) => reveal(el, 20, 50 * i, 720));
    reveal(id("orbit").parentElement, 42, 0, 1000);
  }
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        const group = entry.target.matches(".rp-panels, .two, .benchmark, .model-tour, .facts")
          ? [...entry.target.children] : [];
        if (group.length) group.forEach((el, i) => reveal(el, 22, i * 65, 640));
        else reveal(entry.target, 22, 0, 590);
      });
    }, { threshold: .06 });
    document.querySelectorAll(".section-head, .rp-panels, .two, .benchmark, .analysis, .model-tour, .facts").forEach(el => observer.observe(el));
  }
})();
