// Combine focus, visibility and periodic refreshes without delaying the first load.
export function pollVisible(load: () => Promise<void>, interval = 5000) {
  let running = false;
  let stopped = false;
  let last = -Infinity;
  let hidden = false;
  async function refresh() {
    const now = Date.now();
    if (stopped || running) return;
    if (document.hidden && now - last < 30000) { hidden = true; return; }
    if (!hidden && now - last < 500) return;
    hidden = document.hidden;
    last = now;
    running = true;
    try { await load(); } finally { running = false; }
  }
  const timer = window.setInterval(refresh, interval);
  window.addEventListener("focus", refresh);
  window.addEventListener("online", refresh);
  window.addEventListener("pageshow", refresh);
  document.addEventListener("visibilitychange", refresh);
  void refresh();
  return () => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("online", refresh);
    window.removeEventListener("pageshow", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}
