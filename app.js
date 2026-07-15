/* Watch Rate — log a watch's offset from true time, get its rate in s/day and s/month.
   No dependencies. Data lives in localStorage under "watchrate.v1". */
"use strict";

/* ---------- storage ---------- */

const STORE_KEY = "watchrate.v1";

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY));
    if (data && Array.isArray(data.watches)) return data;
  } catch (_) { /* corrupted store — start fresh */ }
  return { watches: [] };
}

function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

const state = load();

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
}

function getWatch(id) {
  return state.watches.find((w) => w.id === id);
}

/* ---------- rate math ---------- */

const DAY_MS = 86400000;
const MONTH_DAYS = 30.44;

/* Measurements since the last time the watch was re-set — only these lie on one drift line. */
function currentSegment(watch) {
  const ms = watch.measurements.slice().sort((a, b) => a.t - b.t);
  let start = 0;
  for (let i = 0; i < ms.length; i++) if (ms[i].newSegment) start = i;
  return ms.slice(start);
}

/* Least-squares slope of offset vs time over the current segment. */
function rateOf(watch) {
  const seg = currentSegment(watch);
  if (seg.length < 2) return null;
  const span = seg[seg.length - 1].t - seg[0].t;
  if (span <= 0) return null;
  const tMean = seg.reduce((s, m) => s + m.t, 0) / seg.length;
  const yMean = seg.reduce((s, m) => s + m.offsetSec, 0) / seg.length;
  let num = 0, den = 0;
  for (const m of seg) {
    num += (m.t - tMean) * (m.offsetSec - yMean);
    den += (m.t - tMean) * (m.t - tMean);
  }
  const perDay = (num / den) * DAY_MS;
  return { perDay, perMonth: perDay * MONTH_DAYS, spanMs: span, points: seg.length };
}

function specVerdict(watch, rate) {
  if (!watch.specSecPerMonth || !rate) return null;
  const spec = Math.abs(watch.specSecPerMonth);
  const actual = Math.abs(rate.perMonth);
  if (actual > spec) return { ok: false, text: `outside spec (±${spec} s/mo)` };
  if (actual < 0.05) return { ok: true, text: `spot on — spec is ±${spec} s/mo` };
  const ratio = spec / actual;
  if (ratio >= 1.5) return { ok: true, text: `${ratio.toFixed(1).replace(/\.0$/, "")}× better than spec (±${spec} s/mo)` };
  return { ok: true, text: `within spec (±${spec} s/mo)` };
}

/* ---------- formatting ---------- */

const pad2 = (n) => String(n).padStart(2, "0");

function fmtSigned(n, decimals) {
  const s = n.toFixed(decimals);
  return (n >= 0 && s[0] !== "-" ? "+" : "") + s;
}

function fmtPerMonth(n) {
  return fmtSigned(n, Math.abs(n) >= 10 ? 0 : 1);
}

function fmtDateTime(t) {
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    ", " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

function fmtAgo(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < DAY_MS / 1000) return Math.round(s / 3600) + "h ago";
  return Math.round(s / (DAY_MS / 1000)) + "d ago";
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function gainLoss(n) {
  return n > 0 ? "gaining" : n < 0 ? "losing" : "even";
}

/* ---------- router ---------- */

const app = document.getElementById("app");
let tickTimer = null;

function route() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  const hash = location.hash || "#/";
  let m;
  if ((m = hash.match(/^#\/watch\/([^/]+)$/)) && getWatch(m[1])) renderDetail(getWatch(m[1]));
  else if ((m = hash.match(/^#\/measure\/([^/]+)$/)) && getWatch(m[1])) renderMeasure(getWatch(m[1]));
  else renderList();
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", route);

/* ---------- list view ---------- */

function renderList() {
  const sorted = state.watches.slice().sort((a, b) => {
    const ra = rateOf(a), rb = rateOf(b);
    if (ra && rb) return Math.abs(ra.perMonth) - Math.abs(rb.perMonth);
    if (ra) return -1;
    if (rb) return 1;
    return 0;
  });

  const rows = sorted.map((w) => {
    const r = rateOf(w);
    const last = w.measurements.length
      ? Math.max(...w.measurements.map((m) => m.t)) : null;
    const v = specVerdict(w, r);
    let sub;
    if (!w.measurements.length) sub = "no measurements yet";
    else if (!r) sub = "measured once — measure again in a day or two";
    else sub = `${fmtSigned(r.perDay, 2)} s/day · ${gainLoss(r.perMonth)}` +
      (v ? ` · ${v.text}` : "") + ` · ${fmtAgo(last)}`;
    const rate = r
      ? `<span class="w-rate">${fmtPerMonth(r.perMonth)}<small> s/mo</small></span>`
      : `<span class="w-rate empty">—</span>`;
    return `<li><button type="button" class="watch-row" data-goto="#/watch/${w.id}">
      <span><span class="w-name">${esc(w.name)}</span><span class="w-sub">${sub}</span></span>
      ${rate}
    </button></li>`;
  }).join("");

  app.innerHTML = `
    ${state.watches.length
      ? `<ul class="watch-list">${rows}</ul>`
      : `<p class="empty-state">No watches yet. Add one below, then measure it today and again in a few days — two measurements make a rate.</p>`}
    <details class="add-wrap" ${state.watches.length ? "" : "open"}>
      <summary>Add watch</summary>
      <form class="add-form" id="add-form">
        <div class="field">
          <label class="label" for="add-name">Name</label>
          <input type="text" id="add-name" placeholder="Casio F-91W" required maxlength="60" autocomplete="off">
        </div>
        <div class="field">
          <label class="label" for="add-spec">Factory spec, ± sec/month (optional)</label>
          <input type="number" id="add-spec" placeholder="30" min="0" step="any" inputmode="decimal">
        </div>
        <button type="submit" class="btn">Add</button>
      </form>
    </details>`;

  app.querySelectorAll("[data-goto]").forEach((el) =>
    el.addEventListener("click", () => { location.hash = el.dataset.goto; }));

  document.getElementById("add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("add-name").value.trim();
    if (!name) return;
    const spec = parseFloat(document.getElementById("add-spec").value);
    const w = { id: uid(), name, measurements: [] };
    if (spec > 0) w.specSecPerMonth = spec;
    state.watches.push(w);
    save();
    location.hash = "#/watch/" + w.id;
  });
}

/* ---------- measure view ---------- */

function renderMeasure(watch) {
  app.innerHTML = `
    <a class="backlink" href="#/watch/${watch.id}">← ${esc(watch.name)}</a>
    <div class="lcd" id="clock-panel">
      <span class="label">This device · reference time</span>
      <div class="lcd-clock num" id="live-clock">--:--:--</div>
      <div class="lcd-date" id="live-date"></div>
    </div>
    <p class="measure-hint">Watch your watch. The moment its seconds hit <strong>:00</strong>, tap.</p>
    <button type="button" class="btn primary big" id="tap-btn">Tap at :00</button>
    <p class="note measure-note">Works for a watch within ±30 s of the correct time. Phones sync their clocks automatically, so this reading is good to a fraction of a second.</p>
    <details class="manual">
      <summary>Enter offset manually instead</summary>
      <form id="manual-form">
        <div class="field">
          <label class="label" for="manual-offset">Watch minus true time, seconds (+ fast / − slow)</label>
          <input type="number" id="manual-offset" step="0.1" placeholder="+2.5" inputmode="decimal" required>
        </div>
        <label class="check"><input type="checkbox" id="manual-reset">I re-set this watch since the last measurement</label>
        <button type="submit" class="btn">Save measurement</button>
      </form>
    </details>
    <div id="tap-result" hidden></div>`;

  const clockEl = document.getElementById("live-clock");
  const dateEl = document.getElementById("live-date");
  const tick = () => {
    const d = new Date();
    clockEl.textContent = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    dateEl.textContent = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  };
  tick();
  tickTimer = setInterval(tick, 100);

  document.getElementById("tap-btn").addEventListener("click", () => {
    const now = Date.now();
    const watchTime = Math.round(now / 60000) * 60000; // the :00 the watch showed
    const offsetSec = (watchTime - now) / 1000;
    showTapResult(watch, now, offsetSec);
  });

  document.getElementById("manual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = parseFloat(document.getElementById("manual-offset").value);
    if (!isFinite(v)) return;
    saveMeasurement(watch, Date.now(), v, document.getElementById("manual-reset").checked);
  });
}

function showTapResult(watch, t, offsetSec) {
  const box = document.getElementById("tap-result");
  const desc = offsetSec > 0 ? "watch is fast" : offsetSec < 0 ? "watch is slow" : "dead on";
  box.hidden = false;
  box.innerHTML = `
    <div class="lcd result-offset section">
      <span class="label">Measured offset</span>
      <div class="lcd-big">${fmtSigned(offsetSec, 1)}<small>s · ${desc}</small></div>
    </div>
    <label class="check"><input type="checkbox" id="tap-reset">I re-set this watch since the last measurement</label>
    <div class="row-2">
      <button type="button" class="btn" id="tap-retry">Retry</button>
      <button type="button" class="btn primary" id="tap-save">Save</button>
    </div>`;
  box.scrollIntoView({ block: "nearest" });
  document.getElementById("tap-retry").addEventListener("click", () => { box.hidden = true; box.innerHTML = ""; });
  document.getElementById("tap-save").addEventListener("click", () => {
    saveMeasurement(watch, t, offsetSec, document.getElementById("tap-reset").checked);
  });
}

function saveMeasurement(watch, t, offsetSec, newSegment) {
  const m = { t, offsetSec: Math.round(offsetSec * 10) / 10 };
  if (newSegment) m.newSegment = true;
  watch.measurements.push(m);
  save();
  location.hash = "#/watch/" + watch.id;
}

/* ---------- detail view ---------- */

function renderDetail(watch) {
  const r = rateOf(watch);
  const v = specVerdict(watch, r);
  const seg = currentSegment(watch);
  const ms = watch.measurements.slice().sort((a, b) => b.t - a.t);

  let ratePanel;
  if (r) {
    const early = r.spanMs < DAY_MS ? " · early estimate" : "";
    ratePanel = `
      <span class="label">Rate · ${gainLoss(r.perMonth)}</span>
      <div class="lcd-big">${fmtPerMonth(r.perMonth)}<small>s/mo</small></div>
      <div class="lcd-sub">${fmtSigned(r.perDay, 2)} s/day · ${r.points} measurements over ${fmtSpan(r.spanMs)}${early}</div>
      ${v ? `<div class="verdict ${v.ok ? "good" : "bad"}">${v.text}</div>` : ""}`;
  } else {
    ratePanel = `
      <span class="label">Rate</span>
      <div class="lcd-sub">${watch.measurements.length ? "Measure again in a day or two — two points make a rate." : "No measurements yet."}</div>`;
  }

  const history = ms.map((m) => `
    <li data-t="${m.t}">
      <span class="h-date">${fmtDateTime(m.t)}</span>
      ${m.newSegment ? `<span class="h-tag">re-set</span>` : ""}
      <span class="h-offset">${fmtSigned(m.offsetSec, 1)} s</span>
      <button type="button" class="h-del" title="Delete measurement" aria-label="Delete measurement">×</button>
    </li>`).join("");

  app.innerHTML = `
    <a class="backlink" href="#/">← All watches</a>
    <h2 class="view-title">${esc(watch.name)}${watch.specSecPerMonth ? `<span class="spec-tag num">spec ±${watch.specSecPerMonth} s/mo</span>` : ""}</h2>
    <div class="lcd">${ratePanel}</div>
    <div class="section">
      <button type="button" class="btn primary big" id="go-measure">Measure</button>
    </div>
    ${seg.length >= 2 ? `
    <div class="section">
      <span class="label">Drift · offset in seconds${seg.length < watch.measurements.length ? " · since last re-set" : ""}</span>
      <div class="chart-wrap" id="chart"></div>
    </div>` : ""}
    ${ms.length ? `
    <div class="section">
      <span class="label">History</span>
      <ul class="history" id="history">${history}</ul>
    </div>` : ""}
    <div class="section">
      <button type="button" class="linklike" id="edit-toggle">Edit name / spec</button>
      <form class="edit-form section" id="edit-form" hidden>
        <div class="field">
          <label class="label" for="edit-name">Name</label>
          <input type="text" id="edit-name" value="${esc(watch.name)}" required maxlength="60">
        </div>
        <div class="field">
          <label class="label" for="edit-spec">Factory spec, ± sec/month (blank for none)</label>
          <input type="number" id="edit-spec" value="${watch.specSecPerMonth || ""}" min="0" step="any" inputmode="decimal">
        </div>
        <button type="submit" class="btn">Save</button>
      </form>
    </div>
    <div class="danger-zone">
      <button type="button" class="linklike danger" id="delete-watch">Delete this watch</button>
    </div>`;

  document.getElementById("go-measure").addEventListener("click", () => {
    location.hash = "#/measure/" + watch.id;
  });

  const editForm = document.getElementById("edit-form");
  document.getElementById("edit-toggle").addEventListener("click", () => {
    editForm.hidden = !editForm.hidden;
  });
  editForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("edit-name").value.trim();
    if (name) watch.name = name;
    const spec = parseFloat(document.getElementById("edit-spec").value);
    if (spec > 0) watch.specSecPerMonth = spec; else delete watch.specSecPerMonth;
    save();
    renderDetail(watch);
  });

  const historyEl = document.getElementById("history");
  if (historyEl) historyEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".h-del");
    if (!btn) return;
    const t = Number(btn.closest("li").dataset.t);
    const m = watch.measurements.find((x) => x.t === t);
    if (m && confirm(`Delete the ${fmtDateTime(t)} measurement (${fmtSigned(m.offsetSec, 1)} s)?`)) {
      watch.measurements = watch.measurements.filter((x) => x.t !== t);
      save();
      renderDetail(watch);
    }
  });

  document.getElementById("delete-watch").addEventListener("click", () => {
    if (confirm(`Delete “${watch.name}” and its ${watch.measurements.length} measurements?`)) {
      state.watches = state.watches.filter((w) => w.id !== watch.id);
      save();
      location.hash = "#/";
    }
  });

  if (seg.length >= 2) drawChart(document.getElementById("chart"), seg);
}

function fmtSpan(ms) {
  const d = ms / DAY_MS;
  if (d >= 1.5) return Math.round(d) + " days";
  if (d >= 0.9) return "1 day";
  return Math.max(1, Math.round(ms / 3600000)) + " h";
}

/* ---------- drift chart (inline SVG, single series) ---------- */

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

function drawChart(wrap, seg) {
  wrap.innerHTML = "";
  const W = Math.max(280, wrap.clientWidth || 320);
  const H = 150;
  const pad = { l: 46, r: 14, t: 14, b: 24 };

  const t0 = seg[0].t, t1 = seg[seg.length - 1].t;
  const ys = seg.map((m) => m.offsetSec);
  let yMin = Math.min(...ys), yMax = Math.max(...ys);
  if (yMax - yMin < 1) { const mid = (yMax + yMin) / 2; yMin = mid - 0.5; yMax = mid + 0.5; }
  const yPad = (yMax - yMin) * 0.12;
  yMin -= yPad; yMax += yPad;

  const x = (t) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * (H - pad.t - pad.b);

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
    "aria-label": "Offset over time; values listed in the history below" });

  const cs = getComputedStyle(document.documentElement);
  const cInk = cs.getPropertyValue("--lcd-ink").trim();
  const cInk2 = cs.getPropertyValue("--lcd-ink-2").trim();
  const cGrid = cs.getPropertyValue("--lcd-deep").trim();
  const cPanel = cs.getPropertyValue("--lcd").trim();

  // LCD panel background
  svg.appendChild(svgEl("rect", { x: 0, y: 0, width: W, height: H, rx: 3, fill: cPanel, stroke: cGrid, "stroke-width": 1 }));

  // zero hairline, when zero is in view; label it only when it clears the extent labels
  if (yMin < 0 && yMax > 0) {
    svg.appendChild(svgEl("line", { x1: pad.l, x2: W - pad.r, y1: y(0), y2: y(0), stroke: cGrid, "stroke-width": 1 }));
    const range = yMax - yMin;
    if (Math.abs(0 - (yMin + yPad)) > range * 0.08 && Math.abs((yMax - yPad) - 0) > range * 0.08) {
      svg.appendChild(text(pad.l - 6, y(0), "0", cInk2, "end"));
    }
  }

  // y extent labels
  svg.appendChild(text(pad.l - 6, y(yMax - yPad), fmtSigned(yMax - yPad, 1), cInk2, "end"));
  svg.appendChild(text(pad.l - 6, y(yMin + yPad), fmtSigned(yMin + yPad, 1), cInk2, "end"));

  // x range labels
  const xLabel = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  svg.appendChild(text(pad.l, H - 8, xLabel(t0), cInk2, "start"));
  svg.appendChild(text(W - pad.r, H - 8, xLabel(t1), cInk2, "end"));

  // the drift line: 2px, round joins
  const d = seg.map((m, i) => (i ? "L" : "M") + x(m.t).toFixed(1) + " " + y(m.offsetSec).toFixed(1)).join(" ");
  svg.appendChild(svgEl("path", { d, fill: "none", stroke: cInk, "stroke-width": 2,
    "stroke-linecap": "round", "stroke-linejoin": "round" }));

  // markers: r4 dots with a 2px panel-colored ring
  for (const m of seg) {
    svg.appendChild(svgEl("circle", { cx: x(m.t), cy: y(m.offsetSec), r: 4, fill: cInk, stroke: cPanel, "stroke-width": 2 }));
  }

  // hover ring + tooltip
  const hover = svgEl("circle", { r: 6, fill: "none", stroke: cInk, "stroke-width": 1.5, visibility: "hidden" });
  svg.appendChild(hover);
  const tip = document.createElement("div");
  tip.className = "chart-tip";
  wrap.appendChild(svg);
  wrap.appendChild(tip);

  function onMove(ev) {
    const rect = svg.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * W;
    let best = seg[0], bd = Infinity;
    for (const m of seg) {
      const dd = Math.abs(x(m.t) - px);
      if (dd < bd) { bd = dd; best = m; }
    }
    hover.setAttribute("cx", x(best.t));
    hover.setAttribute("cy", y(best.offsetSec));
    hover.setAttribute("visibility", "visible");
    tip.textContent = `${fmtDateTime(best.t)} · ${fmtSigned(best.offsetSec, 1)} s`;
    tip.style.display = "block";
    tip.style.left = (x(best.t) / W) * rect.width + "px";
    tip.style.top = (y(best.offsetSec) / H) * rect.height + "px";
  }
  function onLeave() {
    hover.setAttribute("visibility", "hidden");
    tip.style.display = "none";
  }
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerdown", onMove);
  svg.addEventListener("pointerleave", onLeave);

  function text(tx, ty, str, fill, anchor) {
    const el = svgEl("text", { x: tx, y: ty + 3.5, fill, "text-anchor": anchor,
      "font-size": 10.5, "font-family": "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" });
    el.textContent = str;
    return el;
  }
}

/* redraw the chart on resize so hairlines stay crisp */
let resizeT = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    const m = (location.hash || "").match(/^#\/watch\/([^/]+)$/);
    if (m && getWatch(m[1]) && document.getElementById("chart")) renderDetail(getWatch(m[1]));
  }, 150);
});

/* ---------- export / import ---------- */

document.getElementById("export-btn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "watch-rate-backup-" + new Date().toISOString().slice(0, 10) + ".json";
  a.click();
  URL.revokeObjectURL(a.href);
});

const importFile = document.getElementById("import-file");
document.getElementById("import-btn").addEventListener("click", () => importFile.click());
importFile.addEventListener("change", () => {
  const file = importFile.files[0];
  importFile.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try { data = JSON.parse(reader.result); } catch (_) { alert("That file isn’t valid JSON."); return; }
    if (!data || !Array.isArray(data.watches) || !data.watches.every((w) => w && typeof w.name === "string" && Array.isArray(w.measurements))) {
      alert("That file doesn’t look like a Watch Rate backup.");
      return;
    }
    const n = data.watches.length;
    if (!confirm(`Replace current data with this backup (${n} ${n === 1 ? "watch" : "watches"})?`)) return;
    state.watches = data.watches;
    save();
    location.hash = "#/";
    route();
  };
  reader.readAsText(file);
});

/* ---------- go ---------- */

route();
