/* Keep the interactive preview independent of the optimiser and its fallback. */
(() => {
  const advanced = $("advancedSettings");
  function showAdvanced(open) {
    $("flightSettings").hidden = open;
    advanced.hidden = !open;
    const button = open ? $("backToSettings") : $("openAdvanced");
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: "nearest" });
  }
  $("openAdvanced").onclick = () => showAdvanced(true);
  $("backToSettings").onclick = () => showAdvanced(false);
  advanced.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented) showAdvanced(false);
  });

  const preview = $("plannerDrone");
  const motion = $("plannerMotion");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  function syncMotion() {
    motion.hidden = reduced.matches;
    motion.title = $("motionToggle").title;
    motion.setAttribute("aria-label", motion.title);
  }
  syncMotion();
  window.addEventListener("motionchange", syncMotion);
  motion.onclick = () => $("motionToggle").click();
  function resetView() { window.dispatchEvent(new Event("drone-reset")); }
  $("reset").addEventListener("click", resetView);
  $("resetView").onclick = resetView;

  // Show controls only while the renderer has a working WebGL context.
  new MutationObserver(() => {
    const ready = preview.dataset.ready === "true";
    document.querySelector(".model-tools").hidden = !ready;
    preview.tabIndex = ready ? 0 : -1;
    preview.setAttribute("aria-label", ready
      ? "3D drone. Drag or use the arrow keys to rotate. Press Home to reset."
      : "Drone preview");
  }).observe(preview, { attributeFilter: ["data-ready"] });

  if (!("IntersectionObserver" in window)) {
    $("metrics").classList.add("visible");
    return;
  }
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    import("./planner-drone.js").then(({ mountDrone }) => {
      mountDrone(preview, { params: state.p, categoryKey: state.cat, data: lastCharts?.data });
    }).catch(error => {
      // The poster and all planning controls also work on devices without WebGL.
      console.warn("Interactive preview unavailable.", error);
    });
  }, { rootMargin: "380px 0px" });
  observer.observe($("planner"));

  // Start the rings when the readings actually reach the screen.
  const revealGauges = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    $("metrics").classList.add("visible");
    revealGauges.disconnect();
  });
  revealGauges.observe($("metrics"));
})();
