// TrustSense dashboard. Everything is read from window.TS_DATA (PLAN.md section 4); nothing is hard-coded.
import {
  D, N, T, STEP_MS, sensors, devices, events, eventById, reports, reportAt, reportByKey, findingsAt, sensorForEvent, sensorsOf, deviceState, idxOf, parseT,
  VERDICTS, VERDICT_COLORS, TRUST, vNum, tNum, checkName, sentence, fmtT, fmtDay, pct, num, esc, short, bbox, mountBadges,
} from "./core.js";

const $ = (id) => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const NEXT_FALLBACK = ["No action needed.", "Keep watching.", "Send a technician to inspect.", "Act now."];
const nextStep = (v, t) => (D.next_steps && (D.next_steps[`${v}${t ? "u" : "t"}`] || D.next_steps[`${v}t`])) || NEXT_FALLBACK[v];
const NEXT = NEXT_FALLBACK;

const state = { i: 0, plain: false, sel: sensors[0], playing: false, speed: 3, win: 288 };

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
      alarmsPlain.push({ t: T[i], i, s, sensor: s.id, verdict: v, trust: null, title: `${s.label}: ${VERDICTS[v]}`, reason: `Unchecked reading ${num(s.values[i], 1)} ${s.unit} against expected ${num(s.expected[i], 1)} ${s.unit}.`, next_step: NEXT[v] });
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

/* ---------------------------------------------------------------- map */
const MAPW = 340, MAPH = 400, PADX = 42, PADY = 54;
const aspect = bbox.w / bbox.h;
const mx = (x) => PADX + ((x - bbox.x0) / bbox.w) * (MAPW - 2 * PADX);
const my = (y) => PADY + ((y - bbox.y0) / bbox.h) * (MAPH - 2 * PADY);   // schematic layout: stretched to fill the pane
function buildMap() {
  const svg = $("map"); svg.setAttribute("viewBox", `0 0 ${MAPW} ${MAPH}`); svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  let h = `<defs><pattern id="rows" width="16" height="11" patternUnits="userSpaceOnUse"><rect width="14" height="6" y="2.5" rx="1" fill="#122549"/></pattern>
    <filter id="glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="5"/></filter></defs>
    <rect x="8" y="8" width="${MAPW - 16}" height="${MAPH - 16}" rx="14" fill="#0a1120" stroke="#1f2b42"/>
    <rect x="18" y="18" width="${MAPW - 36}" height="${MAPH - 36}" rx="8" fill="url(#rows)" opacity=".8"/>`;
  const tr = devices.find((d) => d.kind === "transformer");
  if (tr) devices.filter((d) => d.kind === "inverter").forEach((d) => { h += `<path d="M${mx(d.x)} ${my(d.y)} H${mx(tr.x) - 0.01} V${my(tr.y)}" fill="none" stroke="#2b4a86" stroke-width="1" opacity=".7"/>`; });
  devices.forEach((d, k) => {
    const x = mx(d.x), y = my(d.y);
    const core = d.kind === "transformer" ? `<rect class="core" x="-12" y="-12" width="24" height="24" rx="5"/>` : d.kind === "met" ? `<rect class="core" x="-8" y="-8" width="16" height="16" rx="2" transform="rotate(45)"/>` : `<circle class="core" r="10"/>`;
    h += `<g class="node" data-k="${k}" transform="translate(${x} ${y})" tabindex="0" role="button" aria-label="${esc(d.id)}">
      <circle class="halo" r="16" filter="url(#glow)" opacity=".5"/>
      <circle class="tr" r="${d.kind === "transformer" ? 20 : 16}"/>${core}
      <circle class="sel" r="${d.kind === "transformer" ? 24 : 20}"/>
      <g class="bang" transform="translate(${d.kind === "transformer" ? 15 : 11} -12)"><circle r="6"/><text y="3">!</text></g>
      <rect x="-20" y="${d.kind === "transformer" ? 17 : 14}" width="40" height="13" rx="4" fill="#0a1120" opacity=".85"/>
      <text y="${d.kind === "transformer" ? 27 : 24}">${esc(d.id)}</text></g>`;
  });
  svg.innerHTML = h;
  svg.querySelectorAll(".node").forEach((n) => {
    const d = devices[+n.dataset.k];
    const pick = () => { const at = d.sensors.indexOf(state.sel); select(at >= 0 ? d.sensors[(at + 1) % d.sensors.length] : bestChannel(d)); };
    n.addEventListener("click", pick);
    n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(); } });
  });
  $("map-sub").textContent = `${devices.length} devices · ${sensors.length} signals`;
}
function bestChannel(d) {
  let best = d.sensors[0], sc = -1;
  for (const s of d.sensors) { const v = (s.trust[state.i] || 0) * 2 + (s.verdict[state.i] || 0); if (v > sc) { sc = v; best = s; } }
  return best;
}
function paintMap() {
  $("map").querySelectorAll(".node").forEach((n) => {
    const d = devices[+n.dataset.k], st = deviceState(d, state.i, state.plain), c = VERDICT_COLORS[st.verdict];
    n.setAttribute("class", `node t-${st.trust}${d === state.sel.device ? " is-sel" : ""}`);
    n.querySelector(".core").setAttribute("fill", c);
    const halo = n.querySelector(".halo"); halo.setAttribute("fill", c); halo.setAttribute("r", 12 + st.risk * 18); halo.setAttribute("opacity", 0.25 + st.risk * 0.6);
    n.setAttribute("aria-label", `${d.id}: ${VERDICTS[st.verdict]}${state.plain ? "" : ", " + TRUST[st.trust]}`);
  });
}

/* ---------------------------------------------------------------- sensor chips + readout */
function buildChips() {
  $("sensor-chips").innerHTML = sensors.map((s) => `<button type="button" data-key="${esc(s.key)}" aria-pressed="false"><i></i>${esc(s.label)}</button>`).join("");
  $("sensor-chips").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) select(sensors.find((s) => s.key === b.dataset.key)); });
}
function paintChips() {
  $("sensor-chips").querySelectorAll("button").forEach((b, k) => {
    const s = sensors[k], v = state.plain ? s.naive_verdict[state.i] : s.verdict[state.i], t = state.plain ? 0 : s.trust[state.i];
    b.style.setProperty("--v", VERDICT_COLORS[v]); b.className = `t-${t}`; b.setAttribute("aria-pressed", s === state.sel);
  });
}
const cur = (s) => ({ v: state.plain ? s.naive_verdict[state.i] : s.verdict[state.i], t: state.plain ? 0 : s.trust[state.i], r: state.plain ? s.naive_risk[state.i] : s.risk[state.i] });
function paintReadout() {
  const s = state.sel, i = state.i, c = cur(s), dv = s.values[i] - s.expected[i];
  $("h-signal").textContent = s.label;
  $("sel-chips").innerHTML = `<span class="chip verdict v-${c.v}">${VERDICTS[c.v]}</span>` + (state.plain ? `<span class="chip">not checked</span>` : `<span class="chip trust t-${c.t}">${TRUST[c.t]}</span>`);
  $("readout").innerHTML = `<span class="big">${num(s.values[i], 1)}<small>${esc(s.unit)}</small></span>
    <span class="kv">expected <b>${num(s.expected[i], 1)} ${esc(s.unit)}</b></span>
    <span class="kv">difference <b>${dv >= 0 ? "+" : ""}${num(dv, 1)}</b></span>
    <span class="kv">risk <b style="color:${VERDICT_COLORS[c.v]}">${num(c.r, 2)}</b></span>`;
}

/* ---------------------------------------------------------------- chart */
const canvas = $("chart"), ctx = canvas.getContext("2d");
let CW = 0, CH = 0, geom = null, hatch = null;
function sizeChart() {
  const r = canvas.parentElement.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  CW = Math.max(100, r.width); CH = Math.max(100, r.height);
  canvas.width = Math.round(CW * dpr); canvas.height = Math.round(CH * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const p = document.createElement("canvas"); p.width = p.height = 8; const x = p.getContext("2d");
  x.strokeStyle = "rgba(167,139,250,.5)"; x.lineWidth = 1.5; x.beginPath(); x.moveTo(-2, 10); x.lineTo(10, -2); x.moveTo(-2, 2); x.lineTo(2, -2); x.moveTo(6, 10); x.lineTo(10, 6); x.stroke();
  hatch = ctx.createPattern(p, "repeat");
}
function drawChart() {
  const s = state.sel, i = state.i, win = Math.min(state.win, N);
  let i0 = clamp(i - Math.round(win * 0.62), 0, Math.max(0, N - win)), i1 = Math.min(N - 1, i0 + win - 1);
  const L = 46, R = 12, TOP = 18, riskH = Math.min(96, CH * 0.24), GAP = 26, BOT = 22;
  const plotH = CH - TOP - riskH - GAP - BOT, plotW = CW - L - R, ry0 = TOP + plotH + GAP;
  const X = (k) => L + ((k - i0) / Math.max(1, i1 - i0)) * plotW;
  let lo = Infinity, hi = -Infinity;
  for (let k = i0; k <= i1; k++) { lo = Math.min(lo, s.values[k], s.expected[k]); hi = Math.max(hi, s.values[k], s.expected[k]); }
  if (!isFinite(lo)) { lo = 0; hi = 1; }
  const pad = Math.max(1e-6, (hi - lo) * 0.1) || 1; lo -= pad; hi += pad;
  const Y = (v) => TOP + (1 - (v - lo) / (hi - lo)) * plotH, RY = (v) => ry0 + (1 - clamp(v)) * riskH;
  geom = { L, plotW, i0, i1 };
  ctx.clearRect(0, 0, CW, CH); ctx.font = "11px Inter, system-ui, sans-serif"; ctx.textBaseline = "middle";

  // night shading from real irradiance
  const ghi = D.weather && D.weather.ghi;
  if (ghi) { ctx.fillStyle = "rgba(8,13,24,.55)"; let a = -1; for (let k = i0; k <= i1 + 1; k++) { const night = k <= i1 && ghi[k] < 5; if (night && a < 0) a = k; if (!night && a >= 0) { ctx.fillRect(X(a), TOP, X(Math.min(k, i1)) - X(a), plotH); a = -1; } } }

  // y grid
  ctx.strokeStyle = "#1a2438"; ctx.fillStyle = "#7d8ba3"; ctx.lineWidth = 1; ctx.textAlign = "right";
  for (let g = 0; g <= 4; g++) { const v = lo + ((hi - lo) * g) / 4, y = Math.round(Y(v)) + 0.5; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + plotW, y); ctx.stroke(); ctx.fillText(num(v, Math.abs(hi - lo) < 5 ? 1 : 0), L - 8, y); }
  for (const v of [0, 0.5, 1]) { const y = Math.round(RY(v)) + 0.5; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + plotW, y); ctx.stroke(); ctx.fillText(v.toFixed(1), L - 8, y); }
  ctx.save(); ctx.translate(12, ry0 + riskH / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = "center"; ctx.fillText("risk", 0, 0); ctx.restore();
  ctx.save(); ctx.translate(12, TOP + plotH / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = "center"; ctx.fillText(s.unit, 0, 0); ctx.restore();

  // x ticks
  ctx.textAlign = "center";
  const stepsPerH = Math.round(3600e3 / STEP_MS), every = win <= 144 ? 3 : win <= 288 ? 6 : 24;
  for (let k = i0; k <= i1; k++) {
    const d = new Date(T[k]); if (d.getUTCMinutes() !== 0 || d.getUTCHours() % every !== 0) continue;
    const x = Math.round(X(k)) + 0.5, mid = d.getUTCHours() === 0;
    ctx.strokeStyle = mid ? "#2a3856" : "#141d30"; ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, ry0 + riskH); ctx.stroke();
    ctx.fillStyle = mid ? "#a3b1c9" : "#7d8ba3"; ctx.fillText(mid ? fmtDay(T[k]) : `${String(d.getUTCHours()).padStart(2, "0")}:00`, x, CH - 9);
  }
  void stepsPerH;

  ctx.save(); ctx.beginPath(); ctx.rect(L, 0, plotW, CH); ctx.clip();
  // event bands for this device
  events.filter((e) => (e.sensor === s.id || (Array.isArray(e.sensors) ? e.sensors.includes(s.id) && e.sensors[0] === s.id || e.sensors.includes(s.id) && s.device.sensors.some((x) => x.id === e.sensor) : e.sensor === s.device.id)) && e.b >= i0 && e.a <= i1).forEach((e, n) => {
    const xa = X(Math.max(e.a, i0)), xb = X(Math.min(e.b, i1)), tam = e.type === "tamper";
    if (state.plain && tam) return;                   // a plain dashboard has no idea
    ctx.fillStyle = tam ? "rgba(167,139,250,.07)" : "rgba(251,79,110,.07)"; ctx.fillRect(xa, TOP, Math.max(2, xb - xa), plotH);
    ctx.fillStyle = tam ? "#c4b5fd" : "#ff8fa5"; ctx.textAlign = "left"; ctx.font = "600 11px Inter, system-ui, sans-serif";
    ctx.fillText(`${e.id} · ${tam ? "manipulation" : "real fault"}`, Math.max(xa, L) + 6, TOP + 9 + (n % 2) * 14); ctx.font = "11px Inter, system-ui, sans-serif";
  });
  // trust shading
  if (!state.plain) for (const lvl of [1, 2]) { let a = -1; for (let k = i0; k <= i1 + 1; k++) { const on = k <= i1 && s.trust[k] === lvl; if (on && a < 0) a = k; if (!on && a >= 0) {
    const xa = X(a - 0.5), xb = X(k - 0.5); ctx.fillStyle = lvl === 2 ? hatch : "rgba(196,181,253,.08)"; ctx.fillRect(xa, TOP, xb - xa, plotH); ctx.fillRect(xa, ry0, xb - xa, riskH);
    ctx.fillStyle = lvl === 2 ? "#a78bfa" : "#c4b5fd"; ctx.fillRect(xa, TOP + plotH - 3, xb - xa, 3); a = -1; } } }
  // expected
  ctx.setLineDash([5, 4]); ctx.strokeStyle = "#8b9ab3"; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let k = i0; k <= i1; k++) { const x = X(k), y = Y(s.expected[k]); k === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke(); ctx.setLineDash([]);
  // measured
  ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.strokeStyle = "#e8eef8"; ctx.beginPath();
  for (let k = i0; k <= i1; k++) { const x = X(k), y = Y(s.values[k]); k === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke();
  if (!state.plain) { ctx.strokeStyle = "#b9a4ff"; ctx.beginPath(); let pen = false; for (let k = i0; k <= i1; k++) { if (s.trust[k] === 2) { const x = X(k), y = Y(s.values[k]); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; } else pen = false; } ctx.stroke(); }
  // risk lines
  const line = (arr, color, w, dash) => { ctx.setLineDash(dash || []); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); for (let k = i0; k <= i1; k++) { const x = X(k), y = RY(arr[k]); k === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); } ctx.stroke(); ctx.setLineDash([]); };
  line(s.naive_risk, "#ff8fa5", state.plain ? 2.2 : 1.4, state.plain ? null : [4, 3]);
  if (!state.plain) line(s.risk, "#5ee6d0", 2.2);
  ctx.restore();

  // cursor
  const xc = Math.round(X(i)) + 0.5; ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xc, TOP - 6); ctx.lineTo(xc, ry0 + riskH); ctx.stroke();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(xc, Y(s.values[i]), 4, 0, 7); ctx.fill();
  ctx.fillStyle = state.plain ? "#ff8fa5" : "#5ee6d0"; ctx.beginPath(); ctx.arc(xc, RY(state.plain ? s.naive_risk[i] : s.risk[i]), 4, 0, 7); ctx.fill();
}
canvas.addEventListener("click", (e) => {
  if (!geom) return; const r = canvas.getBoundingClientRect(), f = clamp((e.clientX - r.left - geom.L) / geom.plotW);
  seek(Math.round(geom.i0 + f * (geom.i1 - geom.i0)));
});

/* ---------------------------------------------------------------- report */
const bar = (x, color) => `<div class="meter"><i style="width:${clamp(x) * 100}%;${color ? "background:" + color : ""}"></i></div>`;
const checkRow = (ch) => { const sc = ch.score, cls = sc == null ? "" : sc < 0.34 ? "bad" : sc < 0.75 ? "mid" : "good";
  return `<li class="${cls}"><span class="cn">${esc(checkName(ch.name))}</span><span class="cs">${sc == null ? "" : num(sc, 2)}</span>${bar(sc ?? 0)}<span class="cr">${esc(sentence(ch.reason))}</span></li>`; };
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
  $("report-at").textContent = state.plain ? "" : rep ? `signed ${fmtT(rep.t)}` : "live, not signed";
  if (state.plain) {
    $("report").innerHTML = `<div class="r-head"><span class="name">${esc(s.label)}</span><span class="chip verdict v-${c.v}">${VERDICTS[c.v]}</span><span class="chip">not checked</span></div>
      <div class="r-next v-${c.v}"><b>${VERDICTS[c.v]}.</b> ${esc(nextStep(c.v, 0))}</div>
      <p class="r-note">A plain dashboard computes the same risk from the raw reading. It has no provenance, liveness, physics or agreement check, so it cannot tell a healthy asset from a forged signal.</p>
      <p class="r-plain">TrustSense at this moment: <span class="chip verdict v-${s.verdict[i]}">${VERDICTS[s.verdict[i]]}</span><span class="chip trust t-${s.trust[i]}">${TRUST[s.trust[i]]}</span></p>`;
    return;
  }
  if (!rep) {
    const lc = liveChecks(s, i), nv = s.naive_verdict[i];
    $("report").innerHTML = `<div class="r-head"><span class="name">${esc(s.label)}</span><span class="chip verdict v-${c.v}">${VERDICTS[c.v]}</span><span class="chip trust t-${c.t}">${TRUST[c.t]}</span></div>
      <div class="r-next v-${c.v}"><b>${VERDICTS[c.v]}.</b> ${esc(nextStep(c.v, c.t))}</div>
      ${["A", "Q", "C", "S"].every((k) => Array.isArray(s[k]))
        ? `<dl class="aqcs">${[["A", "Anomaly", "How unusual the heat is for this sensor"], ["Q", "Quality", "How clean the signal is"], ["C", "Confirm", "Independent sources that confirm it"], ["S", "Stable", "Share of noisy re-runs with the same verdict"]]
            .map(([k, n, tip]) => `<div title="${esc(tip)}"><dt><span><abbr>${k}</abbr> ${n}</span><b>${num(s[k][i], 2)}</b></dt><dd>${bar(s[k][i])}</dd></div>`).join("")}</dl>
           <div class="r-foot" style="margin-top:12px"><div class="row"><span>Risk</span><span class="num" style="color:${VERDICT_COLORS[c.v]}">${num(c.r, 2)}</span></div></div>`
        : `<dl class="aqcs one"><div><dt><span>Risk</span><b>${num(c.r, 2)}</b></dt><dd>${bar(c.r, VERDICT_COLORS[c.v])}</dd></div></dl>`}
      ${lc ? `<ul class="checks">${lc.map(checkRow).join("")}</ul>` : ""}
      ${nv !== c.v ? `<p class="r-plain">A plain dashboard shows <span class="chip verdict v-${nv}">${VERDICTS[nv]}</span>${nv < c.v ? " and would miss this." : " and would raise a false alarm."}</p>` : ""}
      <p class="r-note">Signed Trust Reports are issued when a device raises an alarm. No signed report for ${esc(s.id)} in the last 12 hours.</p>`;
    return;
  }
  const v = rep.verdict, nv = rep.naive_verdict, tr = rep.trust ?? c.t;
  const M = [["A", "Anomaly", rep.A_source ? `How unusual the heat is for this sensor (${rep.A_source})` : "How unusual the heat is for this sensor", rep.A], ["Q", "Quality", "How clean the signal is", rep.Q], ["C", "Confirm", "Independent sources that confirm it", rep.C], ["S", "Stable", `Share of ${rep.monte_carlo_runs || 200} noisy re-runs with the same verdict`, rep.S]];
  $("report").innerHTML = `<div class="r-head"><span class="name">${esc(rep.sensor)}</span><span class="chip verdict v-${v}">${VERDICTS[v]}</span><span class="chip trust t-${tr}">${TRUST[tr]}</span></div>
    <div class="r-next v-${v}"><b>${VERDICTS[v]}.</b> ${esc(rep.next_step || nextStep(v, tr))}</div>
    <dl class="aqcs">${M.map(([k, n, tip, x]) => `<div title="${esc(tip)}"><dt><span><abbr>${k}</abbr> ${n}</span><b>${num(x, 2)}</b></dt><dd>${bar(x)}</dd></div>`).join("")}</dl>
    ${rep.A_source ? `<p class="r-note" style="margin-top:8px">A is ${esc(rep.A_source)}.</p>` : ""}
    <ul class="checks">${(rep.checks || []).map(checkRow).join("")}</ul>
    ${nv != null ? `<p class="r-plain">A plain dashboard shows <span class="chip verdict v-${nv}">${VERDICTS[nv]}</span>${nv < v ? " and would miss this." : nv > v ? " and would raise a false alarm." : "."}</p>` : ""}
    <div class="r-foot"><div class="row"><span>Risk</span><span class="num">${num(rep.risk, 2)}</span></div>
      <div class="row"><span>ed25519 signature</span><span class="hash" title="${esc(rep.signature)}">${esc(short(rep.signature, 10))}</span></div>
      <div class="row"><span>Ledger hash</span><span class="hash" title="${esc(rep.ledger_hash)}">${esc(short(rep.ledger_hash, 10))}</span></div></div>`;
}

/* ---------------------------------------------------------------- alarms */
let alarmKey = "";
function paintAlarms() {
  const src = state.plain ? alarmsPlain : alarmsTS, now = T[state.i] + STEP_MS / 2, shown = src.filter((a) => a.t <= now);
  const key = `${state.plain}|${shown.length}`; if (key === alarmKey) return; alarmKey = key;
  $("alarm-count").textContent = `${shown.length} of ${src.length}`;
  $("alarms").innerHTML = shown.length ? shown.slice().reverse().map((a) => `<li><button type="button" class="v-${a.verdict}" data-n="${src.indexOf(a)}">
      <span class="when">${fmtT(a.t)} · ${esc(a.sensor)} <span class="chip verdict v-${a.verdict}">${VERDICTS[a.verdict]}</span>${a.trust == null ? "" : `<span class="chip trust t-${a.trust}">${TRUST[a.trust]}</span>`}</span>
      <span class="ttl">${esc(a.title)}</span><span class="why">${esc(a.reason)}</span></button></li>`).join("")
    : `<li class="empty">No alarms yet. Press play or pick a demo moment.</li>`;
}
$("alarms").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; const a = (state.plain ? alarmsPlain : alarmsTS)[+b.dataset.n];
  if (a.rep) { const rs = sensorsOf(a.rep.sensor)[0]; if (rs) state.sel = rs; setPlaying(false); return seek(idxOf(a.rep.t)); }
  if (a.s) state.sel = a.s; seek(Math.min(N - 1, a.i + 1));
});

/* ---------------------------------------------------------------- static panels */
function imgOr(src, alt, label) {
  const ph = `<div class="placeholder" role="img" aria-label="${esc(alt)}">${esc(label)}<br>image not delivered yet</div>`;
  if (!src) return ph;
  return `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" onerror="this.outerHTML=this.dataset.ph" data-ph="${esc(ph)}">`;
}
function diffHash(a, b) { a = String(a || ""); b = String(b || ""); let out = ""; for (let k = 0; k < b.length; k++) out += a[k] === b[k] ? esc(b[k]) : `<span class="diff">${esc(b[k])}</span>`; return out; }
function buildStatic() {
  const site = D.meta.site;
  $("site").textContent = `${site.name} · ${Math.abs(site.lat).toFixed(3)}°${site.lat >= 0 ? "N" : "S"} ${Math.abs(site.lon).toFixed(3)}°${site.lon >= 0 ? "E" : "W"}`;
  mountBadges($("badges"));
  const lg = D.ledger || {};
  $("ledger-chip").innerHTML = `<span class="dot" style="color:${lg.verified ? "var(--ok)" : "var(--act)"}"></span>Ledger ${lg.verified ? "verified" : "NOT verified"}`;
  $("ledger").innerHTML = `<dl class="kv-list" style="margin-top:0"><dt>Status</dt><dd><span class="chip verdict v-${lg.verified ? 0 : 3}">${lg.verified ? "chain and signatures verify" : "verification failed"}</span></dd>
    <dt>Entries</dt><dd class="num">${lg.entries != null ? Number(lg.entries).toLocaleString("en") : "–"}</dd>
    <dt>Head</dt><dd class="hash" title="${esc(lg.head)}">${esc(short(lg.head, 14))}</dd>
    <dt>Public key</dt><dd class="hash" title="${esc(lg.public_key)}">${esc(short(lg.public_key, 14))}</dd></dl>
    <div class="cmd">$ python trust/ledger.py verify<br><b>${lg.verified ? "OK" : "FAILED"}</b> · ${lg.entries ?? "–"} entries · head ${esc(short(lg.head, 6))}</div>
    ${Array.isArray(lg.tail) && lg.tail.length ? `<details class="more"><summary>Last ${Math.min(6, lg.tail.length)} ledger entries</summary><ul class="tail">${lg.tail.slice(-6).reverse().map((e) => `<li><span class="num">#${esc(e.seq)}</span> <span class="chip">${esc(e.kind || "")}</span> ${esc(e.name || "")}<br><span class="hash">${esc(short(e.entry_hash || e.sha256, 14))}</span></li>`).join("")}</ul></details>` : ""}`;
  if (D.meta.disclaimer) $("ledger").insertAdjacentHTML("beforeend", `<p class="r-note">${esc(D.meta.disclaimer)}</p>`);
  $("sources").innerHTML = (D.meta.sources || []).map((s) => `<li><b>${esc(s.name)}</b><span>${esc(s.service || "")} · via ${esc(s.via || "–")}</span>${s.sha256 ? `<span class="hash" title="${esc(s.sha256)}">sha256 ${esc(short(s.sha256, 10))}</span>` : ""}</li>`).join("");

  // scene
  const sc = D.scene || {}, ls = sc.landsat || {}, ck = ls.check || {}, s2 = sc.s2 || {}, ems = sc.ems || {};
  const s3list = Array.isArray(sc.s3) ? sc.s3 : sc.s3 ? [sc.s3] : [], s3 = s3list[0] || {};
  const s3sum = typeof s3.checksum === "object" && s3.checksum ? Object.entries(s3.checksum).map(([k, v]) => `${k} ${v}`).join(" · ") : s3.checksum || "";
  const burned = s2.burned_ha ?? Math.max(0, ...Object.entries(s2).filter(([k, v]) => /^burned_ha/.test(k) && !/raw/.test(k) && typeof v === "number").map(([, v]) => v));
  $("scene-id").textContent = ls.id ? `${ls.id}` : "";
  const same = ls.sha256 && ls.tampered_sha256 && ls.sha256 === ls.tampered_sha256;
  const range = ls.min_c != null ? `colour scale ${num(ls.min_c, 0)} to ${num(ls.max_c, 0)} °C` : "";
  const ckRows = Object.entries(ck).filter(([k]) => k !== "reason").map(([k, v]) => `<dt>${esc(k.replace(/_/g, " "))}</dt><dd>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</dd>`).join("");
  const list = (arr) => Array.isArray(arr) && arr.length ? `<ul class="checks compact">${arr.map(checkRow).join("")}</ul>` : "";
  const box = ls.patch && ls.size_px ? `<i class="patch" style="left:${(ls.patch.x / ls.size_px[0]) * 100}%;top:${(ls.patch.y / ls.size_px[1]) * 100}%;width:${(ls.patch.w / ls.size_px[0]) * 100}%;height:${(ls.patch.h / ls.size_px[1]) * 100}%"></i>` : "";
  $("scene").innerHTML = `<div class="scene-figs">
      <figure><div class="imgbox">${imgOr(ls.png, "Landsat surface temperature, as downloaded", "Original scene")}</div><figcaption><b>As downloaded</b><span>${ls.datetime ? fmtT(parseT(ls.datetime)) : ""}${range ? " · " + range : ""}</span><span class="hash" title="${esc(ls.sha256)}">${esc(ls.sha256 || "")}</span></figcaption>${list(ls.checks_genuine)}</figure>
      <figure><div class="imgbox">${imgOr(ls.tampered_png, "Landsat surface temperature with an injected warm patch", "Tampered scene")}${box}</div><figcaption><b>Tampered copy (T5${ls.patch && ls.patch.delta_k ? `, +${num(ls.patch.delta_k, 0)} K patch` : ""})</b><span>same file name, edited pixels</span><span class="hash" title="${esc(ls.tampered_sha256)}">${diffHash(ls.sha256, ls.tampered_sha256)}</span></figcaption>${list(ls.checks_t5)}</figure>
    </div>
    <div class="scene-verdict"><span class="chip ${same ? "verdict v-0" : "trust t-2"}">${same ? "sha256 matches the ledger" : "tampered sha256 does not match the ledger"}</span>${same ? "" : `<span class="chip trust t-2">tampered scene untrusted</span>`}</div>
    ${ck.reason ? `<p class="r-note">${esc(ck.reason)}</p>` : ""}
    ${ckRows ? `<dl class="kv-list">${ckRows}</dl>` : ""}
    ${Array.isArray(ls.checks_t4) ? `<details class="more"><summary>T4 · a different day's scene served under this name${ls.t4_sha256 ? ` <span class="hash">${esc(short(ls.t4_sha256, 8))}</span>` : ""}</summary>${list(ls.checks_t4)}</details>` : ""}
    <div class="thumbs" id="thumbs"></div>
    ${sc.statement ? `<p class="r-note">${esc(sc.statement)}</p>` : ""}
    <dl class="kv-list">${burned ? `<dt>Sentinel-2 dNBR</dt><dd>${Math.round(burned).toLocaleString("en")} ha burned${s2.method ? ` <span class="dim">(${esc(s2.method)})</span>` : ""}</dd>` : ""}
      ${s3.name ? `<dt>Sentinel-3 trace</dt><dd class="hash">${esc(s3.name)}<br>id ${esc(s3.id || "")}${s3sum ? "<br>" + esc(s3sum) : ""}${s3list.length > 1 ? `<br>+ ${s3list.length - 1} more catalogue record${s3list.length > 2 ? "s" : ""}` : ""}</dd>` : ""}
      ${ems.code ? `<dt>Copernicus EMS</dt><dd>${ems.url ? `<a href="${esc(ems.url)}" rel="noopener">${esc(ems.code)}</a>` : esc(ems.code)} · ${esc(ems.name || "")}${ems.activationTime ? " · activated " + esc(String(ems.activationTime).slice(0, 16).replace("T", " ")) + " UTC" : ""}</dd>` : ""}</dl>`;
  [[s2.pre_png, "Sentinel-2 SWIR, before"], [s2.fire_png, "Sentinel-2 SWIR, fire"], [s2.dnbr_png, "Burn severity (dNBR)"]].filter((f) => f[0]).forEach(([src, cap]) => {
    const im = new Image(); im.alt = cap; im.onload = () => { const f = document.createElement("figure"); f.append(im); f.insertAdjacentHTML("beforeend", `<figcaption>${esc(cap)}</figcaption>`); $("thumbs").append(f); }; im.src = src;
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
  $("sweep").innerHTML = sweeps.map((s) => `<span class="chip" title="${esc(s.direction || s.label || "Smallest magnitude TrustSense detects")}">${esc(s.case)} ${typeof s.smallest_detected === "number" ? "caught from" : ""} <b style="color:var(--text);margin-left:4px">${s.smallest_detected == null ? "not caught" : typeof s.smallest_detected === "number" ? esc(s.smallest_detected) + " " + esc(s.unit || "") : esc(s.smallest_detected)}</b></span>`).join("");

  // scrubber decorations
  $("range").max = N - 1;
  $("ticks").innerHTML = events.map((e) => `<i class="${e.type === "tamper" ? "tamper" : "fault"}" style="left:${(e.a / (N - 1)) * 100}%;width:${((e.b - e.a) / (N - 1)) * 100}%" title="${esc(e.id)} ${esc(e.title)}"></i>`).join("");
  let days = ""; for (let k = 0; k < N; k++) { const d = new Date(T[k]); if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) days += `<span style="left:${(k / (N - 1)) * 100}%">${fmtDay(T[k])}</span>`; }
  $("days").innerHTML = days;
  $("moments").innerHTML = Object.entries(MOMENTS).map(([k, m]) => `<button class="btn btn-sm" type="button" data-m="${esc(k)}" title="${esc(m.title)}"><kbd>${esc(k)}</kbd> ${esc(m.label)}</button>`).join("") || `<span class="dim small">No demo moments in the data.</span>`;
  $("moments").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) jump(b.dataset.m); });
  $("keys-moments").innerHTML = Object.keys(MOMENTS).map((k) => `<kbd>${esc(k)}</kbd>`).join("");
}

/* ---------------------------------------------------------------- control */
function paint() {
  $("range").value = state.i; $("range").style.setProperty("--fill", `${(state.i / (N - 1)) * 100}%`);
  $("range").setAttribute("aria-valuetext", fmtT(T[state.i]));
  $("clock").textContent = fmtT(T[state.i]);
  paintMap(); paintChips(); paintReadout(); drawChart(); paintReport(); paintAlarms();
}
function seek(i) { state.i = clamp(Math.round(i), 0, N - 1); paint(); }
function select(s) { if (!s) return; state.sel = s; paint(); }
function setPlain(p) {
  state.plain = p; document.body.classList.toggle("plain", p); $("mode-banner").hidden = !p;
  $("mode-trust").setAttribute("aria-pressed", !p); $("mode-plain").setAttribute("aria-pressed", p);
  requestAnimationFrame(() => { sizeChart(); paint(); });
}
function jump(n) { const m = MOMENTS[n]; if (!m) return; setPlaying(false); state.sel = m.s; seek(m.i); }
let timer = null;
function setPlaying(on) {
  state.playing = on; const b = $("play"); b.textContent = on ? "❚❚" : "▶"; b.setAttribute("aria-label", on ? "Pause" : "Play");
  clearInterval(timer);
  if (on) { if (state.i >= N - 1) state.i = 0; timer = setInterval(() => { if (state.i >= N - 1) return setPlaying(false); seek(state.i + state.speed); }, 100); }
}
$("play").addEventListener("click", () => setPlaying(!state.playing));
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
  if (e.key === " ") { if (tag === "BUTTON" || tag === "A" || tag === "SELECT") return; e.preventDefault(); setPlaying(!state.playing); }
  else if (MOMENTS[e.key]) jump(e.key);
  else if (e.key === "p" || e.key === "P") setPlain(!state.plain);
  else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && tag !== "INPUT" && tag !== "SELECT") { e.preventDefault(); seek(state.i + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 6 : 1)); }
});
new ResizeObserver(() => { sizeChart(); drawChart(); }).observe(canvas.parentElement);

/* ---------------------------------------------------------------- boot */
buildStatic(); buildMap(); buildChips(); sizeChart();
const start = MOMENTS[1] || Object.values(MOMENTS)[0] || { i: Math.floor(N / 2), s: sensors[0] };
state.sel = start.s; seek(start.i);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => drawChart());
