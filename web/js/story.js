// Acts 1-3 of the landing intro, told as one diagram:
//
//   inverter (the physical thing, gets hot)  ->  temperature sensor  ->  signal on a wire  ->  dashboard
//
// Two rows: the neighbour on top, the faulty inverter below. The picture separates what is physically true (heat in the
// cabinet, the thermometer on it) from what is reported (the signal and the dashboard tile), because the whole story is the
// moment those two stop agreeing. Every number and status comes from TS_DATA; nothing here is scripted.
import { T, fmtT, VERDICTS, VERDICT_ICONS, VERDICT_COLORS, TRUST, TRUST_ICONS, TRUST_COLORS, MODE_COLORS, icon, num, esc, sensors } from "./core.js";

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const hex = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
const mix = (a, b, t) => { const x = hex(a), y = hex(b); return `rgb(${x.map((v, k) => Math.round(lerp(v, y[k], t))).join(",")})`; };

const VB_W = 780, VB_H = 500, ROW = [140, 370];          // row centre lines: neighbour, faulty inverter
const STRIP = { x: 262, w: 140, h: 48 }, PANEL = { x: 560, w: 210 }, TILE_H = 124;

export function createStory({ host, focus, iStart, iSwap, iShow, swapEvent }) {
  // The neighbour whose signal is copied: named in the event, else the nearest other inverter.
  const named = `${(swapEvent && swapEvent.title) || ""} ${(swapEvent && swapEvent.reason) || ""}`.match(/[A-Z]{2,4}-\d+/g) || [];
  const others = sensors.filter((s) => s.kind === focus.kind && s.quantity === focus.quantity && s.id !== focus.id);
  const neighbour = others.find((s) => named.includes(s.id)) || others.slice().sort((a, b) => Math.hypot(a.x - focus.x, a.y - focus.y) - Math.hypot(b.x - focus.x, b.y - focus.y))[0] || focus;
  const rows = [neighbour, focus];

  // one temperature scale for both thermometers and both signal strips
  let lo = Infinity, hi = -Infinity, peak = 1e-6;
  for (let k = Math.max(0, iStart - 36); k <= iShow; k++) for (const s of rows) { lo = Math.min(lo, s.values[k], s.expected[k]); hi = Math.max(hi, s.values[k], s.expected[k]); }
  for (let k = iStart; k < iSwap; k++) peak = Math.max(peak, focus.values[k] - focus.expected[k]);
  lo -= 2; hi += 2;
  const level = (v) => clamp((v - lo) / (hi - lo));

  const row = (n, s) => {
    const cy = ROW[n], top = cy - 70;
    return `<g class="st-row" data-row="${n}">
      <g class="st-heat">${[58, 90, 122].map((x, k) => `<path style="animation-delay:${-k * 0.9}s" d="M${x} ${top - 8}q7 -6 0 -12q-7 -6 0 -12"/>`).join("")}</g>
      <rect class="st-cab" x="30" y="${top}" width="120" height="140"/>
      ${[0, 1, 2, 3].map((k) => `<path class="st-vent" d="M48 ${top + 62 + k * 14}h84"/>`).join("")}
      <rect class="st-led" x="48" y="${top + 18}" width="34" height="18"/><circle class="st-lamp" cx="124" cy="${top + 27}" r="5"/>
      <text class="st-id" x="90" y="${cy + 92}" text-anchor="middle">${esc(s.id)}</text>
      <path class="st-probe" d="M150 ${cy + 44}H171"/>
      <rect class="st-tube" x="178" y="${cy - 58}" width="12" height="96" rx="6"/>
      ${[0, 1, 2, 3, 4].map((k) => `<path class="st-tick" d="M193 ${cy - 46 + k * 18}h5"/>`).join("")}
      <rect class="st-merc" x="181.500" width="5" y="${cy + 34}" height="0"/>
      <circle class="st-bulb" cx="184" cy="${cy + 44}" r="12"/>
      <text class="st-read" x="184" y="${cy + 78}" text-anchor="middle"></text>
    </g>`;
  };
  const strip = (n) => { const cy = ROW[n];
    return `<rect class="st-strip" x="${STRIP.x}" y="${cy - STRIP.h / 2}" width="${STRIP.w}" height="${STRIP.h}"/>
      <polyline class="st-spark" data-row="${n}" points=""/>`; };
  const tile = (n) => `<g class="st-tile" data-row="${n}" transform="translate(${PANEL.x} ${ROW[n] - TILE_H / 2})"></g>`;

  host.innerHTML = `<svg viewBox="0 0 ${VB_W} ${VB_H}" role="img" aria-label="Diagram: two inverters, each with a temperature sensor wired to a dashboard. The lower inverter overheats, its wire is cut and replaced with a copy of the neighbour's signal, and TrustSense detects the copy.">
    <text class="st-col" x="30" y="30">Inverter</text><text class="st-col" x="166" y="30">Sensor</text><text class="st-col" x="${STRIP.x}" y="30">What it sends</text><text class="st-col" x="${PANEL.x}" y="30">What the operator sees</text>
    ${row(0, neighbour)}${row(1, focus)}

    <!-- wires: sensor -> signal strip -> dashboard -->
    <path class="st-wire" d="M190 ${ROW[0]}H${STRIP.x}M${STRIP.x + STRIP.w} ${ROW[0]}H${PANEL.x}"/>
    <path class="st-flow" d="M190 ${ROW[0]}H${STRIP.x}M${STRIP.x + STRIP.w} ${ROW[0]}H${PANEL.x}"/>
    <path class="st-wire" d="M190 ${ROW[1]}H212"/><path class="st-flow st-stubflow" d="M190 ${ROW[1]}H212"/>
    <path class="st-wire st-gap" d="M212 ${ROW[1]}H242"/><path class="st-flow st-gap" d="M212 ${ROW[1]}H242"/>
    <g class="st-down"><path class="st-wire" d="M242 ${ROW[1]}H${STRIP.x}M${STRIP.x + STRIP.w} ${ROW[1]}H${PANEL.x}"/><path class="st-flow" d="M242 ${ROW[1]}H${STRIP.x}M${STRIP.x + STRIP.w} ${ROW[1]}H${PANEL.x}"/></g>
    <g class="st-down-bad"><path class="st-wire" d="M242 ${ROW[1]}H${STRIP.x}M${STRIP.x + STRIP.w} ${ROW[1]}H${PANEL.x}"/></g>

    <!-- the swap: the real wire is cut, a copy of the neighbour's signal is patched in -->
    <g class="st-cut"><path d="M209 ${ROW[1] - 9}l6 18M218 ${ROW[1] - 9}l6 18"/></g>
    <g class="st-jump"><circle cx="228" cy="${ROW[0]}" r="4"/><path class="st-jump-line" pathLength="1" d="M228 ${ROW[0]}V${ROW[1] - 16}q0 16 14 16"/><path class="st-flow st-jump-flow" d="M228 ${ROW[0]}V${ROW[1] - 16}q0 16 14 16"/>
      <text class="st-note st-note-swap" x="238" y="${ROW[0] + 44}">Wire cut. A copy of ${esc(neighbour.id)}</text><text class="st-note st-note-swap" x="238" y="${ROW[0] + 60}">is patched in instead.</text></g>

    ${strip(0)}${strip(1)}

    <!-- TrustSense: compares the two signals before either reaches the dashboard -->
    <g class="st-ts">
      <path class="st-same" d="M${STRIP.x + STRIP.w / 2} ${ROW[0] + STRIP.h / 2}V${ROW[1] - STRIP.h / 2}"/>
      <rect class="st-same-box" x="${STRIP.x - 6}" y="${(ROW[0] + ROW[1]) / 2 - 24}" width="${STRIP.w + 12}" height="48"/>
      <text class="st-note st-note-ts" x="${STRIP.x + STRIP.w / 2}" y="${(ROW[0] + ROW[1]) / 2 - 4}" text-anchor="middle">Identical signals:</text>
      <text class="st-note st-note-ts" x="${STRIP.x + STRIP.w / 2}" y="${(ROW[0] + ROW[1]) / 2 + 13}" text-anchor="middle">one is a copy</text>
      ${ROW.map((cy) => `<rect class="st-gate" x="467" y="${cy - 14}" width="28" height="28"/><svg x="473" y="${cy - 8}" width="16" height="16" viewBox="0 0 32 32" class="st-gate-i">${icon("agreement", 16).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</svg>`).join("")}
      <text class="st-help st-ts-label" x="481" y="${ROW[0] - 24}" text-anchor="middle">TrustSense check</text>
    </g>

    <!-- dashboard -->
    <rect class="st-panel" x="${PANEL.x}" y="44" width="${PANEL.w}" height="${VB_H - 64}"/>
    <text class="st-mode" x="${PANEL.x + 14}" y="66"></text><text class="st-help" x="${PANEL.x + 14}" y="${VB_H - 34}">Park time</text><text class="st-time" x="${PANEL.x + PANEL.w - 14}" y="${VB_H - 34}" text-anchor="end"></text>
    ${tile(0)}${tile(1)}
  </svg>`;

  const q = (sel) => host.querySelector(sel), qa = (sel) => [...host.querySelectorAll(sel)];
  const svg = q("svg"), rowEls = qa(".st-row"), sparks = qa(".st-spark"), tiles = qa(".st-tile");
  const put = (el, prop, val) => { const c = el.__s || (el.__s = {}); if (c[prop] !== val) { c[prop] = val; el.style.setProperty(prop, val); } };
  const attr = (el, name, val) => { const c = el.__a || (el.__a = {}); if (c[name] !== val) { c[name] = val; el.setAttribute(name, val); } };

  const inner = (name, size) => icon(name, size).replace(/^<svg[^>]*>|<\/svg>$/g, "");
  function paintTile(n, s, i, plain) {
    const v = plain ? s.naive_verdict[i] : s.verdict[i], tr = plain ? 0 : s.trust[i], r = plain ? s.naive_risk[i] : s.risk[i], w = PANEL.w - 28;
    tiles[n].innerHTML = `<path class="st-tile-line" d="M14 0H${PANEL.w - 14}"/>
      <text class="st-help" x="14" y="24">${esc(s.id)}, reported</text>
      <text class="st-val" x="14" y="62">${num(s.values[i], 1)}<tspan class="st-unit" dx="4">${esc(s.unit)}</tspan></text>
      <svg x="14" y="76" width="18" height="18" viewBox="0 0 32 32" fill="${VERDICT_COLORS[v]}">${inner(VERDICT_ICONS[v], 18)}</svg>
      <text class="st-status" x="38" y="90">${VERDICTS[v]}</text>
      ${plain ? "" : `<svg x="${PANEL.w - 104}" y="77" width="16" height="16" viewBox="0 0 32 32" fill="${TRUST_COLORS[tr]}">${inner(TRUST_ICONS[tr], 16)}</svg><text class="st-trust" x="${PANEL.w - 84}" y="90" fill="${tr ? "#e8daff" : "#c6c6c6"}">${TRUST[tr]}</text>`}
      <rect x="14" y="108" width="${w}" height="3" fill="#393939"/><rect x="14" y="108" width="${(w * clamp(r)).toFixed(1)}" height="3" fill="${VERDICT_COLORS[v]}"/>`;
  }
  function paintSpark(n, s, i) {
    const N = 36, x0 = STRIP.x + 6, w = STRIP.w - 12, cy = ROW[n], h = STRIP.h - 14, pts = [];
    for (let k = 0; k < N; k++) { const j = Math.max(0, i - (N - 1) + k); pts.push(`${(x0 + (k / (N - 1)) * w).toFixed(1)},${(cy + h / 2 - level(s.values[j]) * h).toFixed(1)}`); }
    sparks[n].setAttribute("points", pts.join(" "));
  }

  let key = "";
  // P: scroll progress through the whole intro (0..1). The acts live between 0.5 and 1.
  function update(P) {
    const show = smooth(clamp((P - 0.515) / 0.035));
    put(host, "opacity", show.toFixed(3)); put(host, "visibility", show > 0.01 ? "visible" : "hidden");
    if (show <= 0.01) return;

    const act = P < 0.665 ? 1 : P < 0.805 ? 2 : 3, plain = act === 2;
    const i = act === 1 ? Math.round(lerp(iStart, Math.max(iStart, iSwap - 1), clamp((P - 0.53) / 0.12))) : iShow;
    const cut = smooth(clamp((P - 0.662) / 0.03)), ts = smooth(clamp((P - 0.802) / 0.03));
    put(svg, "--cut", cut.toFixed(3)); put(svg, "--ts", ts.toFixed(3));

    const k = `${i}|${act}`; if (k === key) return; key = k;
    attr(svg, "data-act", String(act));
    rows.forEach((s, n) => {
      // What is physically true at the inverter. After the swap the sensor's own reading no longer reaches anyone; the fault it was
      // measuring is still in progress, so the cabinet and the thermometer hold the last true reading.
      const j = n === 1 && act > 1 ? Math.max(0, iSwap - 1) : i, t = s.values[j], heat = clamp((t - s.expected[j]) / peak), el = rowEls[n];
      const cab = el.querySelector(".st-cab"); cab.style.fill = mix("#262626", "#da1e28", heat); cab.style.stroke = mix("#8d8d8d", "#ffb3b8", heat);
      el.querySelector(".st-lamp").style.fill = mix("#42be65", "#fa4d56", clamp(heat * 1.6));
      el.querySelector(".st-heat").style.opacity = clamp((heat - 0.25) * 1.6).toFixed(2);   // only a cabinet that is clearly too hot gives off heat
      const m = el.querySelector(".st-merc"), cy = ROW[n], len = level(t) * 88, col = mix("#c6c6c6", "#fa4d56", clamp(heat * 1.4));
      m.setAttribute("y", (cy + 34 - len).toFixed(1)); m.setAttribute("height", len.toFixed(1)); m.style.fill = col; el.querySelector(".st-bulb").style.fill = col;
      el.querySelector(".st-read").textContent = `${num(t, 1)} ${s.unit}`;
      paintSpark(n, s, i); paintTile(n, s, i, plain);
    });
    const mode = q(".st-mode"); mode.textContent = act === 1 ? "Dashboard" : act === 2 ? "Plain dashboard" : "TrustSense"; mode.style.fill = act === 1 ? "#f4f4f4" : act === 2 ? MODE_COLORS.plain : MODE_COLORS.trust;
    q(".st-time").textContent = fmtT(T[i]);
  }

  return { update, neighbour };
}
