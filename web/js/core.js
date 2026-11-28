// Shared helpers for landing and dashboard. Reads window.TS_DATA (contract: PLAN.md section 4).
import { icon, hydrateIcons } from "./icons.js";
export { icon, hydrateIcons };
export const D = window.TS_DATA;
export const IS_SAMPLE = !!window.TS_SAMPLE;

export const VERDICTS = ["OK", "WATCH", "INSPECT", "ACT"];
export const VERDICT_COLORS = ["#42be65", "#f1c21b", "#ff832b", "#fa4d56"];   // Carbon support colours
export const VERDICT_ICONS = ["ok", "watch", "inspect", "act"];
export const TRUST = ["trusted", "suspect", "untrusted"];
export const TRUST_COLORS = ["#a8a8a8", "#be95ff", "#a56eff"];
export const TRUST_ICONS = ["checkmark", "suspect", "untrusted"];
export const MODE_COLORS = { trust: "#78a9ff", plain: "#ff7eb6" };

// Status indicators: every state has its own shape as well as its own colour.
export const verdictTag = (v, cls = "") => `<span class="status verdict v-${v} ${cls}">${icon(VERDICT_ICONS[v], cls.includes("status-sm") ? 14 : 16)}${VERDICTS[v]}</span>`;
export const trustTag = (t, cls = "") => `<span class="status t-${t} ${cls}">${icon(TRUST_ICONS[t], cls.includes("status-sm") ? 14 : 16)}${TRUST[t]}</span>`;

export function parseT(s) {
  if (typeof s !== "string") return NaN;
  let t = s.trim().replace(" ", "T");
  if (!/(Z|[+-]\d\d:?\d\d)$/.test(t)) t += "Z";
  return Date.parse(t);
}

// The pipeline may send verdict/trust as numbers (arrays) or as labels (alarms, reports). Accept both.
export const vNum = (x) => typeof x === "number" ? x : Math.max(0, VERDICTS.indexOf(String(x ?? "").toUpperCase()));
export const tNum = (x) => typeof x === "number" ? x : Math.max(0, TRUST.indexOf(String(x ?? "").toLowerCase()));
const UNITS = { degC: "°C", "deg C": "°C", C: "°C", "W/m2": "W/m²", "W/m^2": "W/m²", degK: "K" };
export const unit = (u) => UNITS[u] || u || "";
export const sentence = (t) => { t = String(t ?? "").trim(); if (!t) return ""; t = t[0].toUpperCase() + t.slice(1); return /[.!?]$/.test(t) ? t : t + "."; };
const CHECK_NAMES = { provenance: "1 · Provenance", liveness: "2 · Liveness", physics: "3 · Physics", agreement: "4 · Agreement", risk: "Risk" };
export const checkName = (n) => CHECK_NAMES[String(n ?? "").toLowerCase()] || String(n ?? "");

export const N = D.times.length;
export const T = D.times.map(parseT);
export const STEP_MS = N > 1 ? T[1] - T[0] : 600000;

export function idxOf(time) {
  const t = typeof time === "number" ? time : parseT(time);
  if (!isFinite(t)) return 0;
  return Math.max(0, Math.min(N - 1, Math.round((t - T[0]) / STEP_MS)));
}

const pad = (n) => String(n).padStart(2, "0");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function fmtT(ms, withDate = true) {
  const d = new Date(ms);
  const hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return withDate ? `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${hm} UTC` : hm;
}
export function fmtDay(ms) { const d = new Date(ms); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; }

// Sensors: ids can repeat (TR-01 temperature + TR-01 load), so the key is id + quantity.
export const sensors = D.sensors.map((s, i) => ({ ...s, unit: unit(s.unit), key: `${s.id}·${s.quantity}`, index: i }));
const idCount = {};
sensors.forEach((s) => { idCount[s.id] = (idCount[s.id] || 0) + 1; });
export const QUANTITY_LABEL = { temperature: "temperature", load: "load", air_temperature: "air temperature", irradiance: "irradiance", global_horizontal_irradiance: "irradiance", wind_speed: "wind", wind: "wind" };
sensors.forEach((s) => {
  const q = QUANTITY_LABEL[s.quantity] || String(s.quantity || "").replace(/_/g, " ");
  s.label = idCount[s.id] > 1 ? `${s.id} ${q}` : s.id;
  s.qlabel = q;
});
export const sensorByKey = Object.fromEntries(sensors.map((s) => [s.key, s]));

// One node on the map per physical device: channels that share a position belong together.
export const devices = [];
sensors.forEach((s) => {
  let d = devices.find((x) => x.id === s.id || (x.x === s.x && x.y === s.y));
  if (!d) { d = { id: s.id, kind: s.kind, x: s.x, y: s.y, sensors: [] }; devices.push(d); }
  d.sensors.push(s); s.device = d;
});
devices.forEach((d) => {
  if (d.sensors.length < 2) return;
  let pre = d.sensors[0].id;
  for (const s of d.sensors) { let k = 0; while (k < pre.length && k < s.id.length && pre[k] === s.id[k]) k++; pre = pre.slice(0, k); }
  pre = pre.replace(/[-_\s·]+$/, "");
  if (pre.length >= 2) d.id = pre;
});

// Channels addressed by a sensor id or by a device id.
export function sensorsOf(id) {
  const exact = sensors.filter((s) => s.id === id);
  if (exact.length) return exact;
  const d = devices.find((x) => x.id === id);
  return d ? d.sensors : [];
}

// Pick the channel of a device that an event or alarm most likely refers to.
export function sensorForEvent(ev) {
  const cands = Array.isArray(ev.sensors) && ev.sensors.length && !sensorsOf(ev.sensor).length ? ev.sensors.flatMap(sensorsOf) : sensorsOf(ev.sensor);
  if (!cands.length) return sensors[0];
  if (cands.length === 1) return cands[0];
  const a = idxOf(ev.start ?? ev.time), b = ev.end ? idxOf(ev.end) : Math.min(N - 1, a + 36);
  let best = cands[0], bestScore = -1;
  for (const s of cands) {
    let sc = 0;
    for (let i = a; i <= b; i++) sc += (s.trust[i] || 0) * 2 + (s.verdict[i] || 0);
    if (sc > bestScore) { bestScore = sc; best = s; }
  }
  return best;
}

export const events = (D.events || []).map((e) => ({ ...e, a: idxOf(e.start), b: idxOf(e.end), tStart: parseT(e.start), tEnd: parseT(e.end) }));
export function eventById(id) { return events.find((e) => e.id === id); }

// Reports are keyed "<sensor>@<time>". Parse once; tolerate any ISO flavour and label or numeric verdicts.
export const reports = Object.entries(D.reports || {}).map(([key, r]) => {
  const at = key.lastIndexOf("@");
  return { ...r, key, sensor: r.sensor || key.slice(0, at), t: parseT(r.time || key.slice(at + 1)),
    verdict: vNum(r.verdict), naive_verdict: r.naive_verdict == null ? null : vNum(r.naive_verdict), trust: r.trust == null ? null : tNum(r.trust) };
}).filter((r) => isFinite(r.t)).sort((a, b) => a.t - b.t);
export const reportByKey = Object.fromEntries(reports.map((r) => [r.key, r]));

// Latest signed report for this sensor (or its device) at or before `ms`, within maxAge.
export function reportAt(sensor, ms, maxAgeMs = 12 * 3600e3) {
  const ids = typeof sensor === "string" ? [sensor] : [sensor.id];
  let best = null;
  for (const r of reports) {
    if (!ids.includes(r.sensor) || r.t > ms + STEP_MS / 2) continue;
    if (ms - r.t <= maxAgeMs) best = r;
  }
  return best;
}

// Check findings active for a sensor at step i (optional field `findings`).
export const findings = (D.findings || []).map((f) => ({ ...f, check: String(f.check || "").toLowerCase() }));
export function findingsAt(sensorId, i) { return findings.filter((f) => f.sensor === sensorId && i >= f.i0 && i <= f.i1); }

export function deviceState(dev, i, plain) {
  let v = 0, t = 0, r = 0;
  for (const s of dev.sensors) {
    v = Math.max(v, (plain ? s.naive_verdict[i] : s.verdict[i]) || 0);
    r = Math.max(r, (plain ? s.naive_risk[i] : s.risk[i]) || 0);
    if (!plain) t = Math.max(t, s.trust[i] || 0);
  }
  return { verdict: v, trust: t, risk: r };
}

export const pct = (x, digits = 0) => (x == null || !isFinite(x)) ? "–" : `${(x <= 1.0001 ? x * 100 : x).toFixed(digits)}%`;
export const num = (x, digits = 1) => (x == null || !isFinite(x)) ? "–" : Number(x).toFixed(digits);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const short = (h, n = 10) => { h = String(h ?? ""); return h.length > 2 * n + 1 ? `${h.slice(0, n)}…${h.slice(-n)}` : h; };

// Bounding box of device coordinates, for normalising the park layout.
export const bbox = (() => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  devices.forEach((d) => { x0 = Math.min(x0, d.x); x1 = Math.max(x1, d.x); y0 = Math.min(y0, d.y); y1 = Math.max(y1, d.y); });
  if (!isFinite(x0)) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
  return { x0, x1, y0, y1, w: Math.max(1e-6, x1 - x0), h: Math.max(1e-6, y1 - y0) };
})();

export function mountBadges(el) {
  if (!el) return;
  el.insertAdjacentHTML("beforeend", `<span class="tag tag-warn" title="Park sensors are simulated on top of real Copernicus weather">Simulated sensor data</span>`);
  if (IS_SAMPLE) el.insertAdjacentHTML("beforeend", `<span class="tag tag-red" title="Pipeline output not found; showing bundled sample">Sample data</span>`);
}
