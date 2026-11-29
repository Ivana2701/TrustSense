// Landing page: static sections rendered from TS_DATA, plus a scroll-driven Three.js stage
// (globe with real orbits -> descent to the site -> map of Bulgaria -> acts 1-3 as one diagram, see story.js).
import {
  D, sensors, devices, events, eventById, idxOf, T, N, fmtT, VERDICTS, VERDICT_COLORS, TRUST, TRUST_COLORS,
  deviceState, bbox, mountBadges, pct, num, esc, short, sensorForEvent, sensorsOf, checkName, sentence,
} from "./core.js";
import { createStory } from "./story.js";

const $ = (id) => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

/* ------------------------------------------------------------------ story from data */
const T6 = eventById("T6"), F1 = eventById("F1");
const focus = T6 ? sensorForEvent(T6) : (sensors.find((s) => s.kind === "inverter") || sensors[0]);
let iSwap = T6 ? T6.a : -1;
if (iSwap < 0) { iSwap = focus.trust.findIndex((t, i) => t === 2 && focus.verdict[i] > focus.naive_verdict[i]); if (iSwap < 0) iSwap = Math.floor(N / 2); }
const swapEnd = T6 ? T6.b : Math.min(N - 1, iSwap + 60);
let iShow = -1;
for (let i = iSwap; i <= swapEnd; i++) if (focus.trust[i] === 2 && focus.verdict[i] >= 2 && focus.naive_verdict[i] === 0) { iShow = i; break; }
if (iShow < 0) for (let i = iSwap; i <= swapEnd; i++) if (focus.trust[i] > 0 && focus.verdict[i] > focus.naive_verdict[i]) { iShow = i; break; }
if (iShow < 0) iShow = Math.min(N - 1, iSwap + 9);
iShow = Math.min(swapEnd, iShow + 3);
const iStart = Math.max(0, (F1 ? F1.a : iSwap - 18) - 12);

function renderStory() {
  const site = D.meta.site;
  $("site-name").textContent = `${site.name}`;
  $("site-coords").textContent = `${Math.abs(site.lat).toFixed(3)}° ${site.lat >= 0 ? "N" : "S"} · ${Math.abs(site.lon).toFixed(3)}° ${site.lon >= 0 ? "E" : "W"} · ${site.label || "simulated park"}`;
  $("n-tle").textContent = (D.orbits || []).length;
  let peak = 0;
  for (let i = iStart; i < iSwap; i++) peak = Math.max(peak, focus.values[i] - focus.expected[i]);
  $("act1-title").textContent = `${focus.id} starts to overheat.`;
  $("act1-body").textContent = `${fmtT(F1 ? F1.tStart : T[iStart])}: ${focus.id} climbs ${num(peak, 0)} ${focus.unit === "°C" ? "K" : focus.unit} above what air temperature and irradiance explain. The rise is slow and physically plausible, so the signal stays trusted and the alarm is real.`;
  const nv = focus.naive_verdict[iShow], v = focus.verdict[iShow], tr = focus.trust[iShow];
  $("act2-body").textContent = `${fmtT(T[iSwap])}: ${T6 ? T6.title : focus.id + " is tampered with"}. A dashboard that believes its sensors now reads ${VERDICTS[nv]} for ${focus.id}. The fault is still there.`;
  $("act3-body").textContent = `${T6 && T6.check ? checkName(T6.check) + ": " : ""}${T6 && T6.reason ? sentence(T6.reason) : "The signal fails the trust checks."} TrustSense marks ${focus.id} ${TRUST[tr]} and holds the verdict at ${VERDICTS[v]}.`;
}

/* ------------------------------------------------------------------ static sections */
function renderSections() {
  mountBadges($("badges"));
  const R = D.results || {}, methods = R.methods || [];
  const us = methods.find((m) => /^ts$|trust/i.test(m.id) || /trustsense/i.test(m.name)) || methods[methods.length - 1];
  const others = methods.filter((m) => m !== us);
  const best = (k, dir = 1) => others.filter((m) => m[k] != null).reduce((b, m) => (b == null || dir * m[k] > dir * b[k] ? m : b), null);
  const cnt = (x) => (x == null ? "–" : x <= 1.0001 && !Number.isInteger(x) || x <= 1 ? pct(x) : String(x));
  const hf = (m) => (m.hidden_faults_total != null ? `${m.hidden_faults_caught} of ${m.hidden_faults_total}` : cnt(m.hidden_faults_caught));
  if (us) {
    const bT = best("tamper_recall"), bH = best("hidden_faults_caught"), bF = best("false_alarms_per_week", -1);
    $("results-lead").textContent = `${R.weeks ?? "–"} weeks of real 2025 weather, injected faults and manipulations with known ground truth, four methods.`;
    $("stats").innerHTML = [
      ["hero-stat", pct(us.tamper_recall), "of manipulations caught", bT && bT.tamper_recall != null ? `best baseline: ${pct(bT.tamper_recall)} (${esc(bT.name)})` : "baselines have no trust checks"],
      ["", hf(us), us.hidden_faults_total != null || us.hidden_faults_caught > 1 ? "hidden faults still raised" : "of hidden faults still raised", bH && bH.hidden_faults_caught != null ? `best baseline: ${hf(bH)}` : ""],
      ["", pct(us.fault_recall), "of real faults alarmed", ""],
      ["", num(us.false_alarms_per_week, 1), "false alarms per week", bF ? `best baseline: ${num(bF.false_alarms_per_week, 1)}` : ""],
    ].map(([c, b, s, sm]) => `<div class="card stat ${c}"><b>${b}</b><span>${s}</span><small>${sm}</small></div>`).join("");
    const bar = (x) => `<div class="bar-cell"><div class="meter"><i style="width:${clamp(x <= 1.0001 ? x : x / 100) * 100}%"></i></div><span>${pct(x)}</span></div>`;
    $("methods").innerHTML = `<thead><tr><th>Method</th><th>Manipulations caught</th><th>Precision</th><th>Real faults alarmed</th><th>Hidden faults raised</th><th>False alarms / week</th></tr></thead><tbody>` +
      methods.map((m) => `<tr class="${m === us ? "is-us" : ""}"><td>${esc(m.name)}</td><td>${bar(m.tamper_recall)}</td><td>${pct(m.tamper_precision)}</td><td>${pct(m.fault_recall)}</td><td>${hf(m)}</td><td>${num(m.false_alarms_per_week, 1)}</td></tr>`).join("") + `</tbody>`;
  } else { $("results-lead").textContent = "Evaluation results are not available yet."; }
  const CASE = { J1: "Injected jump", T1: "Clock shift", T3: "Wrong units", T4: "Swapped layer", T5: "Patched scene", T6: "Replayed neighbour", T7: "Frozen value" };
  const sweeps = (R.sweep && R.sweep.length) ? R.sweep : ((D.scene || {}).sweep || []);
  $("sweep").innerHTML = sweeps.map((s) => {
    const p = s.points || [];
    let spark = "";
    if (p.length > 1) {
      const pts = p.map((q, i) => `${(i / (p.length - 1)) * 100},${34 - clamp(q.rate) * 30}`).join(" ");
      spark = `<svg viewBox="0 0 100 36" preserveAspectRatio="none" role="img" aria-label="Detection rate by magnitude"><polyline points="${pts}" fill="none" stroke="#5ee6d0" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
    }
    return `<div class="card"><span class="chip trust t-2">${esc(s.case)}</span> <span class="muted small">${esc(CASE[s.case] || "")}</span>${s.direction || s.label ? `<span class="dim small sweep-cap">${esc(s.direction || s.label)}</span>` : ""}<b>${s.smallest_detected == null ? "not caught" : esc(s.smallest_detected)} <small>${typeof s.smallest_detected === "number" ? esc(s.unit || "") : ""}</small></b>${spark}</div>`;
  }).join("");

  const notes = Array.isArray(R.notes) ? R.notes : R.notes ? [R.notes] : [];
  $("results-notes").innerHTML = notes.length ? `<h3>How to read these numbers</h3><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  $("sources").innerHTML = (D.meta.sources || []).map((s) => `<article class="card source"><h3>${esc(s.name)}</h3>
    <p class="meta">${esc(s.service || "")}${s.dataset ? " · <code>" + esc(s.dataset) + "</code>" : ""}</p>
    <p class="meta">via ${esc(s.via || "–")}${s.retrieved_at ? " · " + esc(String(s.retrieved_at).slice(0, 16).replace("T", " ")) + " UTC" : ""}</p>
    ${s.sha256 ? `<p class="hash" title="${esc(s.sha256)}">sha256 ${esc(short(s.sha256, 12))}</p>` : ""}</article>`).join("");

  const sc = D.scene || {}, ems = sc.ems || {}, s2 = sc.s2 || {};
  if (ems.code) {
    $("ems-code").textContent = ems.code;
    const when = ems.activationTime ? fmtT(Date.parse(ems.activationTime.replace(/Z?$/, "Z"))) : "";
    $("ems-text").innerHTML = `${esc(ems.name || "Rapid Mapping activation")}${when ? ", activated " + when : ""}. Ground truth for the fire. ${ems.url ? `<a href="${esc(ems.url)}" rel="noopener">Activation page</a>` : ""}`;
  }
  const facts = [];
  if (ems.code) facts.push(`Copernicus EMS mapped it as ${esc(ems.code)}.`);
  const burned = s2.burned_ha ?? Math.max(0, ...Object.entries(s2).filter(([k, v]) => /^burned_ha/.test(k) && !/raw/.test(k) && typeof v === "number").map(([, v]) => v));
  if (burned) facts.push(`Our Sentinel-2 dNBR maps about ${Math.round(burned).toLocaleString("en")} ha burned inside the scene window.`);

  facts.push("When the sky is full of real heat, a quiet fake reading is easy to miss.");
  $("fire-fact").innerHTML = facts.join(" ");
  if (sc.statement) $("fire-fact").closest("p").insertAdjacentHTML("afterend", `<p class="muted statement">${esc(sc.statement)}</p>`);

  // Real imagery, only if the pipeline delivered it.
  const figs = [
    [s2.pre_png, "Before", "Sentinel-2 SWIR composite before the fire"],
    [s2.fire_png, "During", "Sentinel-2 SWIR composite of the active fire"],
    [s2.dnbr_png, "Burned area", burned ? `dNBR burn severity, about ${Math.round(burned).toLocaleString("en")} ha` : "dNBR burn severity"],
  ].filter((f) => f[0]);
  figs.forEach(([src, title, text]) => {
    const fig = document.createElement("figure");
    const img = new Image();
    img.alt = text;
    img.onload = () => { fig.append(img); fig.insertAdjacentHTML("beforeend", `<figcaption><strong>${esc(title)}</strong>${esc(text)}</figcaption>`); $("figs").append(fig); };
    img.src = src;
  });
}

/* ------------------------------------------------------------------ 3D */
const GROUPS = { sentinel: ["Sentinel", "#5ee6d0"], landsat: ["Landsat", "#ffb454"], galileo: ["Galileo", "#8ea8ff"], other: ["Other", "#ffffff"] };
const groupOf = (o) => { const s = `${o.group || ""} ${o.name || ""}`.toLowerCase(); return s.includes("sentinel") ? "sentinel" : s.includes("landsat") ? "landsat" : /galileo|gsat/.test(s) ? "galileo" : "other"; };

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

async function init3D() {
  const THREE = await import("three");
  const { createGlobe } = await import("./globe.js");
  const { Line2 } = await import("three/addons/lines/Line2.js");
  const { LineGeometry } = await import("three/addons/lines/LineGeometry.js");
  const { LineMaterial } = await import("three/addons/lines/LineMaterial.js");
  let SAT = null;
  try { SAT = await import("satellite.js"); } catch (e) { console.warn("satellite.js unavailable, orbits hidden", e); }

  const canvas = $("gl");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  /* ---------- globe: see globe.js ---------- */
  const SWITCH = 0.5;   // stage clock at which the globe hands over to the story diagram
  const globe = createGlobe({ THREE, SAT, Line2, LineGeometry, LineMaterial, renderer, site: D.meta.site, orbits: D.orbits, groups: GROUPS, groupOf, labelHost: $("labels"), legendEl: $("legend"), zoomFrom: 0.09, zoomTo: SWITCH });
  let Wd = 1, Hd = 1;
  function resize() {
    Wd = window.innerWidth; Hd = window.innerHeight;
    renderer.setSize(Wd, Hd, false); globe.resize(Wd, Hd);
  }
  window.addEventListener("resize", resize); resize();

  /* ---------- scroll ---------- */
  const stage = $("stage"), caps = [...document.querySelectorAll(".cap:not(.cap-map)")], veil = $("veil"), nav = $("nav");
  const put = (el, prop, val) => { const c = el.__s || (el.__s = {}); if (c[prop] !== val) { c[prop] = val; el.style[prop] = val; } };
  let p = 0, pSmooth = 0, visible = true;
  function readScroll() {
    const r = stage.getBoundingClientRect(), total = r.height - window.innerHeight;
    p = clamp(-r.top / Math.max(1, total));
    visible = r.bottom > 0;
  }
  window.addEventListener("scroll", readScroll, { passive: true }); readScroll(); pSmooth = p;

  let last = performance.now();
  function frame() {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) return;
    const nowMs = performance.now(), dt = Math.min(0.05, (nowMs - last) / 1000); last = nowMs;
    pSmooth += (p - pSmooth) * Math.min(1, dt * 6);
    if (Math.abs(p - pSmooth) < 2e-5) pSmooth = p;   // come to a complete stop: once scrolling ends, the camera does not creep
    mapPhase.update();
    const P = mapPhase.remap(pSmooth);     // the globe and the story run on their own clock; the map takes the middle of the scroll
    put($("progress"), "width", `${pSmooth * 100}%`);
    nav.classList.toggle("scrolled", P > 0.02);

    // captions
    for (const c of caps) {
      const a = +c.dataset.a, b = +c.dataset.b, f = 0.022;
      const o = clamp((P - a) / f) * clamp((b - P) / f) * (1 - mapPhase.vis());
      put(c, "opacity", o.toFixed(3)); put(c, "visibility", o > 0.01 ? "visible" : "hidden");
      put(c, "transform", `translateY(${((1 - o) * (P < (a + b) / 2 ? 22 : -22)).toFixed(1)}px)`);
    }
    put(veil, "opacity", ease(clamp(1 - (SWITCH - P) / 0.06)).toFixed(3));   // the descent fades to black and stays there: acts 1-3 are a diagram, not a 3D scene
    story.update(P);

    if (P < SWITCH) {
      globe.update(P, dt, Wd, Hd);
      if (!mapPhase.covers()) renderer.render(globe.scene, globe.camera);
    } else globe.hideLabels();
  }
  frame();
}

/* ------------------------------------------------------------------ the map phase (after the zoom, before the park) */
// New scroll progress (0..1 over #stage) -> the old stage clock: the globe ends at G_END, then the map holds the
// scroll from A to B, then the park continues. The map has its own captions (.cap-map, data-na/data-nb).
const mapPhase = (() => {
  const A = 0.30, B = 0.655, G_END = 0.462;
  const layer = $("map-layer"), stageEl = $("stage"), mcaps = [...document.querySelectorAll(".cap-map")];
  let map = null, pn = 0, opacity = 0;
  function ensure() { if (!map && window.TSMap && layer) map = window.TSMap.create(layer); }
  function update() {
    const r = stageEl.getBoundingClientRect(), total = r.height - window.innerHeight;
    pn = clamp(-r.top / Math.max(1, total));
    if (document.documentElement.classList.contains("no-3d")) { ensure(); if (map) { map.setProgress(1); map.resume(); } return; }
    opacity = clamp((pn - (A - 0.03)) / 0.04) * clamp((B + 0.012 - pn) / 0.024);
    layer.style.opacity = opacity.toFixed(3);
    layer.style.visibility = opacity > 0.01 ? "visible" : "hidden";
    layer.classList.toggle("is-live", opacity > 0.6);
    if (pn > A - 0.12 && pn < B + 0.1) ensure();
    if (map) {
      map.setProgress(clamp((pn - A - 0.01) / 0.13));
      if (opacity > 0.01 && r.bottom > 0) map.resume(); else map.pause();
    }
    for (const c of mcaps) {
      const a = +c.dataset.na, b = +c.dataset.nb, f = 0.015, o = clamp((pn - a) / f) * clamp((b - pn) / f);
      c.style.opacity = o; c.style.visibility = o > 0.01 ? "visible" : "hidden";
      c.style.transform = `translateY(${(1 - o) * (pn < (a + b) / 2 ? 22 : -22)}px)`;
    }
  }
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update, { passive: true });
  requestAnimationFrame(update);
  return {
    remap: (x) => x < A ? x / A * G_END : x < B ? G_END : G_END + (x - B) / (1 - B) * (1 - G_END),
    covers: () => opacity >= 0.999,
    vis: () => opacity,
    update,
  };
})();

/* ------------------------------------------------------------------ boot */
renderStory();
renderSections();
const story = createStory({ host: $("story"), focus, iStart, iSwap, iShow, swapEvent: T6 });
const wantsStatic = new URLSearchParams(location.search).has("static");
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const goStatic = () => { document.documentElement.classList.add("no-3d"); story.update(1); };   // static layout shows the diagram in its final state
if (wantsStatic || reduce || !webglOK()) goStatic();
else init3D().catch((e) => { console.error("3D stage failed, using static layout", e); goStatic(); });
