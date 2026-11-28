// Landing page: static sections rendered from TS_DATA, plus a scroll-driven Three.js stage
// (globe with real orbits -> descent to the site -> 3D park coloured by real verdicts).
import {
  D, sensors, devices, events, eventById, idxOf, T, N, fmtT, VERDICTS, VERDICT_COLORS, TRUST, TRUST_COLORS,
  deviceState, bbox, mountBadges, pct, num, esc, short, sensorForEvent, sensorsOf, checkName, sentence,
  verdictTag, trustTag, hydrateIcons, fmtDay, MODE_COLORS,
} from "./core.js";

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
  $("hud-sensor").textContent = focus.id;
}

/* ------------------------------------------------------------------ static sections */
// The swap in one figure: measured against expected on top, the two risk scores underneath. Drawn from TS_DATA.
function drawStory() {
  const host = $("story-plot"), W = Math.max(320, Math.round(host.clientWidth));
  if (!W || !focus) return;
  const s = focus, i0 = Math.max(0, iStart - 24), i1 = Math.min(N - 1, swapEnd + 18);
  const L = 40, R = 12, TOP = 56, vH = W < 560 ? 150 : 210, GAP = 40, rH = 72, BOT = 26, H = TOP + vH + GAP + rH + BOT, pw = W - L - R, ry0 = TOP + vH + GAP;
  const X = (k) => L + ((k - i0) / (i1 - i0)) * pw;
  let lo = Infinity, hi = -Infinity;
  for (let k = i0; k <= i1; k++) { lo = Math.min(lo, s.values[k], s.expected[k]); hi = Math.max(hi, s.values[k], s.expected[k]); }
  lo = Math.floor(lo / 10) * 10; hi = Math.ceil(hi / 10) * 10;
  const Y = (v) => TOP + (1 - (v - lo) / (hi - lo)) * vH, RY = (v) => ry0 + (1 - clamp(v)) * rH;
  const path = (arr, y, pred) => { let d = "", pen = false; for (let k = i0; k <= i1; k++) { if (pred && !pred(k)) { pen = false; continue; } d += `${pen ? "L" : "M"}${X(k).toFixed(1)} ${y(arr[k]).toFixed(1)}`; pen = true; } return d; };
  let g = `<defs><pattern id="st-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="6" fill="rgba(165,110,255,.4)"/></pattern></defs>`;
  for (let n = 0; n <= 4; n++) { const v = lo + ((hi - lo) * n) / 4, y = Math.round(Y(v)) + 0.5; g += `<path d="M${L} ${y}H${W - R}" stroke="#393939"/><text x="${L - 8}" y="${y + 4}" text-anchor="end">${Math.round(v)}</text>`; }
  for (const v of [0, 1]) { const y = Math.round(RY(v)) + 0.5; g += `<path d="M${L} ${y}H${W - R}" stroke="#393939"/><text x="${L - 8}" y="${y + 4}" text-anchor="end">${v}</text>`; }
  g += `<text x="${L}" y="${TOP - 10}">${esc(s.label)}, ${esc(s.unit)}</text><text x="${L}" y="${ry0 - 12}">Risk score</text>`;
  const every = W < 560 ? 12 : 6;
  for (let k = i0; k <= i1; k++) { const d = new Date(T[k]); if (d.getUTCMinutes() || d.getUTCHours() % every) continue; const x = Math.round(X(k)) + 0.5, mid = d.getUTCHours() === 0;
    g += `<path d="M${x} ${ry0 + rH}v4" stroke="#6f6f6f"/><text x="${x}" y="${H - 6}" text-anchor="middle"${mid ? ' class="ann"' : ""}>${mid ? fmtDay(T[k]) : String(d.getUTCHours()).padStart(2, "0") + ":00"}</text>`; }
  // untrusted stretches
  let a = -1;
  for (let k = i0; k <= i1 + 1; k++) { const on = k <= i1 && s.trust[k] === 2; if (on && a < 0) a = k; if (!on && a >= 0) {
    const xa = X(a), w = X(Math.min(k, i1)) - xa; g += `<rect x="${xa}" y="${TOP}" width="${w}" height="${vH}" fill="url(#st-hatch)"/><rect x="${xa}" y="${ry0}" width="${w}" height="${rH}" fill="url(#st-hatch)"/><path d="M${xa} ${TOP + vH}h${w}" stroke="#a56eff" stroke-width="2"/>`; a = -1; } }
  g += `<path d="${path(s.expected, Y)}" fill="none" stroke="#8d8d8d" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  g += `<path d="${path(s.values, Y)}" fill="none" stroke="#f4f4f4" stroke-width="2" stroke-linejoin="round"/>`;
  g += `<path d="${path(s.values, Y, (k) => s.trust[k] === 2)}" fill="none" stroke="#be95ff" stroke-width="2" stroke-linejoin="round"/>`;
  g += `<path d="${path(s.naive_risk, RY)}" fill="none" stroke="${MODE_COLORS.plain}" stroke-width="2" stroke-linejoin="round"/>`;
  g += `<path d="${path(s.risk, RY)}" fill="none" stroke="${MODE_COLORS.trust}" stroke-width="2" stroke-linejoin="round"/>`;
  // annotations
  const mark = (k, text, row) => { const x = Math.round(X(k)) + 0.5, right = x > W - 190; return `<path d="M${x} ${TOP - 44 + row * 18}V${ry0 + rH}" stroke="#f4f4f4" stroke-dasharray="2 3"/><text class="ann" x="${x + (right ? -6 : 6)}" y="${TOP - 32 + row * 18}" text-anchor="${right ? "end" : "start"}">${esc(text)}</text>`; };
  if (F1 && F1.a >= i0) g += mark(F1.a, `${fmtT(F1.tStart, false)} real fault begins`, 0);
  g += mark(iSwap, `${fmtT(T[iSwap], false)} feed replaced`, 1);
  const iEnd = Math.min(i1, iShow + 30);
  if (W >= 560) g += `<text class="halo" x="${X(iEnd)}" y="${RY(s.risk[iEnd]) - 8}" style="fill:${MODE_COLORS.trust}">TrustSense holds ${VERDICTS[s.verdict[iEnd]]}</text><text class="halo" x="${X(iEnd)}" y="${RY(s.naive_risk[iEnd]) - 8}" style="fill:${MODE_COLORS.plain}">Plain dashboard reads ${VERDICTS[s.naive_verdict[iEnd]]}</text>`;
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Measured and expected value of ${esc(s.label)} with the risk score of a plain dashboard and of TrustSense">${g}</svg>`;
}

function renderSections() {
  mountBadges($("badges"));
  // figure
  $("story-title").textContent = T6 ? sentence(T6.title) : `${focus.label}: a manipulated signal`;
  $("story-sub").textContent = "Simulated sensor on real ERA5 weather. Same numbers as the dashboard.";
  $("story-fig").hidden = false;
  drawStory();
  new ResizeObserver(drawStory).observe($("story-plot"));

  const NEXT = D.next_steps || {}, FALL = ["No action.", "Keep watching.", "Send a technician to inspect.", "Act now."];
  $("ladder").innerHTML = VERDICTS.map((_, v) => `<li>${verdictTag(v)}<span>${esc(NEXT[`${v}t`] || FALL[v])}</span></li>`).join("");

  const R = D.results || {}, methods = R.methods || [];
  const us = methods.find((m) => /^ts$|trust/i.test(m.id) || /trustsense/i.test(m.name)) || methods[methods.length - 1];
  const others = methods.filter((m) => m !== us);
  const best = (k, dir = 1) => others.filter((m) => m[k] != null).reduce((b, m) => (b == null || dir * m[k] > dir * b[k] ? m : b), null);
  const cnt = (x) => (x == null ? "–" : x <= 1.0001 && !Number.isInteger(x) || x <= 1 ? pct(x) : String(x));
  const hf = (m) => (m.hidden_faults_total != null ? `${m.hidden_faults_caught} of ${m.hidden_faults_total}` : cnt(m.hidden_faults_caught));
  if (us) {
    const bT = best("tamper_recall"), bH = best("hidden_faults_caught"), bF = best("false_alarms_per_week", -1), bR = best("fault_recall");
    $("results-lead").textContent = `${R.weeks ?? "–"} weeks of real 2025 weather, injected faults and manipulations with known ground truth, four methods.`;
    $("stats").innerHTML = [
      [pct(us.tamper_recall), "of manipulations caught", bT && bT.tamper_recall != null ? `best baseline: ${pct(bT.tamper_recall)} (${esc(bT.name)})` : "baselines have no trust checks"],
      [hf(us), us.hidden_faults_total != null || us.hidden_faults_caught > 1 ? "hidden faults still raised" : "of hidden faults still raised", bH && bH.hidden_faults_caught != null ? `best baseline: ${hf(bH)}` : ""],
      [pct(us.fault_recall), "of real faults alarmed", bR ? `best baseline: ${pct(bR.fault_recall)} (${esc(bR.name)})` : ""],
      [num(us.false_alarms_per_week, 1), "false alarms per week", bF ? `lowest baseline: ${num(bF.false_alarms_per_week, 1)} (${esc(bF.name)})` : ""],
    ].map(([b, sp, sm]) => `<div class="stat"><b>${b}</b><span>${sp}</span><small>${sm}</small></div>`).join("");
    const bar = (x) => x == null ? `<span class="dim">no trust checks</span>` : `<div class="bar-cell"><div class="meter"><i style="width:${clamp(x <= 1.0001 ? x : x / 100) * 100}%"></i></div><span>${pct(x)}</span></div>`;
    $("methods").innerHTML = `<thead><tr><th>Method</th><th>Manipulations caught</th><th>Precision</th><th>Real faults alarmed</th><th>Hidden faults raised</th><th>False alarms / week</th></tr></thead><tbody>` +
      methods.map((m) => `<tr class="${m === us ? "is-us" : ""}"><td>${esc(m.name)}</td><td>${bar(m.tamper_recall)}</td><td>${pct(m.tamper_precision)}</td><td>${bar(m.fault_recall)}</td><td>${hf(m)}</td><td>${num(m.false_alarms_per_week, 1)}</td></tr>`).join("") + `</tbody>`;
  } else { $("results-lead").textContent = "Evaluation results are not available yet."; }
  const CASE = { J1: "Injected jump", T1: "Clock shift", T3: "Wrong units", T4: "Swapped layer", T5: "Patched scene", T6: "Replayed neighbour", T7: "Frozen value" };
  const sweeps = (R.sweep && R.sweep.length) ? R.sweep : ((D.scene || {}).sweep || []);
  $("sweep").innerHTML = sweeps.map((s) => {
    const p = s.points || [];
    let spark = "";
    if (p.length > 1) {
      const xy = p.map((q, i) => [(i / (p.length - 1)) * 100, 52 - clamp(q.rate) * 48]);
      const at = p.findIndex((q) => q.mag === s.smallest_detected);
      spark = `<svg viewBox="0 0 100 56" preserveAspectRatio="none" role="img" aria-label="Detection rate by magnitude, from ${esc(p[0].mag)} to ${esc(p[p.length - 1].mag)} ${esc(s.unit || "")}">
        <path d="M0 52H100" stroke="#525252" vector-effect="non-scaling-stroke"/><path d="M0 4H100" stroke="#393939" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
        ${at >= 0 ? `<path d="M${xy[at][0]} 0V52" stroke="#f4f4f4" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>` : ""}
        <polyline points="${xy.map((q) => q.join(",")).join(" ")}" fill="none" stroke="#78a9ff" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
        ${xy.map((q) => `<path d="M${q[0]} ${q[1]}h0" stroke="#78a9ff" stroke-width="6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`).join("")}</svg>
        <div class="sweep-axis"><span>${esc(p[0].mag)}</span><span>${esc(p[p.length - 1].mag)} ${esc(s.unit || "")}</span></div>`;
    }
    return `<div class="sweep-tile"><h4><code>${esc(s.case)}</code>${esc(CASE[s.case] || "")}</h4><p class="helper sweep-cap">${esc(s.direction || s.label || "")}</p>
      <b>${s.smallest_detected == null ? "not caught" : esc(s.smallest_detected)} <small>${typeof s.smallest_detected === "number" ? esc(s.unit || "") : ""}</small></b>${spark}</div>`;
  }).join("");

  const notes = Array.isArray(R.notes) ? R.notes : R.notes ? [R.notes] : [];
  $("results-notes").innerHTML = notes.length ? `<h3>How to read these numbers</h3><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  const src = D.meta.sources || [];
  $("sources").innerHTML = src.length ? `<thead><tr><th>File</th><th>Service</th><th>Retrieved via</th><th>Retrieved</th><th>sha256</th></tr></thead><tbody>` + src.map((s) => `<tr><td>${esc(s.name)}</td>
    <td>${esc(s.service || "")}${s.dataset ? `<small>${esc(s.dataset)}</small>` : ""}</td><td>${esc(s.via || "–")}</td>
    <td class="num" style="white-space:nowrap">${s.retrieved_at ? esc(String(s.retrieved_at).slice(0, 16).replace("T", " ")) + " UTC" : "–"}</td>
    <td>${s.sha256 ? `<span class="hash" title="${esc(s.sha256)}">${esc(short(s.sha256, 8))}</span>` : "–"}</td></tr>`).join("") + `</tbody>` : "";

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
  if (sc.statement) $("figs").insertAdjacentHTML("afterend", `<p class="statement">${esc(sc.statement)}</p>`);

  // Real imagery, only if the pipeline delivered it. Slots keep the order fixed whichever file loads first.
  const figs = [
    [s2.pre_png, "Before", "Sentinel-2 SWIR composite before the fire"],
    [s2.fire_png, "During", "Sentinel-2 SWIR composite of the active fire"],
    [s2.dnbr_png, "Burned area", burned ? `dNBR burn severity, about ${Math.round(burned).toLocaleString("en")} ha` : "dNBR burn severity"],
  ].filter((f) => f[0]);
  figs.forEach(([src2, title, text]) => {
    const fig = document.createElement("figure"); fig.hidden = true; $("figs").append(fig);
    const img = new Image();
    img.alt = text; img.loading = "lazy";
    img.onload = () => { fig.append(img); fig.insertAdjacentHTML("beforeend", `<figcaption><strong>${esc(title)}</strong>${esc(text)}</figcaption>`); fig.hidden = false; };
    img.onerror = () => fig.remove();
    img.src = src2;
  });

  // header: mark the section being read
  const links = [...document.querySelectorAll(".shell nav a")];
  const spy = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((l) => l.classList.toggle("is-current", l.getAttribute("href") === `#${e.target.id}`)); else links.find((l) => l.getAttribute("href") === `#${e.target.id}`)?.classList.remove("is-current"); }), { rootMargin: "-45% 0px -50% 0px" });
  document.querySelectorAll(".sec[id]").forEach((x) => spy.observe(x));
}

/* ------------------------------------------------------------------ 3D */
const GROUPS = { sentinel: ["Sentinel", "#33b1ff"], landsat: ["Landsat", "#ff832b"], galileo: ["Galileo", "#be95ff"], other: ["Other", "#f4f4f4"] };
const groupOf = (o) => { const s = `${o.group || ""} ${o.name || ""}`.toLowerCase(); return s.includes("sentinel") ? "sentinel" : s.includes("landsat") ? "landsat" : /galileo|gsat/.test(s) ? "galileo" : "other"; };

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

async function init3D() {
  const THREE = await import("three");
  const { EffectComposer } = await import("three/addons/postprocessing/EffectComposer.js");
  const { RenderPass } = await import("three/addons/postprocessing/RenderPass.js");
  const { UnrealBloomPass } = await import("three/addons/postprocessing/UnrealBloomPass.js");
  const { OutputPass } = await import("three/addons/postprocessing/OutputPass.js");
  try { await document.fonts.load('600 30px "IBM Plex Sans"'); } catch { /* labels fall back to the system font */ }
  let SAT = null;
  try { SAT = await import("satellite.js"); } catch (e) { console.warn("satellite.js unavailable, orbits hidden", e); }

  const canvas = $("gl");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(DPR);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const BG = new THREE.Color(0x000000);

  /* ---------- globe scene ---------- */
  const gScene = new THREE.Scene(); gScene.background = BG;
  const gCam = new THREE.PerspectiveCamera(38, 1, 0.01, 400);
  const sunDir = new THREE.Vector3(0.82, 0.46, 0.34).normalize();   // afternoon light over Europe

  const earthMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: null }, useMap: { value: 0 }, sunDir: { value: sunDir } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vP; varying vec3 vW;
      void main(){ vUv=uv; vN=normalize(mat3(modelMatrix)*normal); vP=position; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform sampler2D map; uniform float useMap; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN; varying vec3 vP; varying vec3 vW;
      float h(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }
      float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      float fbm(vec3 p){ float a=.5, s=0.; for(int i=0;i<5;i++){ s+=a*n3(p); p*=2.03; a*=.5; } return s; }
      void main(){
        vec3 col;
        if(useMap>.5){ col=texture2D(map,vUv).rgb; col=pow(col,vec3(1.08))*1.15; }
        else { float l=smoothstep(.5,.56,fbm(vP*2.4)); col=mix(vec3(.015,.06,.16),mix(vec3(.05,.16,.09),vec3(.2,.19,.12),fbm(vP*6.)),l); }
        vec3 n=normalize(vN); vec3 v=normalize(cameraPosition-vW);
        float d=dot(n,sunDir); float day=smoothstep(-.25,.45,d);
        col*=mix(.16,1.,day);
        float fr=pow(1.-max(dot(n,v),0.),3.2);
        col+=vec3(.25,.55,1.)*fr*(.35+.9*day);
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), earthMat);
  gScene.add(earth);
  new THREE.ImageLoader().load("data/img/earth.jpg", (img) => {
    const maxTex = renderer.capabilities.maxTextureSize || 4096;
    let src = img;
    if (img.width > maxTex || img.height > maxTex) {          // downscale on a canvas rather than let the GPU reject it
      const k = Math.min(maxTex / img.width, maxTex / img.height), c = document.createElement("canvas");
      c.width = Math.floor(img.width * k); c.height = Math.floor(img.height * k);
      const cx2 = c.getContext("2d"); cx2.imageSmoothingQuality = "high"; cx2.drawImage(img, 0, 0, c.width, c.height); src = c;
    }
    const tex = new THREE.Texture(src);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
    earthMat.uniforms.map.value = tex; earthMat.uniforms.useMap.value = 1;
    window.__earthTex = { source: [img.width, img.height], used: [src.width, src.height], maxTex, anisotropy: tex.anisotropy };
  }, undefined, () => {});

  const atmo = new THREE.Mesh(new THREE.SphereGeometry(1.085, 96, 64), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { sunDir: { value: sunDir } },
    vertexShader: `varying vec3 vN; varying vec3 vW; void main(){ vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform vec3 sunDir; varying vec3 vN; varying vec3 vW;
      void main(){ vec3 v=normalize(cameraPosition-vW); float i=pow(clamp(.82+dot(normalize(vN),v),0.,1.),3.6);
        float day=smoothstep(-.5,.6,dot(-normalize(vN),sunDir)); gl_FragColor=vec4(vec3(.28,.58,1.)*i*(.5+1.3*day),i); }`,
  }));
  gScene.add(atmo);

  // stars
  {
    const n = 5000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * 6.2832, r = Math.sqrt(1 - u * u), R = 120;
      pos.set([R * r * Math.cos(a), R * u, R * r * Math.sin(a)], i * 3);
      const b = 0.35 + Math.pow(Math.random(), 3) * 1.3, w = Math.random();
      col.set([b * (0.8 + 0.2 * w), b * 0.9, b * (1 - 0.2 * w)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    gScene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false })));
  }

  const ll = (lat, lon, r = 1) => { const a = lat * Math.PI / 180, o = lon * Math.PI / 180; return new THREE.Vector3(r * Math.cos(a) * Math.cos(o), r * Math.sin(a), -r * Math.cos(a) * Math.sin(o)); };
  const site = D.meta.site, siteV = ll(site.lat, site.lon);

  // site marker
  const marker = new THREE.Group();
  marker.position.copy(siteV.clone().multiplyScalar(1.002)); marker.lookAt(siteV.clone().multiplyScalar(2));
  const mkMat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.006, 24), mkMat(0xffffff, 1));
  const ring1 = new THREE.Mesh(new THREE.RingGeometry(0.014, 0.017, 48), mkMat(0xf4f4f4, 0.9));
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.014, 0.016, 48), mkMat(0xf4f4f4, 0.6));
  marker.add(dot, ring1, ring2); gScene.add(marker);

  // orbits
  const sats = [];
  const dispR = (rKm) => 1 + 0.55 * Math.pow(Math.max(0, rKm - 6371) / 6371, 0.6);
  const circleTex = (() => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.3, "rgba(255,255,255,.9)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const t0 = Date.now();
  const SEG = 128;
  if (SAT) {
    for (const o of D.orbits || []) {
      try {
        const rec = SAT.twoline2satrec(o.tle1, o.tle2);
        const periodMin = (2 * Math.PI) / rec.no;
        if (!isFinite(periodMin) || periodMin <= 0) continue;
        const grp = groupOf(o), color = new THREE.Color(GROUPS[grp][1]);
        const eci = new Float32Array(SEG * 3); let ok = true;
        for (let k = 0; k < SEG; k++) {
          const pv = SAT.propagate(rec, new Date(t0 + (k / SEG) * periodMin * 60000));
          const p = pv && pv.position; if (!p || !isFinite(p.x)) { ok = false; break; }
          const r = Math.hypot(p.x, p.y, p.z), s = dispR(r) / r;
          eci.set([p.x * s, p.y * s, p.z * s], k * 3);
        }
        if (!ok) continue;
        const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SEG * 3), 3));
        const line = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: grp === "galileo" ? 0.2 : 0.5, depthWrite: false }));
        gScene.add(line);
        sats.push({ o, rec, grp, color, eci, line, pos: new THREE.Vector3() });
      } catch (e) { /* skip malformed TLE */ }
    }
  }
  const satGeo = new THREE.BufferGeometry();
  satGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(Math.max(1, sats.length) * 3), 3));
  const satCol = new Float32Array(Math.max(1, sats.length) * 3);
  sats.forEach((s, i) => satCol.set([s.color.r * 2.2, s.color.g * 2.2, s.color.b * 2.2], i * 3));
  satGeo.setAttribute("color", new THREE.BufferAttribute(satCol, 3));
  const satPts = new THREE.Points(satGeo, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, map: circleTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  satPts.frustumCulled = false; gScene.add(satPts);

  // labels: every LEO satellite plus one Galileo
  const labelHost = $("labels"); let galLabel = false;
  sats.forEach((s) => {
    if (s.grp === "galileo") { if (galLabel) return; galLabel = true; }
    const el = document.createElement("div"); el.className = "sat-label"; el.style.setProperty("--c", GROUPS[s.grp][1]);
    el.textContent = s.grp === "galileo" ? "GALILEO" : s.o.name.replace(/\s*\(.*\)/, ""); labelHost.append(el); s.label = el;
  });
  const present = [...new Set(sats.map((s) => s.grp))];
  $("legend").innerHTML = present.map((g) => `<li><i style="--c:${GROUPS[g][1]}"></i>${GROUPS[g][0]} · ${sats.filter((s) => s.grp === g).length}</li>`).join("");

  /* ---------- park scene ---------- */
  const pScene = new THREE.Scene(); pScene.background = BG; pScene.fog = new THREE.FogExp2(0x000000, 0.0105);
  const pCam = new THREE.PerspectiveCamera(36, 1, 0.1, 600);
  const hemi = new THREE.HemisphereLight(0xdde1e6, 0x161616, 1.3); pScene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 1.6); sun.position.set(-40, 60, 30); pScene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.95, metalness: 0 }));
  ground.rotation.x = -Math.PI / 2; pScene.add(ground);
  const grid = new THREE.GridHelper(600, 150, 0x393939, 0x1f1f1f); grid.position.y = 0.01; grid.material.transparent = true; grid.material.opacity = 0.55; pScene.add(grid);

  const kW = 58 / Math.max(bbox.w, bbox.h * 1.9, 1e-6);
  const cx = (bbox.x0 + bbox.x1) / 2, cy = (bbox.y0 + bbox.y1) / 2;
  const W = (d) => new THREE.Vector3((d.x - cx) * kW, 0, (d.y - cy) * kW);
  devices.forEach((d) => { d.w = W(d); });
  const ext = { x0: (bbox.x0 - cx) * kW - 7, x1: (bbox.x1 - cx) * kW + 7, z0: (bbox.y0 - cy) * kW - 9, z1: (bbox.y1 - cy) * kW + 9 };

  // panel rows (instanced)
  {
    const pw = 3.5, pd = 1.75, sx = 3.8, sz = 2.7, tmp = new THREE.Object3D(), list = [];
    for (let z = ext.z0; z <= ext.z1; z += sz) for (let x = ext.x0; x <= ext.x1; x += sx) {
      if (devices.some((d) => Math.hypot(d.w.x - x, d.w.z - z) < 2.6)) continue;
      list.push([x, z]);
    }
    const panelMat = new THREE.MeshStandardMaterial({ color: 0x24509a, roughness: 0.3, metalness: 0.55, emissive: 0x001d6c, emissiveIntensity: 0.7 });
    const panels = new THREE.InstancedMesh(new THREE.BoxGeometry(pw, 0.07, pd), panelMat, list.length);
    const legs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), new THREE.MeshStandardMaterial({ color: 0x393939, roughness: 0.6, metalness: 0.6 }), list.length);
    const c = new THREE.Color();
    list.forEach(([x, z], i) => {
      tmp.position.set(x, 0.95, z); tmp.rotation.set(-0.42, 0, 0); tmp.updateMatrix(); panels.setMatrixAt(i, tmp.matrix);
      c.setHSL(0.6, 0.55, 0.42 + Math.random() * 0.12); panels.setColorAt(i, c);
      tmp.position.set(x, 0.35, z + 0.2); tmp.rotation.set(0, 0, 0); tmp.updateMatrix(); legs.setMatrixAt(i, tmp.matrix);
    });
    panels.instanceColor.needsUpdate = true; pScene.add(panels, legs);
  }

  const haloTex = circleTex;
  const labelSprite = (text) => {
    const c = document.createElement("canvas"); c.width = 256; c.height = 64; const x = c.getContext("2d");
    x.font = '600 28px "IBM Plex Sans", sans-serif'; x.textAlign = "center"; x.textBaseline = "middle";
    x.fillStyle = "rgba(22,22,22,.86)"; const w = x.measureText(text).width + 24; x.fillRect(128 - w / 2, 12, w, 40);
    x.fillStyle = "#f4f4f4"; x.fillText(text, 128, 33);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false })); s.scale.set(5.2, 1.3, 1); return s;
  };
  const trOf = devices.find((d) => d.kind === "transformer");
  devices.forEach((d) => {
    const g = new THREE.Group(); g.position.copy(d.w); pScene.add(g); d.g = g;
    const size = d.kind === "transformer" ? [3.2, 3, 2.6] : d.kind === "met" ? [0.5, 0.5, 0.5] : [1.5, 2.1, 1.1];
    d.mat = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.5, metalness: 0.4, emissive: 0x42be65, emissiveIntensity: 0.6 });
    if (d.kind === "met") {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 6, 8), new THREE.MeshStandardMaterial({ color: 0x8d8d8d, roughness: 0.5, metalness: 0.7 })); mast.position.y = 3; g.add(mast);
      d.body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 14), d.mat); d.body.position.y = 6.1;
    } else { d.body = new THREE.Mesh(new THREE.BoxGeometry(...size), d.mat); d.body.position.y = size[1] / 2; }
    g.add(d.body);
    d.top = d.kind === "met" ? 6.6 : size[1];
    d.beamMat = new THREE.MeshBasicMaterial({ color: 0x42be65, transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    d.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.5, 1, 20, 1, true), d.beamMat); g.add(d.beam);
    d.haloMat = new THREE.SpriteMaterial({ map: haloTex, color: 0x42be65, transparent: true, opacity: 0.5, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
    d.halo = new THREE.Sprite(d.haloMat); d.halo.position.y = d.top * 0.7; d.halo.scale.setScalar(6); g.add(d.halo);
    d.ringMat = new THREE.MeshBasicMaterial({ color: 0xa56eff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    d.ring = new THREE.Mesh(new THREE.TorusGeometry(d.kind === "transformer" ? 3.1 : 2.1, 0.07, 8, 64), d.ringMat); d.ring.rotation.x = Math.PI / 2; d.ring.position.y = 0.12; g.add(d.ring);
    d.ring2 = new THREE.Mesh(new THREE.TorusGeometry(d.kind === "transformer" ? 3.1 : 2.1, 0.035, 6, 64), d.ringMat.clone()); d.ring2.rotation.x = Math.PI / 2; d.ring2.position.y = 0.12; g.add(d.ring2);
    // dashed cage: untrusted readings are fenced off
    const cageGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size[0] + 1.3, d.top + 1.2, size[2] + 1.3));
    d.cage = new THREE.LineSegments(cageGeo, new THREE.LineDashedMaterial({ color: 0xbe95ff, dashSize: 0.35, gapSize: 0.22, transparent: true, opacity: 0, depthWrite: false }));
    d.cage.computeLineDistances(); d.cage.position.y = (d.top + 1.2) / 2; g.add(d.cage);
    d.lab = labelSprite(d.id); d.lab.position.y = d.top + 2.1; g.add(d.lab);
    d.cur = { c: new THREE.Color(0x42be65), risk: 0, trust: 0 };
    if (trOf && d !== trOf && d.kind === "inverter") {
      const pts = [d.w.clone().setY(0.05), new THREE.Vector3(d.w.x, 0.05, trOf.w.z), trOf.w.clone().setY(0.05)];
      pScene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x8d8d8d, transparent: true, opacity: 0.35 })));
    }
  });
  const focusDev = devices.find((d) => d.id === focus.id) || devices[0];
  const vColors = VERDICT_COLORS.map((c) => new THREE.Color(c));

  /* ---------- composer ---------- */
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(gScene, gCam); composer.addPass(renderPass);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.6, 0.86); composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let Wd = 1, Hd = 1;
  function resize() {
    Wd = window.innerWidth; Hd = window.innerHeight;
    renderer.setSize(Wd, Hd, false); composer.setPixelRatio(DPR); composer.setSize(Wd, Hd);
    gCam.aspect = pCam.aspect = Wd / Hd; gCam.updateProjectionMatrix(); pCam.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize); resize();

  /* ---------- scroll ---------- */
  const stage = $("stage"), caps = [...document.querySelectorAll(".cap")], hud = $("hud"), veil = $("veil");
  const rail = [...document.querySelectorAll("#rail button")].map((el) => ({ el, a: +el.dataset.a, b: +el.dataset.b, to: +el.dataset.to }));
  rail.forEach((r) => r.el.addEventListener("click", () => {
    const top = stage.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + r.to * (stage.offsetHeight - window.innerHeight), behavior: "smooth" });
  }));
  let p = 0, pSmooth = 0, visible = true;
  function readScroll() {
    const r = stage.getBoundingClientRect(), total = r.height - window.innerHeight;
    p = clamp(-r.top / Math.max(1, total));
    visible = r.bottom > 0;
  }
  window.addEventListener("scroll", readScroll, { passive: true }); readScroll(); pSmooth = p;

  const UP = new THREE.Vector3(0, 1, 0);
  const d0 = siteV.clone().applyAxisAngle(UP, -0.3); d0.y *= 0.82; d0.normalize();   // start: Europe and the Balkans already facing the camera
  const dEnd = siteV.clone().add(new THREE.Vector3(0, -0.2, 0)).normalize();          // arrive slightly from the south
  const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), qm = new THREE.Quaternion();
  q1.setFromUnitVectors(d0, dEnd);

  const SWITCH = 0.5;
  let hudKey = "";
  function setHud(i, plain) {
    const v = plain ? focus.naive_verdict[i] : focus.verdict[i], tr = plain ? 0 : focus.trust[i], r = plain ? focus.naive_risk[i] : focus.risk[i];
    const key = `${i}|${plain}`; if (key === hudKey) return; hudKey = key;
    $("hud-time").textContent = fmtT(T[i]);
    const m = $("hud-mode"); m.textContent = plain ? "Plain dashboard" : "TrustSense"; m.className = `hud-mode ${plain ? "mode-plain" : "mode-trust"}`;
    $("hud-verdict").innerHTML = verdictTag(v, "status-sm");
    $("hud-trust").innerHTML = plain ? `<span class="status status-sm dim">not checked</span>` : trustTag(tr, "status-sm");
    $("hud-risk").style.width = `${clamp(r) * 100}%`; $("hud-risk").style.background = VERDICT_COLORS[v]; $("hud-risk-n").textContent = num(r, 2);
  }

  let last = performance.now(), time = 0, simMs = t0;
  function frame() {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) return;
    const nowMs = performance.now(), dt = Math.min(0.05, (nowMs - last) / 1000); last = nowMs; time += dt;
    pSmooth += (p - pSmooth) * Math.min(1, dt * 6);
    const P = pSmooth;
    for (const r of rail) { r.el.style.setProperty("--f", clamp((P - r.a) / (r.b - r.a)).toFixed(3)); const on = P >= r.a && P < r.b || (r.b === 1 && P >= 1); r.el.classList.toggle("is-on", on); if (on) r.el.setAttribute("aria-current", "step"); else r.el.removeAttribute("aria-current"); }

    // captions
    for (const c of caps) {
      const a = +c.dataset.a, b = +c.dataset.b, f = 0.022;
      const o = clamp((P - a) / f) * clamp((b - P) / f);
      c.style.opacity = o; c.style.visibility = o > 0.01 ? "visible" : "hidden";
      c.style.transform = `translateY(${(1 - o) * (P < (a + b) / 2 ? 22 : -22)}px)`;
    }
    veil.style.opacity = clamp(1 - Math.abs(P - SWITCH) / 0.035);

    if (P < SWITCH) {
      /* globe */
      const e = ease(clamp((P - 0.09) / 0.39));
      qm.identity().slerp(q1, e);
      const dir = tmpV.copy(d0).applyQuaternion(qm).applyAxisAngle(UP, (1 - e) * 0.09 * Math.sin(time * 0.16)).normalize();   // gentle sway, never turns away from Europe
      const dist = 3.35 * Math.pow(1.2 / 3.35, Math.pow(e, 0.85));
      gCam.position.copy(dir).multiplyScalar(dist);
      const right = tmpV2.crossVectors(UP, dir).normalize();
      const wide = Wd / Hd > 1.1;
      const off = (1 - ease(clamp((P - 0.24) / 0.2))) * (wide ? 1.12 : 0);
      const look = right.multiplyScalar(-off * dist / 3.35).addScaledVector(siteV, e).addScaledVector(UP, wide ? 0 : (1 - e) * 0.55);
      gCam.up.copy(UP); gCam.lookAt(look);

      simMs += dt * 1000 * 140;   // 140x real time
      const date = new Date(simMs);
      if (SAT && sats.length) {
        const gm = SAT.gstime(date), cg = Math.cos(gm), sg = Math.sin(gm), pa = satGeo.attributes.position.array;
        const fade = 1 - clamp((P - 0.3) / 0.12);
        sats.forEach((s, i) => {
          const a = s.line.geometry.attributes.position.array, eci = s.eci;
          for (let k = 0; k < SEG; k++) {       // ECI -> ECEF (rotate by GMST) -> three (x, z, -y)
            const x = eci[k * 3], y = eci[k * 3 + 1], z = eci[k * 3 + 2];
            a[k * 3] = x * cg + y * sg; a[k * 3 + 1] = z; a[k * 3 + 2] = -(-x * sg + y * cg);
          }
          s.line.geometry.attributes.position.needsUpdate = true;
          s.line.material.opacity = (s.grp === "galileo" ? 0.2 : 0.5) * fade;
          const pv = SAT.propagate(s.rec, date), q = pv && pv.position;
          if (q && isFinite(q.x)) {
            const r = Math.hypot(q.x, q.y, q.z), sc = dispR(r) / r, x = q.x * sc, y = q.y * sc, z = q.z * sc;
            s.pos.set(x * cg + y * sg, z, -(-x * sg + y * cg));
          }
          pa[i * 3] = s.pos.x; pa[i * 3 + 1] = s.pos.y; pa[i * 3 + 2] = s.pos.z;
          if (s.label) {
            // hide when behind the globe
            const cam = gCam.position, to = tmpV2.copy(s.pos).sub(cam), L = to.length(); to.divideScalar(L);
            const tca = -cam.dot(to), d2 = cam.lengthSq() - tca * tca;
            const hidden = (d2 < 1 && tca > 0 && tca < L) || fade < 0.05;
            const sp = tmpV2.copy(s.pos).project(gCam);
            const on = !hidden && sp.z < 1 && Math.abs(sp.x) < 1.05 && Math.abs(sp.y) < 1.05;
            s.label.style.opacity = on ? fade * (s.grp === "galileo" ? 0.75 : 1) : 0;
            if (on) s.label.style.transform = `translate(${(sp.x * 0.5 + 0.5) * Wd + 8}px, ${(-sp.y * 0.5 + 0.5) * Hd - 8}px)`;
          }
        });
        satGeo.attributes.position.needsUpdate = true; satPts.material.opacity = fade;
      }
      const pulse = (time * 0.7) % 1, mk = clamp((P - 0.2) / 0.08), ms = lerp(2.6, 0.5, e);
      marker.scale.setScalar(ms); marker.visible = mk > 0;
      ring2.scale.setScalar(1 + pulse * 2.4); ring2.material.opacity = 0.7 * (1 - pulse) * mk; ring1.material.opacity = 0.9 * mk; dot.material.opacity = mk;
      hud.style.opacity = 0; hud.style.visibility = "hidden";
      renderPass.scene = gScene; renderPass.camera = gCam; bloom.strength = 0.3;
    } else {
      /* park */
      labelHost.querySelectorAll(".sat-label").forEach((l) => { l.style.opacity = 0; });
      const u = clamp((P - SWITCH) / (1 - SWITCH));
      let i, plain = false;
      if (P < 0.665) i = Math.round(lerp(iStart, Math.max(iStart, iSwap - 1), clamp((P - 0.53) / 0.12)));
      else if (P < 0.805) { i = iShow; plain = true; }
      else i = iShow;
      setHud(i, plain);
      const ho = clamp((P - 0.52) / 0.02); hud.style.opacity = ho; hud.style.visibility = ho > 0.01 ? "visible" : "hidden";

      const zoom = ease(clamp((P - 0.6) / 0.12));
      const ang = -0.9 + u * 1.5 + Math.sin(time * 0.12) * 0.05;
      const rad = lerp(70, 36, zoom), hgt = lerp(36, 18, zoom);
      const tgt = tmpV.set(0, 1, 0).lerp(tmpV2.copy(focusDev.w).setY(2.2), zoom);
      const wide = Wd / Hd > 1.1;
      pCam.position.set(tgt.x + Math.sin(ang) * rad, hgt, tgt.z + Math.cos(ang) * rad);
      pCam.lookAt(tgt);
      // keep the subject right of the copy on wide screens
      if (wide) pCam.setViewOffset(Wd, Hd, -Wd * 0.2, Hd * 0.06, Wd, Hd); else pCam.clearViewOffset();

      const g = clamp(((D.weather && D.weather.ghi && D.weather.ghi[i]) || 0) / 900);
      sun.intensity = 0.8 + 1.8 * g; hemi.intensity = 0.9 + 0.7 * g;
      const k = Math.min(1, dt * 7);
      devices.forEach((d) => {
        const st = deviceState(d, i, plain);
        d.cur.c.lerp(vColors[st.verdict], k); d.cur.risk += (st.risk - d.cur.risk) * k; d.cur.trust += (st.trust - d.cur.trust) * k;
        const hot = st.verdict >= 2 ? 0.25 * Math.sin(time * 5) : 0;
        d.mat.emissive.copy(d.cur.c); d.mat.emissiveIntensity = 0.42 + d.cur.risk * 1.5 + hot;
        const bh = 0.8 + d.cur.risk * 16; d.beam.scale.set(1, bh, 1); d.beam.position.y = d.top + bh / 2; d.beamMat.color.copy(d.cur.c); d.beamMat.opacity = 0.05 + d.cur.risk * 0.5;
        d.haloMat.color.copy(d.cur.c); d.haloMat.opacity = 0.05 + d.cur.risk * 0.32; d.halo.scale.setScalar(4 + d.cur.risk * 8);
        const tr = clamp(d.cur.trust / 2), ph = (time * 0.6) % 1;
        d.ringMat.opacity = tr * 0.95; d.ring.rotation.z = time * 0.4;
        d.ring2.material.opacity = tr * (1 - ph) * 0.9; d.ring2.scale.setScalar(1 + ph * 0.9);
        d.cage.material.opacity = tr * 0.9; d.cage.rotation.y = time * 0.25;
      });
      renderPass.scene = pScene; renderPass.camera = pCam; bloom.strength = 0.26;
    }
    composer.render();
  }
  frame();
}

/* ------------------------------------------------------------------ boot */
hydrateIcons();
renderStory();
renderSections();
const wantsStatic = new URLSearchParams(location.search).has("static");
const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
if (wantsStatic || reduce || !webglOK()) document.documentElement.classList.add("no-3d");
else init3D().catch((e) => { console.error("3D stage failed, using static layout", e); document.documentElement.classList.add("no-3d"); });
