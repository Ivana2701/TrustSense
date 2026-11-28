// TrustSense dashboard. Everything is read from window.TS_DATA (PLAN.md section 4); nothing is hard-coded.
import {
  D, N, T, STEP_MS, sensors, devices, events, eventById, reportAt, reportByKey, findingsAt, sensorForEvent, sensorsOf, sensorByKey, deviceState, idxOf, parseT,
  VERDICTS, VERDICT_COLORS, VERDICT_ICONS, TRUST, TRUST_ICONS, MODE_COLORS, vNum, tNum, checkName, sentence, fmtT, fmtDay, pct, num, esc, short, mountBadges,
  icon, hydrateIcons, verdictTag, trustTag,
} from "./core.js";

const $ = (id) => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const NEXT_FALLBACK = ["No action needed.", "Keep watching.", "Send a technician to inspect.", "Act now."];
const nextStep = (v, t) => (D.next_steps && (D.next_steps[`${v}${t ? "u" : "t"}`] || D.next_steps[`${v}t`])) || NEXT_FALLBACK[v];
const NOT_CHECKED = `<span class="status dim">not checked</span>`;

const state = { i: 0, plain: false, sel: sensors[0], playing: false, speed: 3, win: 288, hover: -1, view: "orig" };

/* ---------------------------------------------------------------- derived data */
const alarmsTS = (D.alarms || []).map((a) => {
  const t = parseT(a.time), cands = sensorsOf(a.sensor);
  return { ...a, verdict: vNum(a.verdict), trust: a.trust == null ? null : tNum(a.trust), t, i: idxOf(t), s: cands.length ? sensorForEvent({ sensor: a.sensor, start: a.time, end: a.end }) : null, rep: a.report ? reportByKey[a.report] : null };
}).filter((a) => isFinite(a.t)).sort((a, b) => a.t - b.t);

// A plain dashboard alarms when its own (unchecked) verdict rises to INSPECT or ACT.
const alarmsPlain = [];
sensors.forEach((s) => {
  let prev = 0, lastAt = -1e9;
  for (let i = 0; i < N - 1; i++) {
    const v = Math.min(s.naive_verdict[i] || 0, s.naive_verdict[i + 1] || 0);   // two steps in a row, to skip flicker
    if (v >= 2 && v > prev && i - lastAt >= 6) {
      lastAt = i;
      alarmsPlain.push({ t: T[i], i, s, sensor: s.id, verdict: v, trust: null, title: `${s.label}: ${VERDICTS[v]}`, reason: `Unchecked reading ${num(s.values[i], 1)} ${s.unit} against expected ${num(s.expected[i], 1)} ${s.unit}.`, next_step: NEXT_FALLBACK[v] });
    }
    prev = v >= 2 ? Math.max(prev, v) : 0;
  }
});
alarmsPlain.sort((a, b) => a.t - b.t);

function momentFor(id) {
  const e = eventById(id); if (!e) return null;
  const s = sensorForEvent(e); let i = -1;
  if (id === "T6") {
    for (let k = e.a; k <= e.b; k++) if (s.trust[k] === 2 && s.verdict[k] >= 2 && s.naive_verdict[k] === 0) { i = k; break; }
    i = i < 0 ? Math.min(e.b, e.a + 9) : Math.min(e.b, i + 3);
  } else if (id === "T7") i = Math.round((e.a + e.b) / 2);
  else i = Math.min(e.b, e.a + 2);
  return { i, s, e };
}
// Demo moments: the pipeline's own list when present, else derived from the events.
const MOMENTS = {};
if (Array.isArray(D.moments) && D.moments.length) {
  D.moments.slice(0, 5).forEach((m, n) => {
    const s = sensorsOf(m.sensor)[0]; if (!s) return;
    MOMENTS[m.key || n + 1] = { i: m.i != null ? m.i : idxOf(m.time), s, label: String(m.label || "").split(":")[0] || `Moment ${n + 1}`, title: m.label || "" };
  });
} else {
  [["T6", "The swap"], ["T7", "The freeze"], ["J1", "The jump"]].forEach(([id, label], n) => { const m = momentFor(id); if (m) MOMENTS[n + 1] = { i: m.i, s: m.s, label, title: m.e.title }; });
}
// Stops for the previous / next event buttons: every injected case, in time order.
const STOPS = events.map((e) => ({ i: Math.min(e.b, e.a + 2), s: sensorForEvent(e) })).sort((a, b) => a.i - b.i);

/* ---------------------------------------------------------------- map: single-line diagram of the park */
const MAPW = 360, MAPH = 286, HALF = { inverter: 9, transformer: 13, met: 7 };
const assets = devices.filter((d) => d.kind !== "met"), mets = devices.filter((d) => d.kind === "met");
const ab = (() => {
  const src = assets.length ? assets : devices;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  src.forEach((d) => { x0 = Math.min(x0, d.x); x1 = Math.max(x1, d.x); y0 = Math.min(y0, d.y); y1 = Math.max(y1, d.y); });
  return { x0, y0, w: Math.max(1e-6, x1 - x0), h: Math.max(1e-6, y1 - y0), flat: y1 - y0 < 1e-6 };
})();
const mx = (x) => 44 + ((x - ab.x0) / ab.w) * 252;
const my = (y) => (ab.flat ? 164 : 118 + ((y - ab.y0) / ab.h) * 92);
function buildMap() {
  const svg = $("map"); svg.setAttribute("viewBox", `0 0 ${MAPW} ${MAPH}`);
  const tr = devices.find((d) => d.kind === "transformer");
  mets.forEach((d, n) => { d.px = clamp(mx(d.x), 20, MAPW - 120) + n * 0; d.py = 26; });
  assets.forEach((d) => { d.px = mx(d.x); d.py = my(d.y); d.up = ab.flat || d.py <= 164; });
  let h = "";
  if (tr) {
    assets.filter((d) => d.kind === "inverter").forEach((d) => { h += `<path class="cable" d="M${d.px} ${d.py}V${tr.py}H${tr.px}"/>`; });
    h += `<path class="cable" d="M${tr.px} ${tr.py}H${MAPW - 8}"/><path class="cable" d="M${MAPW - 8} ${tr.py - 6}v12M${MAPW - 13} ${tr.py - 4}v8"/><text x="${MAPW - 22}" y="${tr.py - 12}">Grid</text>`;
  }
  // PV strings feeding each inverter, on the side away from the collector bus
  assets.filter((d) => d.kind === "inverter").forEach((d) => {
    const y0 = d.up ? d.py - 48 : d.py + 15;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) h += `<rect class="pv" x="${d.px - 21 + c * 15}" y="${y0 + r * 9}" width="12" height="6"/>`;
  });
  devices.forEach((d, k) => {
    const hf = HALF[d.kind] || 9, met = d.kind === "met";
    const core = met ? `<path class="cable" d="M0 ${hf}v10"/><circle class="core" r="${hf}"/>`
      : `<rect class="core" x="${-hf}" y="${-hf}" width="${2 * hf}" height="${2 * hf}"/>${d.kind === "transformer" ? `<circle class="glyph" cx="-3.5" r="5"/><circle class="glyph" cx="3.5" r="5"/>` : ""}`;
    const lab = met ? `<text x="${hf + 8}" y="4" style="text-anchor:start">${esc(d.id)}</text>` : d.kind === "transformer" ? `<text y="${hf + 20}">${esc(d.id)}</text>` : `<text y="${d.up ? -54 : 62}">${esc(d.id)}</text>`;
    h += `<g class="node" data-k="${k}" transform="translate(${d.px} ${d.py})" tabindex="0" role="button" aria-label="${esc(d.id)}">
      <rect class="hit" x="-24" y="${met ? -16 : d.kind === "transformer" ? -22 : d.up ? -64 : -16}" width="${met ? 80 : 48}" height="${met ? 40 : d.kind === "transformer" ? 58 : 82}"/>
      <rect class="alert" x="${-hf - 4}" y="${-hf - 4}" width="${2 * hf + 8}" height="${2 * hf + 8}"/>
      <rect class="tr" x="${-hf - 7}" y="${-hf - 7}" width="${2 * hf + 14}" height="${2 * hf + 14}"/>${core}
      <rect class="sel" x="${-hf - 11}" y="${-hf - 11}" width="${2 * hf + 22}" height="${2 * hf + 22}"/>
      <path class="bang" transform="translate(${hf + 7} ${-hf - 7})" d="M0-6L6 0L0 6L-6 0Z"/>${lab}</g>`;
  });
  svg.innerHTML = h;
  svg.querySelectorAll(".node").forEach((n) => {
    const d = devices[+n.dataset.k];
    const pick = () => { const at = d.sensors.indexOf(state.sel); select(at >= 0 ? d.sensors[(at + 1) % d.sensors.length] : bestChannel(d)); };
    n.addEventListener("click", pick);
    n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(); } });
  });
  const mw = D.meta.site && D.meta.site.capacity_mw;
  $("map-sub").textContent = `${devices.length} devices · ${sensors.length} signals${mw ? ` · ${mw} MW` : ""}`;
}
function bestChannel(d) {
  let best = d.sensors[0], sc = -1;
  for (const s of d.sensors) { const v = (s.trust[state.i] || 0) * 2 + (s.verdict[state.i] || 0); if (v > sc) { sc = v; best = s; } }
  return best;
}
function paintMap() {
  $("map").querySelectorAll(".node").forEach((n) => {
    const d = devices[+n.dataset.k], st = deviceState(d, state.i, state.plain);
    const cls = `node v-${st.verdict} t-${st.trust}${st.verdict >= 2 ? " hot" : ""}${d === state.sel.device ? " is-sel" : ""}`;
    if (n.getAttribute("class") === cls) return;
    n.setAttribute("class", cls);
    n.setAttribute("aria-label", `${d.id}: ${VERDICTS[st.verdict]}${state.plain ? "" : ", " + TRUST[st.trust]}`);
  });
}

/* ---------------------------------------------------------------- signals table + readout */
const cur = (s) => ({ v: state.plain ? s.naive_verdict[state.i] : s.verdict[state.i], t: state.plain ? 0 : s.trust[state.i], r: state.plain ? s.naive_risk[state.i] : s.risk[state.i] });
const dec = (s) => (Math.abs(s.values[state.i]) >= 100 ? 0 : 1);
function buildSignals() {
  $("signals").innerHTML = `<thead><tr><th>Signal</th><th class="r">Value</th><th class="r" title="Measured minus expected by physics">Diff.</th><th>Trust</th></tr></thead><tbody>` +
    sensors.map((s) => `<tr data-key="${esc(s.key)}" tabindex="0" aria-selected="false"><td><span class="s-name"></span></td><td class="r s-val"></td><td class="r s-d"></td><td class="s-tr"></td></tr>`).join("") + `</tbody>`;
  const pick = (e) => { const tr = e.target.closest("tr[data-key]"); if (tr) select(sensorByKey[tr.dataset.key]); };
  $("signals").addEventListener("click", pick);
  $("signals").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(e); } });
}
function paintSignals() {
  $("signals").querySelectorAll("tr[data-key]").forEach((tr, k) => {
    const s = sensors[k], c = cur(s), dv = s.values[state.i] - s.expected[state.i];
    const key = `${c.v}|${c.t}|${state.plain}`;
    if (tr.dataset.st !== key) {
      tr.dataset.st = key;
      tr.cells[0].firstChild.className = `s-name v-${c.v}`;
      tr.cells[0].firstChild.innerHTML = `${icon(VERDICT_ICONS[c.v], 14)}${esc(s.label)}`;
      tr.cells[0].firstChild.title = VERDICTS[c.v];
      tr.cells[3].innerHTML = state.plain ? `<span class="dim">–</span>` : trustTag(c.t, "status-sm");
    }
    tr.cells[1].innerHTML = `${num(s.values[state.i], dec(s))} <span class="s-unit">${esc(s.unit)}</span>`;
    tr.cells[2].textContent = `${dv >= 0 ? "+" : "−"}${num(Math.abs(dv), dec(s))}`;
    tr.setAttribute("aria-selected", s === state.sel);
  });
}
function paintReadout() {
  const s = state.sel, i = state.i, c = cur(s), dv = s.values[i] - s.expected[i];
  $("h-signal").textContent = s.label;
  $("sel-chips").innerHTML = verdictTag(c.v) + (state.plain ? NOT_CHECKED : trustTag(c.t));
  $("readout").innerHTML = `<span class="big">${num(s.values[i], 1)}<small>${esc(s.unit)}</small></span>
    <span class="kv">Expected by physics<b>${num(s.expected[i], 1)} ${esc(s.unit)}</b></span>
    <span class="kv">Difference<b>${dv >= 0 ? "+" : "−"}${num(Math.abs(dv), 1)} ${esc(s.unit)}</b></span>
    <span class="kv">Risk score<b>${num(c.r, 2)}</b></span>`;
}

/* ---------------------------------------------------------------- chart */
const canvas = $("chart"), ctx = canvas.getContext("2d"), tip = $("tip");
const FONT = '12px "IBM Plex Sans", sans-serif', FONT_B = '600 12px "IBM Plex Sans", sans-serif';
let CW = 0, CH = 0, geom = null, hatch = null;
function sizeChart() {
  const r = canvas.parentElement.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  CW = Math.max(100, r.width); CH = Math.max(100, r.height);
  canvas.width = Math.round(CW * dpr); canvas.height = Math.round(CH * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const p = document.createElement("canvas"); p.width = p.height = 8; const x = p.getContext("2d");
  x.strokeStyle = "rgba(165,110,255,.5)"; x.lineWidth = 1.5; x.beginPath(); x.moveTo(-2, 10); x.lineTo(10, -2); x.moveTo(-2, 2); x.lineTo(2, -2); x.moveTo(6, 10); x.lineTo(10, 6); x.stroke();
  hatch = ctx.createPattern(p, "repeat");
}
function drawChart() {
  const s = state.sel, i = state.i, win = Math.min(state.win, N);
  const i0 = clamp(i - Math.round(win * 0.62), 0, Math.max(0, N - win)), i1 = Math.min(N - 1, i0 + win - 1);
  const L = 48, R = 12, TOP = 22, riskH = Math.min(96, CH * 0.24), GAP = 34, BOT = 24;
  const plotH = CH - TOP - riskH - GAP - BOT, plotW = CW - L - R, ry0 = TOP + plotH + GAP;
  const X = (k) => L + ((k - i0) / Math.max(1, i1 - i0)) * plotW;
  let lo = Infinity, hi = -Infinity;
  for (let k = i0; k <= i1; k++) { lo = Math.min(lo, s.values[k], s.expected[k]); hi = Math.max(hi, s.values[k], s.expected[k]); }
  if (!isFinite(lo)) { lo = 0; hi = 1; }
  const pad = Math.max(1e-6, (hi - lo) * 0.1) || 1; lo -= pad; hi += pad;
  const Y = (v) => TOP + (1 - (v - lo) / (hi - lo)) * plotH, RY = (v) => ry0 + (1 - clamp(v)) * riskH;
  geom = { L, plotW, i0, i1 };
  ctx.clearRect(0, 0, CW, CH); ctx.font = FONT; ctx.textBaseline = "middle";

  // night shading from real irradiance
  const ghi = D.weather && D.weather.ghi;
  if (ghi) { ctx.fillStyle = "rgba(0,0,0,.34)"; let a = -1; for (let k = i0; k <= i1 + 1; k++) { const night = k <= i1 && ghi[k] < 5; if (night && a < 0) a = k; if (!night && a >= 0) { ctx.fillRect(X(a), TOP, X(Math.min(k, i1)) - X(a), plotH); a = -1; } } }

  // y grid and panel titles
  ctx.strokeStyle = "#393939"; ctx.fillStyle = "#a8a8a8"; ctx.lineWidth = 1; ctx.textAlign = "right";
  for (let g = 0; g <= 4; g++) { const v = lo + ((hi - lo) * g) / 4, y = Math.round(Y(v)) + 0.5; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + plotW, y); ctx.stroke(); ctx.fillText(num(v, Math.abs(hi - lo) < 5 ? 1 : 0), L - 8, y); }
  for (const v of [0, 0.5, 1]) { const y = Math.round(RY(v)) + 0.5; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + plotW, y); ctx.stroke(); ctx.fillText(v.toFixed(1), L - 8, y); }
  ctx.textAlign = "left"; ctx.fillText(`${s.qlabel ? s.qlabel[0].toUpperCase() + s.qlabel.slice(1) : "Value"}, ${s.unit}`, L, TOP - 12); ctx.fillText("Risk score", L, ry0 - 12);

  // x ticks
  ctx.textAlign = "center";
  const every = win <= 144 ? 3 : win <= 288 ? 6 : 24;
  for (let k = i0; k <= i1; k++) {
    const d = new Date(T[k]); if (d.getUTCMinutes() !== 0 || d.getUTCHours() % every !== 0) continue;
    const x = Math.round(X(k)) + 0.5, mid = d.getUTCHours() === 0;
    ctx.strokeStyle = mid ? "#525252" : "#262626"; ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, TOP + plotH); ctx.moveTo(x, ry0); ctx.lineTo(x, ry0 + riskH); ctx.stroke();
    ctx.fillStyle = mid ? "#f4f4f4" : "#a8a8a8"; ctx.fillText(mid ? fmtDay(T[k]) : `${String(d.getUTCHours()).padStart(2, "0")}:00`, x, CH - 10);
  }

  ctx.save(); ctx.beginPath(); ctx.rect(L, 0, plotW, CH); ctx.clip();
  // event bands for this device
  events.filter((e) => (e.sensor === s.id || (Array.isArray(e.sensors) ? e.sensors.includes(s.id) && e.sensors[0] === s.id || e.sensors.includes(s.id) && s.device.sensors.some((x) => x.id === e.sensor) : e.sensor === s.device.id)) && e.b >= i0 && e.a <= i1).forEach((e, n) => {
    const xa = X(Math.max(e.a, i0)), xb = X(Math.min(e.b, i1)), tam = e.type === "tamper";
    if (state.plain && tam) return;                   // a plain dashboard has no idea
    ctx.fillStyle = tam ? "rgba(165,110,255,.06)" : "rgba(250,77,86,.07)"; ctx.fillRect(xa, TOP, Math.max(2, xb - xa), plotH);
    ctx.fillStyle = tam ? "#a56eff" : "#fa4d56"; ctx.fillRect(xa, TOP, 1, plotH);
    ctx.fillStyle = tam ? "#d4bbff" : "#ffb3b8"; ctx.textAlign = "left"; ctx.font = FONT_B;
    ctx.fillText(`${e.id} · ${tam ? "manipulation" : "real fault"}`, Math.max(xa, L) + 8, TOP + 11 + (n % 2) * 16); ctx.font = FONT;
  });
  // trust shading
  if (!state.plain) for (const lvl of [1, 2]) { let a = -1; for (let k = i0; k <= i1 + 1; k++) { const on = k <= i1 && s.trust[k] === lvl; if (on && a < 0) a = k; if (!on && a >= 0) {
    const xa = X(a - 0.5), xb = X(k - 0.5); ctx.fillStyle = lvl === 2 ? hatch : "rgba(190,149,255,.08)"; ctx.fillRect(xa, TOP, xb - xa, plotH); ctx.fillRect(xa, ry0, xb - xa, riskH);
    ctx.fillStyle = lvl === 2 ? "#a56eff" : "#be95ff"; ctx.fillRect(xa, TOP + plotH - 2, xb - xa, 2); a = -1; } } }
  // expected
  ctx.setLineDash([5, 4]); ctx.strokeStyle = "#8d8d8d"; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let k = i0; k <= i1; k++) { const x = X(k), y = Y(s.expected[k]); k === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke(); ctx.setLineDash([]);
  // measured
  ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.strokeStyle = "#f4f4f4"; ctx.beginPath();
  for (let k = i0; k <= i1; k++) { const x = X(k), y = Y(s.values[k]); k === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke();
  if (!state.plain) { ctx.strokeStyle = "#be95ff"; ctx.beginPath(); let pen = false; for (let k = i0; k <= i1; k++) { if (s.trust[k] === 2) { const x = X(k), y = Y(s.values[k]); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; } else pen = false; } ctx.stroke(); }
  // risk lines
  const line = (arr, color, w, dash) => { ctx.setLineDash(dash || []); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); for (let k = i0; k <= i1; k++) { const x = X(k), y = RY(arr[k]); k === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke(); ctx.setLineDash([]); };
  line(s.naive_risk, MODE_COLORS.plain, state.plain ? 2 : 1.5, state.plain ? null : [4, 3]);
  if (!state.plain) line(s.risk, MODE_COLORS.trust, 2);
  ctx.restore();

  // hover guide
  const hv = state.hover;
  if (hv >= i0 && hv <= i1 && hv !== i) { const xh = Math.round(X(hv)) + 0.5; ctx.strokeStyle = "#6f6f6f"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xh, TOP); ctx.lineTo(xh, ry0 + riskH); ctx.stroke();
    ctx.fillStyle = "#c6c6c6"; ctx.beginPath(); ctx.arc(xh, Y(s.values[hv]), 3, 0, 7); ctx.fill(); }
  // cursor: the moment the rest of the dashboard is showing
  const xc = Math.round(X(i)) + 0.5; ctx.strokeStyle = "#f4f4f4"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xc, TOP - 4); ctx.lineTo(xc, ry0 + riskH); ctx.stroke();
  ctx.fillStyle = "#f4f4f4"; ctx.beginPath(); ctx.moveTo(xc - 5, TOP - 9); ctx.lineTo(xc + 5, TOP - 9); ctx.lineTo(xc, TOP - 3); ctx.fill();
  ctx.fillStyle = "#161616"; ctx.strokeStyle = "#f4f4f4"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(xc, Y(s.values[i]), 4, 0, 7); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = state.plain ? MODE_COLORS.plain : MODE_COLORS.trust; ctx.beginPath(); ctx.arc(xc, RY(state.plain ? s.naive_risk[i] : s.risk[i]), 4, 0, 7); ctx.fill(); ctx.stroke();
}
// Pointer: hover reads values, click or drag moves the dashboard in time.
const idxAt = (e) => { const r = canvas.getBoundingClientRect(), f = clamp((e.clientX - r.left - geom.L) / geom.plotW); return Math.round(geom.i0 + f * (geom.i1 - geom.i0)); };
let dragging = false;
function showTip(e) {
  const s = state.sel, k = state.hover, r = canvas.getBoundingClientRect(), x = e.clientX - r.left;
  tip.innerHTML = `<b>${fmtT(T[k])}</b>
    <div><span><i style="background:#f4f4f4"></i>Measured</span><span>${num(s.values[k], 1)} ${esc(s.unit)}</span></div>
    <div><span><i style="background:#8d8d8d"></i>Expected</span><span>${num(s.expected[k], 1)} ${esc(s.unit)}</span></div>
    ${state.plain ? "" : `<div><span><i style="background:${MODE_COLORS.trust}"></i>Risk, TrustSense</span><span>${num(s.risk[k], 2)}</span></div>`}
    <div><span><i style="background:${MODE_COLORS.plain}"></i>Risk, plain</span><span>${num(s.naive_risk[k], 2)}</span></div>
    ${state.plain ? "" : `<div><span>Trust</span><span>${TRUST[s.trust[k]]}</span></div>`}`;
  tip.hidden = false;
  const w = tip.offsetWidth; tip.style.left = `${x + 16 + w > CW ? x - 16 - w : x + 16}px`;
}
canvas.addEventListener("pointerdown", (e) => { if (!geom) return; dragging = true; canvas.setPointerCapture(e.pointerId); setPlaying(false); seek(idxAt(e)); });
canvas.addEventListener("pointermove", (e) => { if (!geom) return; const k = idxAt(e); if (dragging) { state.hover = -1; tip.hidden = true; return seek(k); } state.hover = k; showTip(e); drawChart(); });
canvas.addEventListener("pointerup", () => { dragging = false; });
canvas.addEventListener("pointercancel", () => { dragging = false; });
canvas.addEventListener("pointerleave", () => { state.hover = -1; tip.hidden = true; drawChart(); });

/* ---------------------------------------------------------------- report */
const bar = (x, color) => `<div class="meter"><i style="width:${clamp(x) * 100}%;${color ? "background:" + color : ""}"></i></div>`;
const checkRow = (ch) => { const sc = ch.score, cls = sc == null ? "" : sc < 0.34 ? "bad" : sc < 0.75 ? "mid" : "good";
  return `<li class="${cls}">${icon(cls === "bad" ? "untrusted" : cls === "mid" ? "suspect" : "checkmark", 16)}<span class="cn">${esc(checkName(ch.name))}</span><span class="cs">${sc == null ? "" : num(sc, 2)}</span><span class="cr">${esc(sentence(ch.reason))}</span></li>`; };
const AQCS = [["A", "Anomaly", "How unusual the heat is for this sensor"], ["Q", "Quality", "How clean the signal is"], ["C", "Confirm", "Independent sources that confirm it"], ["S", "Stable", "Share of noisy re-runs with the same verdict"]];
const aqcs = (vals, tips = []) => `<dl class="aqcs">${AQCS.map(([k, n, tip2], j) => `<div title="${esc(tips[j] || tip2)}"><dt><span><abbr>${k}</abbr> ${n}</span><b>${num(vals[j], 2)}</b></dt><dd>${bar(vals[j])}</dd></div>`).join("")}</dl>`;
const nextNote = (v, text) => `<div class="note r-next v-${v}">${icon(VERDICT_ICONS[v], 20)}<span><b>${VERDICTS[v]}.</b> ${esc(text)}</span></div>`;
const plainNote = (nv, v) => `<p class="r-plain">A plain dashboard shows ${verdictTag(nv)}${nv < v ? "and would miss this." : nv > v ? "and would raise a false alarm." : ""}</p>`;
// Live per-check view from the pipeline's findings (optional field).
function liveChecks(s, i) {
  if (!D.findings) return null;
  const act = findingsAt(s.id, i), ok = D.checks_ok_reason || {};
  return ["provenance", "liveness", "physics", "agreement"].map((name) => {
    const f = act.filter((x) => x.check === name).sort((a, b) => (b.level || 0) - (a.level || 0))[0];
    return f ? { name, score: (f.level || 2) >= 2 ? 0 : 0.5, reason: f.reason } : { name, score: 1, reason: ok[name] || "No finding." };
  });
}
let reportKey = "";
function paintReport() {
  const s = state.sel, i = state.i, c = cur(s), rep = state.plain ? null : reportAt(s, T[i]);
  const key = `${s.key}|${state.plain}|${rep ? rep.key : "live:" + i}`;
  if (key === reportKey) return; reportKey = key;
  $("report-at").textContent = state.plain ? "" : rep ? `Signed ${fmtT(rep.t)}` : "Live, not signed";
  if (state.plain) {
    $("report").innerHTML = `<div class="r-head"><span class="name">${esc(s.label)}</span>${verdictTag(c.v)}${NOT_CHECKED}</div>
      ${nextNote(c.v, nextStep(c.v, 0))}
      <p class="r-note">A plain dashboard computes the same risk from the raw reading. It has no provenance, liveness, physics or agreement check, so it cannot tell a healthy asset from a forged signal.</p>
      <p class="r-plain" style="border-left-color:var(--mode-trust)">TrustSense at this moment: ${verdictTag(s.verdict[i])}${trustTag(s.trust[i])}</p>`;
    return;
  }
  if (!rep) {
    const lc = liveChecks(s, i), nv = s.naive_verdict[i];
    $("report").innerHTML = `<div class="r-head"><span class="name">${esc(s.label)}</span>${verdictTag(c.v)}${trustTag(c.t)}</div>
      ${nextNote(c.v, nextStep(c.v, c.t))}
      ${["A", "Q", "C", "S"].every((k) => Array.isArray(s[k])) ? aqcs(["A", "Q", "C", "S"].map((k) => s[k][i]))
        : `<dl class="aqcs one"><div><dt><span>Risk</span><b>${num(c.r, 2)}</b></dt><dd>${bar(c.r, VERDICT_COLORS[c.v])}</dd></div></dl>`}
      ${lc ? `<ul class="checks">${lc.map(checkRow).join("")}</ul>` : ""}
      ${nv !== c.v ? plainNote(nv, c.v) : ""}
      <div class="r-foot"><div class="row"><span>Risk score</span><span class="mono">${num(c.r, 2)}</span></div></div>
      <p class="r-note">Signed Trust Reports are issued when a device raises an alarm. No signed report for ${esc(s.id)} in the last 12 hours.</p>`;
    return;
  }
  const v = rep.verdict, nv = rep.naive_verdict, tr = rep.trust ?? c.t;
  $("report").innerHTML = `<div class="r-head"><span class="name">${esc(rep.sensor)}</span>${verdictTag(v)}${trustTag(tr)}</div>
    ${nextNote(v, rep.next_step || nextStep(v, tr))}
    ${aqcs([rep.A, rep.Q, rep.C, rep.S], [rep.A_source ? `How unusual the heat is for this sensor (${rep.A_source})` : "", "", "", `Share of ${rep.monte_carlo_runs || 200} noisy re-runs with the same verdict`])}
    ${rep.A_source ? `<p class="r-note">A is ${esc(rep.A_source)}.</p>` : ""}
    <ul class="checks">${(rep.checks || []).map(checkRow).join("")}</ul>
    ${nv != null && nv !== v ? plainNote(nv, v) : ""}
    <div class="r-foot"><div class="row"><span>Risk score</span><span class="mono">${num(rep.risk, 2)}</span></div>
      <div class="row"><span>ed25519 signature</span><span class="hash" title="${esc(rep.signature)}">${esc(short(rep.signature, 10))}</span></div>
      <div class="row"><span>Ledger hash</span><span class="hash" title="${esc(rep.ledger_hash)}">${esc(short(rep.ledger_hash, 10))}</span></div></div>`;
}

/* ---------------------------------------------------------------- alarms */
let alarmKey = "";
function paintAlarms() {
  const src = state.plain ? alarmsPlain : alarmsTS, now = T[state.i] + STEP_MS / 2, shown = src.filter((a) => a.t <= now);
  const key = `${state.plain}|${shown.length}`; if (key === alarmKey) return; alarmKey = key;
  $("alarm-count").textContent = `${shown.length} of ${src.length} so far`;
  $("alarms").innerHTML = shown.length ? shown.slice().reverse().map((a) => `<li><button type="button" class="v-${a.verdict}" data-n="${src.indexOf(a)}">
      ${icon(VERDICT_ICONS[a.verdict], 16)}<span class="ttl">${esc(a.title)}</span>
      <span class="when"><span>${fmtT(a.t)}</span><span>${VERDICTS[a.verdict]}</span>${a.trust == null ? "" : trustTag(a.trust, "status-sm")}</span>
      <span class="why">${esc(sentence(a.reason))}</span></button></li>`).join("")
    : `<li class="empty">No alarms yet at this point in the week. Press play or pick a scenario moment.</li>`;
}
$("alarms").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; const a = (state.plain ? alarmsPlain : alarmsTS)[+b.dataset.n];
  setPlaying(false);
  if (a.rep) { const rs = sensorsOf(a.rep.sensor)[0]; if (rs) state.sel = rs; return seek(idxOf(a.rep.t)); }
  if (a.s) state.sel = a.s; seek(Math.min(N - 1, a.i + 1));
});

/* ---------------------------------------------------------------- static panels */
function imgOr(src, alt, label) {
  const ph = `<div class="placeholder" role="img" aria-label="${esc(alt)}">${esc(label)}<br>image not delivered yet</div>`;
  if (!src) return ph;
  return `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" onerror="this.outerHTML=this.dataset.ph" data-ph="${esc(ph)}">`;
}
function diffHash(a, b) { a = String(a || ""); b = String(b || ""); let out = ""; for (let k = 0; k < b.length; k++) out += a[k] === b[k] ? esc(b[k]) : `<span class="diff">${esc(b[k])}</span>`; return out; }
const list = (arr) => Array.isArray(arr) && arr.length ? `<ul class="checks compact">${arr.map(checkRow).join("")}</ul>` : "";

// Scene check: one image at a time, switched between the file as downloaded, the tampered copy and their difference.
function paintScene() {
  const ls = (D.scene || {}).landsat || {}, v = state.view, tam = v !== "orig";
  const range = ls.min_c != null ? `colour scale ${num(ls.min_c, 0)} to ${num(ls.max_c, 0)} °C` : "";
  const box = tam && ls.patch && ls.size_px ? `<i class="patch" style="left:${(ls.patch.x / ls.size_px[0]) * 100}%;top:${(ls.patch.y / ls.size_px[1]) * 100}%;width:${(ls.patch.w / ls.size_px[0]) * 100}%;height:${(ls.patch.h / ls.size_px[1]) * 100}%"></i>` : "";
  const img = v === "orig" ? imgOr(ls.png, "Landsat surface temperature, as downloaded", "Original scene")
    : v === "tamper" ? imgOr(ls.tampered_png, "Landsat surface temperature with an injected warm patch", "Tampered scene")
    : imgOr(ls.diff_png, "Pixel difference between the downloaded scene and the tampered copy", "Difference");
  const same = ls.sha256 && ls.tampered_sha256 && ls.sha256 === ls.tampered_sha256, bad = tam && !same;
  const title = v === "orig" ? "As downloaded" : v === "tamper" ? `Tampered copy (T5${ls.patch && ls.patch.delta_k ? `, +${num(ls.patch.delta_k, 0)} K patch` : ""})` : "What changed between the two files";
  const sub = v === "orig" ? `${ls.datetime ? fmtT(parseT(ls.datetime)) : ""}${range ? " · " + range : ""}` : v === "tamper" ? "Same file name, edited pixels. To the eye it is the same scene." : "Every pixel that differs. The edit is a small square the hash check catches at any size.";
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === v));
  $("scene-view").innerHTML = `<div class="imgbox">${img}${box}</div>
    <div class="scene-side"><h3>${esc(title)}</h3><span class="helper">${esc(sub)}</span>
      <dl class="hashes"><div><dt>sha256 recorded in the ledger</dt><dd class="hash">${esc(ls.sha256 || "–")}</dd></div>
        <div><dt>sha256 of this file</dt><dd class="hash">${tam ? diffHash(ls.sha256, ls.tampered_sha256) : esc(ls.sha256 || "–")}</dd></div></dl>
      <div class="scene-verdict">${bad ? `<span class="status t-2">${icon("untrusted", 16)}Hash does not match · scene untrusted</span>` : `<span class="status t-0">${icon("checkmark", 16)}Hash matches the ledger</span>`}</div>
    </div>${list(tam ? ls.checks_t5 : ls.checks_genuine)}`;
}
function buildStatic() {
  const site = D.meta.site;
  $("site").textContent = `${site.name} · ${Math.abs(site.lat).toFixed(3)}°${site.lat >= 0 ? "N" : "S"} ${Math.abs(site.lon).toFixed(3)}°${site.lon >= 0 ? "E" : "W"}`;
  mountBadges($("badges"));
  const lg = D.ledger || {};
  $("ledger-chip").innerHTML = `<span class="status ${lg.verified ? "v-0" : "v-3"}">${icon(lg.verified ? "ok" : "act", 16)}Ledger ${lg.verified ? "verified" : "not verified"}</span>`;
  $("ledger").innerHTML = `<span class="status ${lg.verified ? "v-0" : "v-3"}">${icon(lg.verified ? "ok" : "act", 16)}${lg.verified ? "Chain and signatures verify" : "Verification failed"}</span>
    <dl class="kv-list"><dt>Entries</dt><dd class="num">${lg.entries != null ? Number(lg.entries).toLocaleString("en") : "–"}</dd>
    <dt>Head</dt><dd class="hash" title="${esc(lg.head)}">${esc(short(lg.head, 14))}</dd>
    <dt>Public key</dt><dd class="hash" title="${esc(lg.public_key)}">${esc(short(lg.public_key, 14))}</dd></dl>
    <div class="cmd">$ python trust/ledger.py verify<br><b class="${lg.verified ? "" : "fail"}">${lg.verified ? "OK" : "FAILED"}</b> · ${lg.entries ?? "–"} entries · head ${esc(short(lg.head, 6))}</div>
    ${Array.isArray(lg.tail) && lg.tail.length ? `<details class="more"><summary>Last ${Math.min(6, lg.tail.length)} ledger entries</summary><ul class="tail">${lg.tail.slice(-6).reverse().map((e) => `<li><span class="mono">#${esc(e.seq)} ${esc(e.kind || "")}</span> ${esc(e.name || "")}<br><span class="hash">${esc(short(e.entry_hash || e.sha256, 14))}</span></li>`).join("")}</ul></details>` : ""}`;
  if (D.meta.disclaimer) $("ledger").insertAdjacentHTML("beforeend", `<p class="r-note">${esc(D.meta.disclaimer)}</p>`);
  $("sources-n").textContent = `${(D.meta.sources || []).length} source files, each hashed on arrival`;
  $("sources").innerHTML = (D.meta.sources || []).map((s) => `<li><b>${esc(s.name)}</b><span>${esc(s.service || "")} · via ${esc(s.via || "–")}</span>${s.sha256 ? `<span class="hash" title="${esc(s.sha256)}">sha256 ${esc(short(s.sha256, 10))}</span>` : ""}</li>`).join("");

  // scene
  const sc = D.scene || {}, ls = sc.landsat || {}, ck = ls.check || {}, s2 = sc.s2 || {}, ems = sc.ems || {};
  const s3list = Array.isArray(sc.s3) ? sc.s3 : sc.s3 ? [sc.s3] : [], s3 = s3list[0] || {};
  const s3sum = typeof s3.checksum === "object" && s3.checksum ? Object.entries(s3.checksum).map(([k, v]) => `${k} ${v}`).join(" · ") : s3.checksum || "";
  const burned = s2.burned_ha ?? Math.max(0, ...Object.entries(s2).filter(([k, v]) => /^burned_ha/.test(k) && !/raw/.test(k) && typeof v === "number").map(([, v]) => v));
  $("scene-id").textContent = ls.id ? `${ls.id}` : "";
  const ckRows = Object.entries(ck).filter(([k]) => k !== "reason").map(([k, v]) => `<dt>${esc(k.replace(/_/g, " "))}</dt><dd>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</dd>`).join("");
  $("scene").innerHTML = `<div class="switcher switcher-sm" role="group" aria-label="Scene shown">
      <button type="button" data-view="orig">As downloaded</button><button type="button" data-view="tamper">Tampered copy</button>${ls.diff_png ? `<button type="button" data-view="diff">Difference</button>` : ""}</div>
    <div class="scene-view" id="scene-view" aria-live="polite"></div>
    ${ck.reason ? `<p class="r-note">${esc(ck.reason)}</p>` : ""}
    ${ckRows ? `<dl class="kv-list">${ckRows}</dl>` : ""}
    ${Array.isArray(ls.checks_t4) ? `<details class="more"><summary>T4 · a different day's scene served under this name${ls.t4_sha256 ? ` <span class="hash">${esc(short(ls.t4_sha256, 8))}</span>` : ""}</summary>${list(ls.checks_t4)}</details>` : ""}
    <div class="thumbs" id="thumbs"></div>
    ${sc.statement ? `<p class="r-note">${esc(sc.statement)}</p>` : ""}
    <dl class="kv-list">${burned ? `<dt>Sentinel-2 dNBR</dt><dd>${Math.round(burned).toLocaleString("en")} ha burned${s2.method ? ` <span class="dim">(${esc(s2.method)})</span>` : ""}</dd>` : ""}
      ${s3.name ? `<dt>Sentinel-3 trace</dt><dd class="hash">${esc(s3.name)}<br>id ${esc(s3.id || "")}${s3sum ? "<br>" + esc(s3sum) : ""}${s3list.length > 1 ? `<br>+ ${s3list.length - 1} more catalogue record${s3list.length > 2 ? "s" : ""}` : ""}</dd>` : ""}
      ${ems.code ? `<dt>Copernicus EMS</dt><dd>${ems.url ? `<a href="${esc(ems.url)}" rel="noopener">${esc(ems.code)}</a>` : esc(ems.code)} · ${esc(ems.name || "")}${ems.activationTime ? " · activated " + esc(String(ems.activationTime).slice(0, 16).replace("T", " ")) + " UTC" : ""}</dd>` : ""}</dl>`;
  $("scene").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (b) { state.view = b.dataset.view; paintScene(); } });
  paintScene();
  [[s2.pre_png, "Sentinel-2 SWIR, before"], [s2.fire_png, "Sentinel-2 SWIR, fire"], [s2.dnbr_png, "Burn severity (dNBR)"]].filter((f) => f[0]).forEach(([src, cap]) => {
    const f = document.createElement("figure"); f.hidden = true; $("thumbs").append(f);
    const im = new Image(); im.alt = cap; im.onload = () => { f.append(im); f.insertAdjacentHTML("beforeend", `<figcaption>${esc(cap)}</figcaption>`); f.hidden = false; }; im.onerror = () => f.remove(); im.src = src;
  });

  // results
  const R = D.results || {}, methods = R.methods || [];
  const us = methods.find((m) => /^ts$|trust/i.test(m.id) || /trustsense/i.test(m.name)) || methods[methods.length - 1];
  const cnt = (x) => (x == null ? "–" : x <= 1 ? pct(x) : String(x));
  const hf = (m) => (m.hidden_faults_total != null ? `${m.hidden_faults_caught} of ${m.hidden_faults_total}` : cnt(m.hidden_faults_caught));
  $("results-sub").textContent = R.weeks ? `${R.weeks} weeks of real 2025 weather, scored against ground truth` : "";
  $("results").innerHTML = methods.length ? `<thead><tr><th>Method</th><th>Manipulations caught</th><th>Precision</th><th>Real faults</th><th>Hidden faults</th><th>False alarms / wk</th></tr></thead><tbody>` +
    methods.map((m) => `<tr class="${m === us ? "is-us" : ""}"><td>${esc(m.name)}</td><td>${pct(m.tamper_recall)}</td><td>${pct(m.tamper_precision)}</td><td>${pct(m.fault_recall)}</td><td>${hf(m)}</td><td>${num(m.false_alarms_per_week, 1)}</td></tr>`).join("") + `</tbody>` : `<tbody><tr><td class="dim">No evaluation results yet.</td></tr></tbody>`;
  const sweeps = (R.sweep && R.sweep.length) ? R.sweep : (sc.sweep || []);
  const notes = Array.isArray(R.notes) ? R.notes : R.notes ? [R.notes] : [];
  $("results-notes").innerHTML = notes.length ? `<summary>How to read these numbers (${notes.length} caveats)</summary><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  $("results-notes").hidden = !notes.length;
  $("sweep").innerHTML = sweeps.map((s) => `<div title="${esc(s.direction || s.label || "Smallest magnitude TrustSense detects")}"><span><code>${esc(s.case)}</code> ${typeof s.smallest_detected === "number" ? "caught from" : ""}</span><b>${s.smallest_detected == null ? "not caught" : typeof s.smallest_detected === "number" ? esc(s.smallest_detected) + " " + esc(s.unit || "") : esc(s.smallest_detected)}</b></div>`).join("");

  // time bar decorations
  $("range").max = N - 1;
  $("ticks").innerHTML = events.map((e) => `<i class="${e.type === "tamper" ? "tamper" : "fault"}" style="left:${(e.a / (N - 1)) * 100}%;width:${((e.b - e.a) / (N - 1)) * 100}%" title="${esc(e.id)} ${esc(e.title)}"></i>`).join("");
  let days = ""; for (let k = 0; k < N; k++) { const d = new Date(T[k]); if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) days += `<span style="left:${(k / (N - 1)) * 100}%">${fmtDay(T[k])}</span>`; }
  $("days").innerHTML = days;
  $("moments").innerHTML = Object.entries(MOMENTS).map(([k, m]) => `<button type="button" data-m="${esc(k)}" title="${esc(m.title)}"><kbd>${esc(k)}</kbd>${esc(m.label)}</button>`).join("") || `<span class="helper" style="align-self:center">No demo moments in the data.</span>`;
  $("moments").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) jump(b.dataset.m); });
  $("keys-moments").innerHTML = Object.keys(MOMENTS).map((k) => `<kbd>${esc(k)}</kbd>`).join("");
}
function paintMoments() {
  let now = "";
  $("moments").querySelectorAll("button").forEach((b) => { const m = MOMENTS[b.dataset.m], on = !!m && m.i === state.i && m.s === state.sel; b.setAttribute("aria-current", on); if (on) now = m.title; });
  $("moment-title").textContent = now || (state.playing ? "Playing the week" : "Pick a moment, press play, or drag the chart");
}

/* ---------------------------------------------------------------- control */
let urlTimer = 0;
function saveUrl() {   // the address always describes what is on screen, so a moment can be shared
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => { try { history.replaceState(null, "", `#t=${state.i}&s=${encodeURIComponent(state.sel.key)}${state.plain ? "&plain=1" : ""}`); } catch { /* file:// */ } }, 250);
}
function paint() {
  $("range").value = state.i; $("range").style.setProperty("--fill", `${(state.i / (N - 1)) * 100}%`);
  $("range").setAttribute("aria-valuetext", fmtT(T[state.i]));
  $("clock").textContent = fmtT(T[state.i]);
  paintMap(); paintSignals(); paintReadout(); drawChart(); paintReport(); paintAlarms(); paintMoments();
  if (!state.playing) saveUrl();
}
function seek(i) { state.i = clamp(Math.round(i), 0, N - 1); paint(); }
function select(s) { if (!s) return; state.sel = s; paint(); }
function setPlain(p) {
  state.plain = p; document.body.classList.toggle("plain", p); $("mode-banner").hidden = !p;
  $("mode-trust").setAttribute("aria-pressed", !p); $("mode-plain").setAttribute("aria-pressed", p);
  requestAnimationFrame(() => { sizeChart(); paint(); });
}
function jump(n) { const m = MOMENTS[n]; if (!m) return; setPlaying(false); state.sel = m.s; seek(m.i); }
function step(dir) {
  const st = dir > 0 ? STOPS.find((x) => x.i > state.i) : STOPS.slice().reverse().find((x) => x.i < state.i);
  if (!st) return; setPlaying(false); state.sel = st.s; seek(st.i);
}
let timer = null;
function setPlaying(on) {
  state.playing = on; const b = $("play"); b.innerHTML = icon(on ? "pause" : "play", 20); b.setAttribute("aria-label", on ? "Pause" : "Play");
  clearInterval(timer);
  if (on) { if (state.i >= N - 1) state.i = 0; timer = setInterval(() => { if (state.i >= N - 1) return setPlaying(false); seek(state.i + state.speed); }, 100); }
  else saveUrl();
  paintMoments();
}
$("play").addEventListener("click", () => setPlaying(!state.playing));
$("prev").addEventListener("click", () => step(-1));
$("next").addEventListener("click", () => step(1));
$("speed").addEventListener("change", (e) => { state.speed = +e.target.value; });
$("range").addEventListener("input", (e) => seek(+e.target.value));
$("mode-trust").addEventListener("click", () => setPlain(false));
$("mode-plain").addEventListener("click", () => setPlain(true));
document.querySelectorAll("[data-win]").forEach((b) => b.addEventListener("click", () => {
  state.win = +b.dataset.win; document.querySelectorAll("[data-win]").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawChart();
}));
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = e.target.tagName;
  if (e.key === " ") { if (tag === "BUTTON" || tag === "A" || tag === "SELECT" || tag === "SUMMARY") return; e.preventDefault(); setPlaying(!state.playing); }
  else if (MOMENTS[e.key]) jump(e.key);
  else if (e.key === "p" || e.key === "P") setPlain(!state.plain);
  else if (e.key === "[" || e.key === "]") step(e.key === "]" ? 1 : -1);
  else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && tag !== "INPUT" && tag !== "SELECT") { e.preventDefault(); seek(state.i + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 6 : 1)); }
});
new ResizeObserver(() => { sizeChart(); drawChart(); }).observe(canvas.parentElement);

/* ---------------------------------------------------------------- boot */
hydrateIcons();
buildStatic(); buildMap(); buildSignals(); sizeChart(); setPlaying(false);
const start = MOMENTS[1] || Object.values(MOMENTS)[0] || { i: Math.floor(N / 2), s: sensors[0] };
const q = new URLSearchParams(location.hash.slice(1)), qs = sensorByKey[q.get("s")], qt = parseInt(q.get("t"), 10);
state.sel = qs || start.s;
if (q.get("plain") === "1") setPlain(true);
seek(Number.isFinite(qt) ? qt : start.i);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => drawChart());
