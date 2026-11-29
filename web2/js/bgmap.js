/* TrustSense: the map of Bulgaria after the zoom (bgmap.js).

   A web map in the Google Maps manner, drawn in one 2D canvas in Web Mercator:
   - a basemap of tiles: "Map" (CARTO dark, OpenStreetMap data) or "Satellite" (EOX Sentinel-2 cloudless 2023);
     without a network it falls back to the Natural Earth outline of Bulgaria;
   - the regions we analysed, with a heatmap built from our own results: the 1 km zones where satellites, weather,
     the river model and sensors agree (window.TWIN, Gabrovo), weighted up by sensor flags and by confirmed reports
     from people; and the Sentinel-2 dNBR burn pixels of the Struma window (window.TS_DATA.scene);
   - an overlay of the real Sentinel-2 product behind each flag (true colour, NDMI, NDVI, delta NDWI, SWIR, dNBR),
     with its opacity, so a flag can be justified by the pixels;
   - events as Waze-style pins that never cover the anomaly: each sits beside its spot on a short leader line.

   window.TSMap.create(root) -> api
     api.setProgress(m)  0 = all of Bulgaria, 1 = the focus region fills the view (the map is then interactive)
     api.pause(), api.resume(), api.resize() */
(function () {
  'use strict';

  var SVGNS = 'http://www.w3.org/2000/svg';
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function smooth(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; }
  function sv(tag, attrs) { var e = document.createElementNS(SVGNS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
  var ICONS = {
    flame: ['M12 3c.6 3.2 4.8 4.9 4.8 9.6A4.8 4.8 0 0 1 7.2 12.6c0-2 1-3.4 2-4.3.2 1.7 1 2.6 2 2.7C11 8.6 10.9 5.6 12 3z', 'M12 20.5a2.3 2.3 0 0 1-2.3-2.3c0-1.5 1.4-2.3 2.3-3.6.9 1.3 2.3 2.1 2.3 3.6a2.3 2.3 0 0 1-2.3 2.3z'],
    drop: ['M12 3.2s6 6.4 6 10.9a6 6 0 0 1-12 0c0-4.5 6-10.9 6-10.9z', 'M9.2 14.6a2.9 2.9 0 0 0 2.6 2.7'],
    waves: ['M3 9.5c2.2 0 2.2-1.6 4.5-1.6S9.8 9.5 12 9.5s2.3-1.6 4.5-1.6S18.8 9.5 21 9.5', 'M3 14c2.2 0 2.2-1.6 4.5-1.6S9.8 14 12 14s2.3-1.6 4.5-1.6S18.8 14 21 14', 'M3 18.5c2.2 0 2.2-1.6 4.5-1.6s2.3 1.6 4.5 1.6 2.3-1.6 4.5-1.6 2.3 1.6 4.5 1.6'],
    leaf: ['M5 19c0-8 5-13 14-14 0 9-5 14-13 14z', 'M5 19l8-8'],
    camera: ['M4 8h3l1.5-2h7L17 8h3v11H4z', 'M12 16.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
    dam: ['M3 20h18', 'M6 20V8.5l12-3V20', 'M9 12h6M9 15.5h6'],
    person: ['M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M5 20.5c.8-3.8 3.7-5.8 7-5.8s6.2 2 7 5.8'],
    bolt: ['M13 2.5L5 13.5h6l-1 8 8-11h-6z'],
    sat: ['M9.5 9.5l5 5', 'M7 12l5-5 5 5-5 5z', 'M4.5 4.5l3 3M16.5 16.5l3 3', 'M3 9l3-3 2 2-3 3zM16 18l3-3 2 2-3 3z'],
    check: ['M6 12.5l4 4 8-9'], clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7.5V12l3 2'], cross: ['M7 7l10 10M17 7L7 17'],
    plus: ['M12 5v14M5 12h14'], minus: ['M5 12h14'], eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
    layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'], target: ['M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 2v4M12 18v4M2 12h4M18 12h4'],
    report: ['M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z', 'M12 7v5M12 14.5v.5'], dot: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z']
  };
  function icon(name, cls) {
    var s = sv('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': cls || 'bm-ico' });
    (ICONS[name] || ICONS.dot).forEach(function (d) { s.appendChild(sv('path', { d: d })); });
    return s;
  }

  // ------------------------------------------------------------------ Web Mercator, world units 0..1
  function mx(lon) { return (lon + 180) / 360; }
  function my(lat) { var s = Math.sin(clamp(lat, -85, 85) * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); }
  function bboxW(lon0, lat0, lon1, lat1) { return { x0: mx(lon0), x1: mx(lon1), y0: my(lat1), y1: my(lat0) }; }

  // Esri Canvas tiles (256 px, free with attribution); CARTO's raster tiles now need a key
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/';
  var BASEMAPS = {
    map: { name: 'Map', url: function (z, x, y) { return ESRI + 'World_Dark_Gray_Base/MapServer/tile/' + z + '/' + y + '/' + x; }, max: 16,
      labels: function (z, x, y) { return ESRI + 'World_Dark_Gray_Reference/MapServer/tile/' + z + '/' + y + '/' + x; }, labelsMax: 16,
      credit: 'Basemap © Esri, HERE, Garmin, © OpenStreetMap contributors' },
    sat: { name: 'Satellite', url: function (z, x, y) { return 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/' + z + '/' + y + '/' + x + '.jpg'; }, max: 15,
      labels: function (z, x, y) { return ESRI + 'World_Dark_Gray_Reference/MapServer/tile/' + z + '/' + y + '/' + x; }, labelsMax: 16,
      credit: 'Sentinel-2 cloudless 2023 by EOX (contains modified Copernicus Sentinel data) · labels © Esri' }
  };
  var RAMPS = {   // the colour ramps of trust/twinmap.py, to read an index back out of its PNG
    summer_ndmi: { stops: [[140, 60, 20], [230, 170, 60], [235, 235, 200], [60, 160, 90], [20, 90, 140]], lo: -0.1, hi: 0.4 },
    flood_dndwi: { stops: [[120, 80, 40], [235, 235, 225], [40, 120, 220]], lo: -0.25, hi: 0.25 }
  };
  var HEAT = [[251, 191, 36], [251, 146, 60], [251, 79, 110]];
  var LEVEL_W = { WATCH: 0.4, INSPECT: 0.72, ACT: 1 };
  var LEVEL_C = { WATCH: '#fbbf24', INSPECT: '#fb923c', ACT: '#fb4f6e', OK: '#7dd3fc' };
  var REPORT_KIND = { dam_break: 'Dam break reported', flood: 'Flooding reported', dry_fuel: 'Dry fuel reported', fire: 'Fire or smoke reported', power: 'Power line or outage reported', other: 'Report' };
  var SRC_NAME = { satellite: 'Sentinel-2', weather: 'ERA5 weather', river: 'GloFAS river', sensor: 'Sensors', people: 'People' };

  function heatColour(t) {
    var n = HEAT.length - 1, x = clamp(t, 0, 1) * n, j = Math.min(n - 1, Math.floor(x)), f = x - j, a = HEAT[j], b = HEAT[j + 1];
    return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
  }
  function loadImg(src) {
    return new Promise(function (res) { if (!src) return res(null); var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { res(null); }; im.src = src; });
  }
  function pixels(im) {
    var c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    var x = c.getContext('2d'); x.drawImage(im, 0, 0);
    try { return { c: c, x: x, d: x.getImageData(0, 0, c.width, c.height) }; } catch (e) { return null; }
  }

  function create(root) {
    var T = window.TWIN, TS = window.TS_DATA, BG = window.TS_BULGARIA || [];
    var api = { ok: !!root };
    if (!root) return api;

    // ------------------------------------------------------------------ regions
    var gb = T ? T.square.bbox_latlon : [42.763, 25.183, 43.037, 25.556];
    var site = (TS && TS.meta && TS.meta.site) || { name: 'Struma Valley PV (simulated park)', lat: 41.585, lon: 23.215 };
    var REG = {
      gabrovo: { id: 'gabrovo', name: 'Gabrovo · Dryanovo', sub: '30 km twin · satellites, weather, river, sensors, people', box: bboxW(gb[1], gb[0], gb[3], gb[2]), ll: [gb[1], gb[0], gb[3], gb[2]] },
      struma: { id: 'struma', name: 'Struma valley', sub: 'PV park · wildfire EMSR822, July 2025', box: bboxW(23.1175, 41.5291, 23.4130, 41.7508), ll: [23.1175, 41.5291, 23.4130, 41.7508] }
    };
    var BGBOX = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    BG.forEach(function (run) { run.forEach(function (p) { var x = mx(p[0]), y = my(p[1]); BGBOX.x0 = Math.min(BGBOX.x0, x); BGBOX.x1 = Math.max(BGBOX.x1, x); BGBOX.y0 = Math.min(BGBOX.y0, y); BGBOX.y1 = Math.max(BGBOX.y1, y); }); });
    if (!isFinite(BGBOX.x0)) BGBOX = bboxW(22.36, 41.24, 28.61, 44.22);
    function regUV(r, u, v) { return [lerp(r.box.x0, r.box.x1, u), lerp(r.box.y0, r.box.y1, v)]; }   // uv (v = 0 north) -> world
    function worldUV(r, x, y) { return [(x - r.box.x0) / (r.box.x1 - r.box.x0), (y - r.box.y0) / (r.box.y1 - r.box.y0)]; }

    // ------------------------------------------------------------------ DOM
    root.textContent = '';
    root.classList.add('bm');
    var canvas = el('canvas', 'bm-canvas'); canvas.tabIndex = 0; canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Map of Bulgaria with the regions TrustSense analysed, a heatmap of the results and the events as pins.');
    var lead = sv('svg', { 'class': 'bm-leaders', 'aria-hidden': 'true' });
    var pinsBox = el('div', 'bm-pins'), regBox = el('div', 'bm-regs');
    root.appendChild(canvas); root.appendChild(lead); root.appendChild(regBox); root.appendChild(pinsBox);
    var ui = el('div', 'bm-ui'); root.appendChild(ui);
    var panel = el('div', 'bm-panel');
    var card = el('div', 'bm-card'); card.hidden = true; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Why this flag');
    var tools = el('div', 'bm-tools'), baseBtn = el('button', 'bm-base'), credit = el('p', 'bm-credit'), hint = el('p', 'bm-hint', 'Click the map, then scroll to zoom · drag to pan');
    var filt = el('div', 'bm-filters');
    ui.appendChild(panel); ui.appendChild(card); ui.appendChild(tools); ui.appendChild(baseBtn); ui.appendChild(filt); ui.appendChild(credit); ui.appendChild(hint);
    function btn(parent, content, onClick, cls) {
      var b = el('button', cls || null); b.type = 'button';
      if (typeof content === 'string') b.textContent = content; else b.appendChild(content);
      b.addEventListener('click', onClick); parent.appendChild(b); return b;
    }

    // ------------------------------------------------------------------ state
    var S = {
      region: 'gabrovo', scn: 'summer', base: 'map', heat: true, overlay: { gabrovo: 'none', struma: 'none' }, opacity: 0.85,
      show: { system: true, confirmed: true, pending: true, rejected: true },
      m: 0, landed: false, user: false, cam: null, w: 0, h: 0, dpr: 1, running: true, peek: false, selected: null, engaged: false
    };
    var IMG = {}, CAN = {}, tiles = {}, tileFail = 0, tileOk = 0;

    // overlays: the real Sentinel products behind the flags
    function overlays() {
      if (S.region === 'struma') {
        var s2 = (TS && TS.scene && TS.scene.s2) || {}, ls = (TS && TS.scene && TS.scene.landsat) || {};
        return [
          { id: 'none', name: 'Off' },
          { id: 's2_pre', name: 'Sentinel-2 SWIR', date: '21 Jul 2025', src: s2.pre_png },
          { id: 's2_post', name: 'Sentinel-2 SWIR', date: '28 Jul 2025', src: s2.fire_png },
          { id: 's2_dnbr', name: 'Sentinel-2 dNBR burn', date: '28 Jul 2025', src: s2.dnbr_png },
          { id: 'landsat', name: 'Landsat 8 surface temp.', date: '27 Jul 2025', src: ls.png }
        ];
      }
      var sc = T.scenarios;
      return S.scn === 'summer' ? [
        { id: 'none', name: 'Off' },
        { id: 'summer_rgb', name: 'Sentinel-2 true colour', date: sc.summer.scene.date },
        { id: 'summer_ndmi', name: 'Sentinel-2 NDMI moisture', date: sc.summer.scene.date, legend: ['dry', 'wet'], ramp: RAMPS.summer_ndmi },
        { id: 'summer_ndvi', name: 'Sentinel-2 NDVI vegetation', date: sc.summer.scene.date, legend: ['bare', 'dense'] }
      ] : [
        { id: 'none', name: 'Off' },
        { id: 'flood_before_rgb', name: 'Sentinel-2 before', date: sc.flood.before.date },
        { id: 'flood_rgb', name: 'Sentinel-2 after', date: sc.flood.after.date },
        { id: 'flood_dndwi', name: 'Sentinel-2 ΔNDWI water change', date: sc.flood.before.date + ' → ' + sc.flood.after.date, legend: ['drier', 'wetter'], ramp: RAMPS.flood_dndwi },
        { id: 'flood_ndvi', name: 'Sentinel-2 NDVI after', date: sc.flood.after.date, legend: ['bare', 'dense'] }
      ];
    }
    function ovSrc(o) { return o.src || (T && T.images[o.id]); }
    function ovImg(o) {
      var key = 'ov:' + o.id;
      if (IMG[key] !== undefined) return IMG[key];
      IMG[key] = null;
      loadImg(ovSrc(o)).then(function (im) { IMG[key] = im; req(); });
      return null;
    }

    // ------------------------------------------------------------------ heat: built from our own results
    // Gabrovo: the fused zones (1 km), plus a bump for each sensor flag and each confirmed report from people.
    function heatGabrovo() {
      var key = 'heat_gb_' + S.scn + '_' + heatRev;
      if (CAN[key]) return CAN[key];
      var G = 30, R = 120, f = new Float32Array(R * R), Z = T.scenarios[S.scn].zones;
      function blob(u, v, w, rad) {
        var cx = u * R, cy = v * R, r = rad * R, r2 = r * r;
        for (var y = Math.max(0, Math.floor(cy - 2 * r)); y < Math.min(R, cy + 2 * r); y++)
          for (var x = Math.max(0, Math.floor(cx - 2 * r)); x < Math.min(R, cx + 2 * r); x++) {
            var d2 = (x + 0.5 - cx) * (x + 0.5 - cx) + (y + 0.5 - cy) * (y + 0.5 - cy);
            f[y * R + x] += w * Math.exp(-d2 / (2 * r2 * 0.5));
          }
      }
      Z.forEach(function (z) { blob((z.j + 0.5) / G, (z.i + 0.5) / G, LEVEL_W[z.level] || 0, 0.9 / G); });
      T.sensors.filter(function (s) { return s.scenario === S.scn && s.flag; }).forEach(function (s) { blob(s.uv[0], s.uv[1], 0.6, 0.6 / G); });
      events().filter(function (e) { return e.origin === 'user' && e.status === 'confirmed' && e.region === 'gabrovo'; }).forEach(function (e) { blob(e.uv[0], e.uv[1], 0.55, 0.7 / G); });
      var c = document.createElement('canvas'); c.width = R; c.height = R;
      var x = c.getContext('2d'), im = x.createImageData(R, R);
      for (var k = 0; k < R * R; k++) {
        var t = clamp(f[k] / 1.1, 0, 1), col = heatColour(t);
        im.data[k * 4] = col[0]; im.data[k * 4 + 1] = col[1]; im.data[k * 4 + 2] = col[2]; im.data[k * 4 + 3] = t > 0.06 ? Math.round(40 + 200 * t) : 0;
        f[k] = t;
      }
      x.putImageData(im, 0, 0);
      CAN[key] = { canvas: c, field: f, n: R };
      return CAN[key];
    }
    // Struma: the burned pixels the dNBR product marks in red (Sentinel-2, 28 July 2025)
    function heatStruma() {
      if (CAN.heat_st !== undefined) return CAN.heat_st;
      CAN.heat_st = null;
      var src = TS && TS.scene && TS.scene.s2 && TS.scene.s2.dnbr_png;
      loadImg(src).then(function (im) {
        var p = im && pixels(im);
        if (!p) return;
        var W = 200, R = p.c.width / W, f = new Float32Array(W * W), a = p.d.data, burn = [];
        for (var y = 0; y < p.c.height; y++) for (var x = 0; x < p.c.width; x++) {
          var i = (y * p.c.width + x) * 4;
          if (a[i] > 170 && a[i + 1] < 110 && a[i + 2] < 110 && a[i] - a[i + 1] > 90) { f[Math.floor(y / R) * W + Math.floor(x / R)] += 1 / (R * R); burn.push([x / p.c.width, y / p.c.height]); }
        }
        var c = document.createElement('canvas'); c.width = W; c.height = W;
        var cx = c.getContext('2d'), out = cx.createImageData(W, W);
        for (var k = 0; k < W * W; k++) {
          var t = clamp(f[k] * 1.6, 0, 1), col = heatColour(0.55 + 0.45 * t);
          out.data[k * 4] = col[0]; out.data[k * 4 + 1] = col[1]; out.data[k * 4 + 2] = col[2]; out.data[k * 4 + 3] = t > 0.02 ? Math.round(90 + 160 * t) : 0;
          f[k] = t;
        }
        cx.putImageData(out, 0, 0);
        var u = 0, v = 0; burn.forEach(function (b) { u += b[0]; v += b[1]; });
        CAN.heat_st = { canvas: c, field: f, n: W, centroid: burn.length ? [u / burn.length, v / burn.length] : null, px: burn.length };
        EVENTS.struma = null; syncFilters(); req();
      });
      return null;
    }
    // index anomalies (NDMI dryness, delta NDWI new water) for pin placement and for the evidence crops
    function anomaly(id, fn) {
      if (CAN['an_' + id] !== undefined) return CAN['an_' + id];
      CAN['an_' + id] = null;
      loadImg(T.images[id]).then(function (im) {
        var p = im && pixels(im), r = RAMPS[id];
        if (!p || !r) return;
        var n = r.stops.length - 1, lut = [];
        for (var i = 0; i < 256; i++) { var t = i / 255 * n, j = Math.min(n - 1, Math.floor(t)), fr = t - j, A = r.stops[j], B = r.stops[j + 1]; lut.push([lerp(A[0], B[0], fr), lerp(A[1], B[1], fr), lerp(A[2], B[2], fr), r.lo + (r.hi - r.lo) * i / 255]); }
        var a = p.d.data, W = p.c.width, f = new Float32Array(W * p.c.height), cache = {};
        for (var k = 0; k < f.length; k++) {
          var q = k * 4; if (a[q + 3] < 8) continue;
          var key = (a[q] << 16) | (a[q + 1] << 8) | a[q + 2], val = cache[key];
          if (val === undefined) { var best = 1e9; for (var m = 0; m < 256; m++) { var L = lut[m], d = (L[0] - a[q]) * (L[0] - a[q]) + (L[1] - a[q + 1]) * (L[1] - a[q + 1]) + (L[2] - a[q + 2]) * (L[2] - a[q + 2]); if (d < best) { best = d; val = L[3]; } } cache[key] = val; }
          f[k] = fn(val);
        }
        CAN['an_' + id] = { field: f, n: W }; req();
      });
      return null;
    }
    function sample(L, u, v) { if (!L || u < 0 || v < 0 || u > 1 || v > 1) return 0; var n = L.n; var a = L.field[Math.min(n - 1, Math.floor(v * n)) * n + Math.min(n - 1, Math.floor(u * n))]; return a > 0 ? a : 0; }
    function anomAtWorld(x, y) {        // what a pin must not cover: our heat, and the index anomaly of the scenario
      var g = REG.gabrovo, uv = worldUV(g, x, y), a = 0;
      if (T && uv[0] >= 0 && uv[0] <= 1 && uv[1] >= 0 && uv[1] <= 1) {
        a = Math.max(sample(heatGabrovo(), uv[0], uv[1]), sample(S.scn === 'summer' ? anomaly('summer_ndmi', function (x) { return clamp((0.1 - x) / 0.25, 0, 1); }) : anomaly('flood_dndwi', function (x) { return clamp((x - 0.05) / 0.2, 0, 1); }), uv[0], uv[1]));
      }
      var s = REG.struma, su = worldUV(s, x, y);
      if (su[0] >= 0 && su[0] <= 1 && su[1] >= 0 && su[1] <= 1) a = Math.max(a, sample(CAN.heat_st, su[0], su[1]));
      return a;
    }

    // ------------------------------------------------------------------ events
    var EVENTS = {}, userReports = [], heatRev = 0, listeners = [];
    function notify() { listeners.forEach(function (f) { try { f(); } catch (err) { /* ignore */ } }); }
    function reportStatus(r) { return r.verdict !== 'trusted' ? 'rejected' : r.confirmed ? 'confirmed' : 'pending'; }
    function gabrovoEvents(scn) {
      var key = 'gb_' + scn;
      if (EVENTS[key]) return EVENTS[key];
      var Z = T.scenarios[scn].zones, G = 30, idx = {}, seen = {}, out = [], order = { WATCH: 1, INSPECT: 2, ACT: 3 };
      Z.forEach(function (z) { idx[z.i * G + z.j] = z; });
      Z.forEach(function (z0) {
        var k0 = z0.i * G + z0.j;
        if (seen[k0] || order[z0.level] < 2) return;
        var stack = [z0], cells = []; seen[k0] = true;
        while (stack.length) {
          var z = stack.pop(); cells.push(z);
          for (var di = -2; di <= 2; di++) for (var dj = -2; dj <= 2; dj++) {
            var k = (z.i + di) * G + (z.j + dj), n = idx[k];
            if (n && !seen[k] && order[n.level] >= 2 && z.j + dj >= 0 && z.j + dj < G) { seen[k] = true; stack.push(n); }
          }
        }
        var top = 0; cells.forEach(function (c) { top = Math.max(top, order[c.level]); });
        var best = cells.filter(function (c) { return order[c.level] === top; }), u = 0, v = 0;
        best.forEach(function (c) { u += c.uv[0]; v += c.uv[1]; }); u /= best.length; v /= best.length;
        var src = {}; cells.forEach(function (c) { for (var s in c.src) src[s] = c.src[s]; });
        out.push({ region: 'gabrovo', origin: 'system', kind: scn === 'summer' ? 'flame' : 'drop', level: ['', 'WATCH', 'INSPECT', 'ACT'][top], uv: [u, v], list: cells,
          cells: cells.length, src: src, near_km: cells.reduce(function (m, c) { return Math.min(m, c.near_km); }, Infinity), status: 'system',
          evidence: scn === 'summer' ? 'summer_ndmi' : 'flood_dndwi' });
      });
      out.sort(function (a, b) { return order[b.level] - order[a.level] || b.cells - a.cells; });
      out.forEach(function (e, i) { e.id = (scn === 'summer' ? 'GB-F' : 'GB-W') + String(i + 1).padStart(2, '0'); });
      T.sensors.filter(function (s) { return s.scenario === scn; }).forEach(function (s) {
        out.push({ region: 'gabrovo', id: s.id, origin: 'system', kind: /^CAM/.test(s.id) ? 'camera' : /^LVL/.test(s.id) ? 'waves' : 'leaf', sensor: s,
          level: s.flag ? 'INSPECT' : 'OK', uv: s.uv, status: 'system', evidence: scn === 'summer' ? 'summer_ndmi' : 'flood_dndwi' });
      });
      T.reports.filter(function (r) { return r.scenario === scn; }).forEach(function (r) {
        out.push({ region: 'gabrovo', id: r.id, origin: 'user', kind: r.kind === 'flood' ? 'drop' : r.kind === 'dam_break' ? 'dam' : 'flame', report: r, uv: r.uv, status: reportStatus(r),
          evidence: scn === 'summer' ? 'summer_ndmi' : 'flood_dndwi' });
      });
      EVENTS[key] = out;
      return out;
    }
    function strumaEvents() {
      if (EVENTS.struma) return EVENTS.struma;
      var r = REG.struma, out = [], s2 = (TS && TS.scene && TS.scene.s2) || {}, ems = (TS && TS.scene && TS.scene.ems) || {};
      var pu = (site.lon - r.ll[0]) / (r.ll[2] - r.ll[0]), pv = worldUV(r, mx(site.lon), my(site.lat))[1];
      var h = CAN.heat_st;
      if (h && h.centroid) {
        out.push({ region: 'struma', id: 'ST-F01', origin: 'system', kind: 'flame', level: 'ACT', uv: h.centroid, status: 'system', burn: true,
          src: { satellite: 'Sentinel-2 dNBR, 28 Jul 2025: ' + (s2.burned_ha_0728 || '') + ' ha burned in the 24 km window (' + (s2.burned_ha_0726 || '') + ' ha on 26 Jul).',
            weather: (TS.scene.statement || '').split('. ').slice(0, 2).join('. ') + '.', people: 'Copernicus EMS ' + (ems.code || '') + ': ' + (ems.name || '') + ', activated ' + (ems.activationTime || '').slice(0, 10) + '.' },
          evidence: 's2_dnbr' });
      }
      out.push({ region: 'struma', id: 'ST-PV', origin: 'system', kind: 'bolt', level: 'INSPECT', uv: [pu, pv], status: 'system', park: true,
        src: { sensor: 'Simulated park sensors checked four ways: provenance, liveness, physics, agreement. TrustSense caught a swapped inverter signal (T6) that a plain dashboard showed as green.',
          satellite: 'Burn edge ' + ((TS && TS.scene && TS.scene.statement || '').match(/nearest edge is ([\d.]+ km)/) || ['', '9.4 km'])[1] + ' from the park (Sentinel-2 dNBR).' },
        evidence: 's2_post' });
      EVENTS.struma = out;
      return out;
    }
    function events() {
      var a = [];
      if (T) a = a.concat(gabrovoEvents(S.scn), userReports.filter(function (e) { return e.scn === S.scn; }));
      return a.concat(strumaEvents());
    }
    function visible(e) { return e.origin === 'system' ? S.show.system : S.show[e.status]; }
    function evWorld(e) { return regUV(REG[e.region], e.uv[0], e.uv[1]); }

    // ------------------------------------------------------------------ camera: centre in world units, zoom level z
    function fit(b, pad) {
      var w = Math.max(40, S.w - pad.l - pad.r), h = Math.max(40, S.h - pad.t - pad.b);
      var z = Math.log2(Math.min(w / ((b.x1 - b.x0) * 256), h / ((b.y1 - b.y0) * 256)));
      var s = 256 * Math.pow(2, z);
      return { x: (b.x0 + b.x1) / 2 - (pad.l - pad.r) / 2 / s, y: (b.y0 + b.y1) / 2 - (pad.t - pad.b) / 2 / s, z: z };
    }
    function pads() {
      var compact = S.w < 700;
      return compact ? { l: 12, r: 12, t: 70, b: 150 } : { l: Math.min(S.w * 0.38, 560), r: 340, t: 90, b: 70 };
    }
    function camCountry() { var p = pads(); return fit(BGBOX, { l: p.l * 0.6, r: p.r * 0.6, t: 60, b: 50 }); }
    function camRegion(id) { var b = REG[id].box, p = pads(); return fit({ x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }, p); }
    function camAt(m) {
      var a = camCountry(), b = camRegion(S.region), t = smooth(0.12, 0.92, m);
      var z = lerp(a.z, b.z, t), k = (Math.pow(2, z) - Math.pow(2, a.z)) / (Math.pow(2, b.z) - Math.pow(2, a.z) || 1);
      return { x: lerp(a.x, b.x, clamp(k, 0, 1)), y: lerp(a.y, b.y, clamp(k, 0, 1)), z: z };
    }
    function scale() { return 256 * Math.pow(2, S.cam.z); }
    function toScreen(x, y) { var s = scale(); return [(x - S.cam.x) * s + S.w / 2, (y - S.cam.y) * s + S.h / 2]; }
    function toWorld(px, py) { var s = scale(); return [(px - S.w / 2) / s + S.cam.x, (py - S.h / 2) / s + S.cam.y]; }
    function clampCam() {
      S.cam.z = clamp(S.cam.z, 6, 16.5);
      S.cam.x = clamp(S.cam.x, BGBOX.x0 - 0.01, BGBOX.x1 + 0.01); S.cam.y = clamp(S.cam.y, BGBOX.y0 - 0.01, BGBOX.y1 + 0.01);
    }
    var fly = null;
    function flyTo(target, ms) {
      if (!S.cam) { S.cam = target; req(); return; }
      fly = { a: { x: S.cam.x, y: S.cam.y, z: S.cam.z }, b: target, t0: performance.now(), ms: ms || 900 };
      S.user = true; req();
    }

    // ------------------------------------------------------------------ tiles
    function tile(url) {
      var t = tiles[url];
      if (t) { t.used = frameN; return t.ok ? t.img : null; }
      var img = new Image(); img.decoding = 'async';
      t = tiles[url] = { img: img, ok: false, used: frameN };
      img.onload = function () { t.ok = true; tileOk++; req(); };
      img.onerror = function () { tileFail++; t.bad = true; req(); };
      img.src = url;
      return null;
    }
    function drawTiles(urlFn, maxZ, alpha) {
      var zt = clamp(Math.round(S.cam.z + (window.devicePixelRatio > 1.4 ? 0.6 : 0)), 3, maxZ), n = Math.pow(2, zt), s = scale(), ts = s / n;
      var tl = toWorld(0, 0), br = toWorld(S.w, S.h);
      var x0 = Math.floor(tl[0] * n), x1 = Math.floor(br[0] * n), y0 = Math.floor(tl[1] * n), y1 = Math.floor(br[1] * n);
      ctx.globalAlpha = alpha === undefined ? 1 : alpha;
      for (var ty = y0; ty <= y1; ty++) for (var tx = x0; tx <= x1; tx++) {
        if (ty < 0 || ty >= n) continue;
        var wxk = ((tx % n) + n) % n, p = toScreen(tx / n, ty / n), im = tile(urlFn(zt, wxk, ty));
        if (im) { ctx.drawImage(im, Math.floor(p[0]), Math.floor(p[1]), Math.ceil(ts) + 1, Math.ceil(ts) + 1); continue; }
        // while loading: the parent tile, scaled up
        if (zt > 3) {
          var pz = zt - 1, pn = n / 2, px = Math.floor(wxk / 2), py = Math.floor(ty / 2), pim = tiles[urlFn(pz, px, py)];
          if (pim && pim.ok) {
            var sx = (wxk % 2) * pim.img.naturalWidth / 2, sy = (ty % 2) * pim.img.naturalHeight / 2;
            ctx.drawImage(pim.img, sx, sy, pim.img.naturalWidth / 2, pim.img.naturalHeight / 2, Math.floor(p[0]), Math.floor(p[1]), Math.ceil(ts) + 1, Math.ceil(ts) + 1);
          }
        }
      }
      ctx.globalAlpha = 1;
    }
    function pruneTiles() {
      var keys = Object.keys(tiles);
      if (keys.length < 400) return;
      keys.sort(function (a, b) { return tiles[a].used - tiles[b].used; }).slice(0, keys.length - 300).forEach(function (k) { delete tiles[k]; });
    }

    // ------------------------------------------------------------------ drawing
    var ctx = canvas.getContext('2d'), dirty = true, raf = 0, frameN = 0, scanning = false;
    var STILL = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // a slight 3D look: the region is a slab of ground standing on the map (a lit top edge, a dark front wall, a shadow)
    function slab(q, active, solid) {
      var dz = clamp(q[2] * 0.03, 3, 16), x = q[0], y = q[1], w = q[2], h = q[3];
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = dz * 2.2; ctx.shadowOffsetY = dz * 1.2;
      ctx.fillStyle = '#05080f';
      if (solid) ctx.fillRect(x, y, w, h + dz); else ctx.fillRect(x, y + h, w, dz);
      ctx.restore();
      var g = ctx.createLinearGradient(0, y + h, 0, y + h + dz);
      g.addColorStop(0, active ? '#1d3a44' : '#1a2233'); g.addColorStop(1, '#070b14');
      ctx.fillStyle = g; ctx.fillRect(x, y + h, w, dz);
      ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(x, y + h, w, 1);
    }
    // the scanner: a bright line sweeping north to south over the active region, with a fading trail
    function scan(q) {
      var x = q[0], y = q[1], w = q[2], h = q[3], period = 4200, t = (performance.now() % period) / period;
      var ly = y + h * t, trail = Math.min(h * 0.22, 140);
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      var g = ctx.createLinearGradient(0, ly - trail, 0, ly);
      g.addColorStop(0, 'rgba(94,230,208,0)'); g.addColorStop(1, 'rgba(94,230,208,.16)');
      ctx.fillStyle = g; ctx.fillRect(x, ly - trail, w, trail);
      ctx.shadowColor = 'rgba(94,230,208,.9)'; ctx.shadowBlur = 10;
      ctx.fillStyle = 'rgba(190,255,245,.95)'; ctx.fillRect(x, ly - 1, w, 2);
      ctx.restore();
    }
    function req() { dirty = true; if (!raf && S.running) raf = requestAnimationFrame(frame); }
    function frame(now) {
      raf = 0;
      if (fly) {
        var t = clamp((performance.now() - fly.t0) / fly.ms, 0, 1), e = t * t * (3 - 2 * t);
        // zoom out a little on long hops, as map apps do
        var hop = Math.hypot(fly.b.x - fly.a.x, fly.b.y - fly.a.y) * 256 * Math.pow(2, Math.min(fly.a.z, fly.b.z)) / Math.max(S.w, 1);
        var z = lerp(fly.a.z, fly.b.z, e) - Math.min(1.5, Math.max(0, Math.log2(hop + 1) * 0.8)) * Math.sin(Math.PI * t);
        S.cam = { x: lerp(fly.a.x, fly.b.x, e), y: lerp(fly.a.y, fly.b.y, e), z: z };
        if (t >= 1) { S.cam = fly.b; fly = null; }
        dirty = true;
      }
      if (!dirty) return;
      dirty = false; frameN++;
      draw(); layoutPins(); pruneTiles();
      if (fly || scanning) req();
    }
    function path(run) { for (var i = 0; i < run.length; i++) { var p = toScreen(mx(run[i][0]), my(run[i][1])); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); } }
    function rect(r) { var a = toScreen(r.box.x0, r.box.y0), b = toScreen(r.box.x1, r.box.y1); return [a[0], a[1], b[0] - a[0], b[1] - a[1]]; }
    function draw() {
      var d = S.dpr, w = S.w, h = S.h;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.fillStyle = '#0b1220'; ctx.fillRect(0, 0, w, h);
      var bm = BASEMAPS[S.base], online = tileOk > 0 || tileFail < 12;
      if (online) {
        drawTiles(bm.url, bm.max);
        if (bm.labels) drawTiles(bm.labels, bm.labelsMax || 16, 0.9);
      }
      // Bulgaria: a soft dim outside, a teal border (the whole country is the frame of the product)
      if (BG.length) {
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, w, h); BG.forEach(path); ctx.closePath();
        ctx.fillStyle = online ? 'rgba(6,10,19,0.42)' : '#060a13'; ctx.fill('evenodd');
        if (!online) { ctx.beginPath(); BG.forEach(path); ctx.closePath(); ctx.fillStyle = '#131c2e'; ctx.fill(); }
        ctx.beginPath(); BG.forEach(path); ctx.closePath();
        ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(94,230,208,.85)'; ctx.setLineDash([]); ctx.stroke();
        ctx.restore();
      }
      // the regions: overlay of the real product, then our heat, then the frame
      scanning = false;
      ['struma', 'gabrovo'].forEach(function (id) {
        var r = REG[id], q = rect(r);
        if (q[2] < 2) return;
        var ovId = S.overlay[id], ov = null;
        if (id === S.region || q[2] > 60) {
          var list = id === S.region ? overlays() : [];
          list.forEach(function (o) { if (o.id === ovId) ov = o; });
        }
        if (q[2] > 40) slab(q, id === S.region, ov && ov.id !== 'none');
        if (ov && ov.id !== 'none') {
          var im = ovImg(ov);
          if (im) { ctx.save(); ctx.globalAlpha = S.opacity; ctx.imageSmoothingEnabled = q[2] / im.naturalWidth < 3; ctx.drawImage(im, q[0], q[1], q[2], q[3]); ctx.restore(); }
        }
        if (S.heat) {
          var H = id === 'gabrovo' ? (T ? heatGabrovo() : null) : heatStruma();
          if (H) {
            ctx.save(); ctx.imageSmoothingEnabled = true;
            ctx.globalAlpha = ov && ov.id !== 'none' ? 0.55 : 0.85;
            // far away the heat would be a few pixels: draw it as a glow so the region still reads at country scale
            if (q[2] < 40) {
              var c = [q[0] + q[2] / 2, q[1] + q[3] / 2], g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], 26);
              g.addColorStop(0, 'rgba(251,79,110,.85)'); g.addColorStop(0.45, 'rgba(251,146,60,.45)'); g.addColorStop(1, 'rgba(251,191,36,0)');
              ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], 26, 0, 7); ctx.fill();
            } else ctx.drawImage(H.canvas, q[0], q[1], q[2], q[3]);
            ctx.restore();
          }
        }
        if (id === S.region && q[2] > 60 && !STILL && S.running && S.landed) { scan(q); scanning = true; }
        ctx.save();
        ctx.strokeStyle = id === S.region ? 'rgba(94,230,208,.95)' : 'rgba(232,238,248,.55)';
        ctx.lineWidth = id === S.region ? 1.6 : 1; ctx.setLineDash(id === S.region ? [] : [4, 4]);
        ctx.strokeRect(q[0] + 0.5, q[1] + 0.5, q[2], q[3]);
        ctx.restore();
      });
      // our infrastructure in Gabrovo: small teal diamonds
      if (T && S.cam.z > 9.5) {
        ['pv', 'substation', 'dam'].forEach(function (k) {
          var o = T.ours[k]; if (!o) return;
          var p = toScreen(mx(o.lon), my(o.lat));
          ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(Math.PI / 4); ctx.fillStyle = '#5ee6d0'; ctx.strokeStyle = '#04121a'; ctx.lineWidth = 1.5;
          ctx.fillRect(-4.5, -4.5, 9, 9); ctx.strokeRect(-4.5, -4.5, 9, 9); ctx.restore();
        });
      }
      credit.textContent = (online ? bm.credit + ' · ' : 'Offline: Natural Earth outline · ') + 'Analysis: Copernicus Sentinel-2, ERA5, GloFAS; sensors and reports simulated';
      root.classList.toggle('is-offline', !online);
    }

    // ------------------------------------------------------------------ region chips (country scale)
    var regEls = {};
    function layoutRegions() {
      var far = S.cam.z < 9.2;
      Object.keys(REG).forEach(function (id) {
        var r = REG[id], b = regEls[id];
        if (!b) {
          b = regEls[id] = btn(regBox, el('span'), function (ev) { ev.stopPropagation(); goRegion(id); }, 'bm-regchip');
          b.textContent = '';
          b.appendChild(el('b', null, r.name));
          b.appendChild(el('span', 'bm-regcount'));
        }
        var n = events().filter(function (e) { return e.region === id && (e.origin === 'system' ? e.level === 'ACT' || e.level === 'INSPECT' : e.status !== 'rejected'); }).length;
        b.lastChild.textContent = n + ' flags';
        var q = rect(r), cx = q[0] + q[2] / 2, cy = q[1];
        b.hidden = !far;
        b.style.transform = 'translate(' + Math.round(cx) + 'px,' + Math.round(cy - 34) + 'px) translate(-50%, 0)';
      });
    }

    // ------------------------------------------------------------------ pins
    var pinEls = {}, groupEls = {}, R_OFF = 44, R_PIN = 17, DIRS = [];
    for (var di = 0; di < 12; di++) { var ang = -Math.PI / 2 + di * Math.PI / 6; DIRS.push([Math.cos(ang), Math.sin(ang)]); }
    var ORDER = { ACT: 0, INSPECT: 1, WATCH: 2, OK: 3 };
    function rank(e) { return e.origin === 'user' ? (e.status === 'pending' ? 0.5 : e.status === 'confirmed' ? 1.2 : 3.5) : (ORDER[e.level] === undefined ? 1.5 : ORDER[e.level]); }
    function colourOf(e) { return e.origin === 'system' ? (LEVEL_C[e.level] || '#7dd3fc') : e.status === 'confirmed' ? '#34d399' : e.status === 'pending' ? '#fbbf24' : '#7d8ba3'; }
    function pinFor(e) {
      if (pinEls[e.id]) return pinEls[e.id];
      var b = el('button', 'bm-pin'); b.type = 'button';
      var face = el('span', 'bm-pin-face'); face.appendChild(icon(e.kind)); b.appendChild(face);
      var badge = el('span', 'bm-badge'); b.appendChild(badge);
      b.addEventListener('click', function (ev) { ev.stopPropagation(); select(e.id); });
      pinsBox.appendChild(b);
      return (pinEls[e.id] = { btn: b, badge: badge, dir: 0 });
    }
    function decorate(e, P) {
      P.btn.className = 'bm-pin is-' + e.origin + ' st-' + e.status + (e.level ? ' lv-' + e.level : '') + (S.selected === e.id ? ' is-selected' : '');
      P.btn.setAttribute('aria-label', title(e) + ', ' + (e.origin === 'system' ? e.level : e.status === 'pending' ? 'awaiting validation' : e.status));
      P.badge.textContent = '';
      P.badge.appendChild(icon(e.origin === 'system' ? 'sat' : e.status === 'confirmed' ? 'check' : e.status === 'pending' ? 'clock' : 'cross'));
    }
    function groupPin(key) {
      if (groupEls[key]) return groupEls[key];
      var b = el('button', 'bm-pin is-group'); b.type = 'button';
      var face = el('span', 'bm-pin-face'), n = el('b', 'bm-count'); face.appendChild(n); b.appendChild(face);
      b.addEventListener('click', function (ev) { ev.stopPropagation(); zoomToEvents(groupEls[key].members); });
      pinsBox.appendChild(b);
      return (groupEls[key] = { btn: b, count: n, dir: 0, members: [] });
    }
    function zoomToEvents(list) {
      var b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
      list.forEach(function (e) { var p = evWorld(e); b.x0 = Math.min(b.x0, p[0]); b.x1 = Math.max(b.x1, p[0]); b.y0 = Math.min(b.y0, p[1]); b.y1 = Math.max(b.y1, p[1]); });
      var pad = 0.0006; b.x0 -= pad; b.x1 += pad; b.y0 -= pad; b.y1 += pad;
      var f = fit(b, pads()); f.z = Math.max(f.z, S.cam.z + 0.9); flyTo(f, 700);
    }
    function spot(an, prev, placed) {
      var best = null, bs = Infinity;
      DIRS.forEach(function (dv, k) {
        var x = an[0] + dv[0] * R_OFF, y = an[1] + dv[1] * R_OFF, sc = 0;
        for (var s = 0; s < 9; s++) {
          var px = s === 8 ? x : x + Math.cos(s * Math.PI / 4) * R_PIN, py = s === 8 ? y : y + Math.sin(s * Math.PI / 4) * R_PIN, wq = toWorld(px, py);
          sc += anomAtWorld(wq[0], wq[1]);
        }
        for (var t = 0.35; t < 0.8; t += 0.2) { var q = toWorld(an[0] + dv[0] * R_OFF * t, an[1] + dv[1] * R_OFF * t); sc += 0.5 * anomAtWorld(q[0], q[1]); }
        placed.forEach(function (o) { var dd = Math.hypot(o[0] - x, o[1] - y); if (dd < 42) sc += (42 - dd) * 0.7; if (Math.hypot(o[2] - x, o[3] - y) < 22) sc += 6; });
        if (x < 24 || y < 24 || x > S.w - 24 || y > S.h - 24) sc += 8;
        sc += Math.abs(dv[0]) * 0.15 + (dv[1] > 0 ? 0.4 : 0);
        if (k === prev) sc -= 0.6;
        if (!(sc === sc)) sc = 1e5;
        if (sc < bs) { bs = sc; best = [x, y, k]; }
      });
      return best || [an[0], an[1] - R_OFF, 0];
    }
    function layoutPins() {
      layoutRegions();
      var shown = S.landed && !S.peek && S.cam.z >= 9.2, placed = [], usedP = {}, usedG = {};
      lead.textContent = '';
      if (S.w) lead.setAttribute('viewBox', '0 0 ' + S.w + ' ' + S.h);
      var groups = [];
      (shown ? events().filter(visible).sort(function (a, b) { return rank(a) - rank(b); }) : []).forEach(function (e) {
        var wp = evWorld(e), an = toScreen(wp[0], wp[1]);
        if (an[0] < -40 || an[1] < -40 || an[0] > S.w + 40 || an[1] > S.h + 40) return;
        var g = null;
        if (S.selected !== e.id) groups.forEach(function (q) { if (!g && !q.lock && Math.hypot(q.an[0] - an[0], q.an[1] - an[1]) < 40) g = q; });
        if (g) { g.m.push({ e: e, an: an }); return; }
        groups.push({ an: an, m: [{ e: e, an: an }], lock: S.selected === e.id });
      });
      groups.forEach(function (g) {
        var head = g.m[0].e, single = g.m.length === 1, P, col = colourOf(head);
        if (single) { P = pinFor(head); usedP[head.id] = true; decorate(head, P); }
        else {
          var key = g.m.map(function (x) { return x.e.id; }).sort().join('|');
          P = groupPin(key); usedG[key] = true; P.members = g.m.map(function (x) { return x.e; });
          P.count.textContent = String(g.m.length);
          P.btn.className = 'bm-pin is-group' + (head.origin === 'system' ? ' lv-' + head.level : ' is-user st-' + head.status);
          P.btn.setAttribute('aria-label', g.m.length + ' events here. Zoom in.');
          var cx = 0, cy = 0; g.m.forEach(function (x) { cx += x.an[0]; cy += x.an[1]; }); g.an = [cx / g.m.length, cy / g.m.length];
        }
        P.btn.hidden = false;
        var best = spot(g.an, P.dir, placed); P.dir = best[2];
        placed.push([best[0], best[1], g.an[0], g.an[1]]);
        P.btn.style.transform = 'translate(' + (best[0] - 18).toFixed(1) + 'px,' + (best[1] - 18).toFixed(1) + 'px)';
        var dx = g.an[0] - best[0], dy = g.an[1] - best[1], L = Math.hypot(dx, dy) || 1;
        lead.appendChild(sv('line', { x1: (best[0] + dx / L * 18).toFixed(1), y1: (best[1] + dy / L * 18).toFixed(1), x2: (g.an[0] - dx / L * (single ? 5 : 2)).toFixed(1), y2: (g.an[1] - dy / L * (single ? 5 : 2)).toFixed(1), 'class': 'bm-lead', stroke: col }));
        g.m.forEach(function (x) { lead.appendChild(sv('circle', { cx: x.an[0].toFixed(1), cy: x.an[1].toFixed(1), r: single ? 5 : 3.5, 'class': 'bm-anchor' + (S.selected === x.e.id ? ' is-selected' : ''), stroke: colourOf(x.e) })); });
        if (single && head.list && S.selected === head.id) {
          var r = REG.gabrovo;
          head.list.forEach(function (z) {
            var a = toScreen.apply(null, regUV(r, z.j / 30, z.i / 30)), b = toScreen.apply(null, regUV(r, (z.j + 1) / 30, (z.i + 1) / 30));
            lead.appendChild(sv('rect', { x: a[0].toFixed(1), y: a[1].toFixed(1), width: (b[0] - a[0]).toFixed(1), height: (b[1] - a[1]).toFixed(1), 'class': 'bm-cell', stroke: col }));
          });
        }
      });
      Object.keys(pinEls).forEach(function (id) { if (!usedP[id]) pinEls[id].btn.hidden = true; });
      Object.keys(groupEls).forEach(function (k) { if (!usedG[k]) groupEls[k].btn.hidden = true; });
    }

    // ------------------------------------------------------------------ the evidence card: why this flag
    var ROLE = { 'forest ranger': 'Forest ranger', local: 'Local resident', 'rail worker': 'Rail worker', anonymous: 'Anonymous', you: 'You' };
    function title(e) {
      if (e.park) return 'Struma Valley PV · simulated park';
      if (e.burn) return 'Wildfire burn scar · EMSR822';
      if (e.origin === 'user') return (REPORT_KIND[e.report.kind] || 'Dry fuel reported') + ' · ' + e.id;
      if (e.sensor) return e.sensor.what.charAt(0).toUpperCase() + e.sensor.what.slice(1) + ' · ' + e.id;
      return (e.kind === 'flame' ? 'Fire danger' : 'Flood risk') + ' · ' + e.cells + ' km² · ' + e.id;
    }
    function evidenceCrop(e, box) {        // the Sentinel-2 pixels around the spot, about 4 km across, with the spot ringed
      var o = null; overlaysFor(e).forEach(function (x) { if (x.id === e.evidence) o = x; });
      if (!o) return;
      var fig = el('figure', 'bm-ev'), c = el('canvas'), cap = el('figcaption');
      c.width = 280; c.height = 160;
      fig.appendChild(c); fig.appendChild(cap); box.appendChild(fig);
      cap.textContent = o.name + (o.date ? ' · ' + o.date : '') + ' · real pixels around the flag';
      loadImg(ovSrc(o)).then(function (im) {
        if (!im) { fig.remove(); return; }
        var x = c.getContext('2d'), r = REG[e.region], km = e.region === 'gabrovo' ? 30 : 24, span = 4.5 / km;
        var W = im.naturalWidth, H = im.naturalHeight, sw = span * W, sh = sw * c.height / c.width;
        var sx = clamp(e.uv[0] * W - sw / 2, 0, W - sw), sy = clamp(e.uv[1] * H - sh / 2, 0, H - sh);
        x.imageSmoothingEnabled = false; x.drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
        var px = (e.uv[0] * W - sx) / sw * c.width, py = (e.uv[1] * H - sy) / sh * c.height;
        x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.arc(px, py, 9, 0, 7); x.stroke();
        x.strokeStyle = colourOf(e); x.lineWidth = 1.5; x.beginPath(); x.arc(px, py, 12, 0, 7); x.stroke();
        var bar = c.width / 4.5;                     // a 1 km scale bar
        x.fillStyle = 'rgba(6,10,19,.75)'; x.fillRect(8, c.height - 22, bar + 34, 16);
        x.fillStyle = '#fff'; x.fillRect(12, c.height - 15, bar, 2); x.font = '600 10px system-ui'; x.fillText('1 km', bar + 16, c.height - 10);
      });
      var b = btn(box, el('span'), function () { S.region = e.region; S.overlay[e.region] = o.id; syncPanel(); req(); }, 'bm-btn');
      b.textContent = 'Show ' + o.name + ' on the map';
    }
    function overlaysFor(e) { var keep = S.region; S.region = e.region; var l = overlays(); S.region = keep; return l; }
    function select(id) {
      S.selected = id;
      var e = null; events().forEach(function (x) { if (x.id === id) e = x; });
      card.textContent = '';
      if (!e) { card.hidden = true; root.classList.remove('has-card'); req(); return; }
      if (e.region && e.region !== S.region) { S.region = e.region; syncPanel(); }   // the layers follow the flag
      var head = el('div', 'bm-card-h'), tag = el('span', 'bm-tag ' + (e.origin === 'system' ? 'is-system' : 'st-' + e.status));
      tag.appendChild(icon(e.origin === 'system' ? 'sat' : e.status === 'confirmed' ? 'check' : e.status === 'pending' ? 'clock' : 'cross'));
      tag.appendChild(document.createTextNode(e.origin === 'system' ? 'Flag · ' + (e.level || '') : e.status === 'confirmed' ? 'Report · confirmed' : e.status === 'pending' ? 'Report · awaiting validation' : 'Report · rejected'));
      head.appendChild(tag);
      var x = btn(head, icon('cross'), function () { select(null); }, 'bm-x'); x.setAttribute('aria-label', 'Close');
      card.appendChild(head);
      card.appendChild(el('h3', null, title(e)));
      card.appendChild(el('p', 'bm-kicker', 'Why this flag'));
      var dl = el('dl', 'bm-facts');
      function fact(k, v, cls) { if (v === undefined || v === null || v === '') return; dl.appendChild(el('dt', null, k)); dl.appendChild(el('dd', cls || null, v)); }
      if (e.src) {
        var n = Object.keys(e.src).length;
        if (e.cells) { fact('Level', e.level + ' · ' + n + ' independent source' + (n > 1 ? 's' : ''), 'lv-' + e.level); fact('Area', e.cells + ' zone' + (e.cells > 1 ? 's' : '') + ' of 1 km'); }
        if (isFinite(e.near_km)) fact('Nearest asset', e.near_km.toFixed(1) + ' km from our PV park, substation or a power line');
        card.appendChild(dl);
        var ul = el('ul', 'bm-src');
        Object.keys(e.src).forEach(function (s) { var li = el('li'); li.appendChild(el('b', null, SRC_NAME[s] || s)); li.appendChild(el('span', null, e.src[s])); ul.appendChild(li); });
        card.appendChild(ul);
      } else if (e.sensor) {
        fact('Reading', e.sensor.value + ' ' + e.sensor.unit); fact('Flag', e.sensor.flag ? 'raised' : 'none'); card.appendChild(dl);
        card.appendChild(el('p', 'bm-fine', e.sensor.reason));
      } else if (e.report) {
        var r = e.report;
        fact('From', (ROLE[r.role] || r.role) + (r.gnss_auth ? ' · Galileo-authenticated position' : ' · position not authenticated'));
        fact('When', String(r.time || '').slice(0, 16).replace('T', ' ') + ' UTC'); card.appendChild(dl);
        card.appendChild(el('p', 'bm-quote', r.text));
        if (r.checks) {
          var tb = el('table', 'bm-checks');
          ['origin', 'alive', 'physics', 'agreement'].forEach(function (k) {
            var c = r.checks[k]; if (!c) return;
            var tr = el('tr'); tr.appendChild(el('td', null, k)); tr.appendChild(el('td', c.ok ? 'ok' : 'bad', (c.ok ? '✓ ' : '✕ ') + (c.reason || ''))); tb.appendChild(tr);
          });
          card.appendChild(tb);
        }
        if (e.status === 'pending') btn(card, 'Validate against satellite and weather', function () { validate(e); }, 'bm-btn bm-btn-primary');
      }
      evidenceCrop(e, card);
      if (e.park) { var a = el('a', 'bm-btn', 'Open the park dashboard'); a.href = 'dashboard.html'; card.appendChild(a); }
      card.hidden = false; root.classList.add('has-card'); req();
    }
    function validate(e) {
      var z = null, i = Math.floor(e.uv[1] * 30), j = Math.floor(e.uv[0] * 30), inside = e.uv[0] >= 0 && e.uv[0] <= 1 && e.uv[1] >= 0 && e.uv[1] <= 1;
      var r = e.report; r.checks = r.checks || {};
      if (inside && e.region === 'gabrovo' && T) {
        T.scenarios[S.scn].zones.forEach(function (q) { if (q.i === i && q.j === j) z = q; });
        // a 3 x 3 km neighbourhood: a report is rarely placed on the exact km of the zone
        if (!z) T.scenarios[S.scn].zones.forEach(function (q) { if (!z && Math.abs(q.i - i) <= 1 && Math.abs(q.j - j) <= 1 && Object.keys(q.src || {}).length) z = q; });
      }
      var burn = inside && e.region === 'struma' ? Math.max(sample(CAN.heat_st, e.uv[0], e.uv[1]), sample(CAN.heat_st, clamp(e.uv[0] + 0.02, 0, 1), e.uv[1]), sample(CAN.heat_st, clamp(e.uv[0] - 0.02, 0, 1), e.uv[1]), sample(CAN.heat_st, e.uv[0], clamp(e.uv[1] + 0.02, 0, 1)), sample(CAN.heat_st, e.uv[0], clamp(e.uv[1] - 0.02, 0, 1))) : 0;
      if (z && Object.keys(z.src || {}).length) { r.checks.agreement = { ok: true, reason: 'Zone ' + z.level + ' here: ' + Object.keys(z.src).map(function (s) { return SRC_NAME[s] || s; }).join(' + ') + ' agree.' }; r.verdict = 'trusted'; r.confirmed = true; e.status = 'confirmed'; }
      else if (burn > 0) { r.checks.agreement = { ok: true, reason: 'Sentinel-2 dNBR marks burned pixels within about 0.5 km.' }; r.verdict = 'trusted'; r.confirmed = true; e.status = 'confirmed'; }
      else r.checks.agreement = { ok: false, reason: inside ? 'No independent source flags this spot yet. It stays awaiting validation.' : 'Outside the regions we analyse. It stays awaiting validation.' };
      heatRev++; syncFilters(); select(e.id);
    }

    // ------------------------------------------------------------------ the panel (layers), like a map app's side sheet
    function goRegion(id) { S.region = id; select(null); syncPanel(); flyTo(camRegion(id), 1100); }
    function syncPanel() {
      panel.textContent = '';
      var h = el('div', 'bm-ph');
      h.appendChild(icon('layers')); h.appendChild(el('b', null, 'Layers'));
      panel.appendChild(h);
      var regs = el('div', 'bm-seg'); regs.setAttribute('role', 'group'); regs.setAttribute('aria-label', 'Region');
      btn(regs, 'Bulgaria', function () { select(null); flyTo(camCountry(), 1100); }).setAttribute('aria-pressed', 'false');
      ['gabrovo', 'struma'].forEach(function (id) { btn(regs, id === 'gabrovo' ? 'Gabrovo' : 'Struma', function () { goRegion(id); }).setAttribute('aria-pressed', String(S.region === id)); });
      panel.appendChild(regs);
      panel.appendChild(el('p', 'bm-psub', REG[S.region].sub));
      if (S.region === 'gabrovo' && T) {
        var sc = el('div', 'bm-seg bm-seg-sm'); sc.setAttribute('role', 'group'); sc.setAttribute('aria-label', 'Scenario');
        [['summer', 'Summer · fire'], ['flood', 'Flood · May 2026']].forEach(function (s) {
          btn(sc, s[1], function () { S.scn = s[0]; S.overlay.gabrovo = S.overlay.gabrovo === 'none' ? 'none' : (s[0] === 'summer' ? 'summer_ndmi' : 'flood_dndwi'); select(null); syncPanel(); req(); }).setAttribute('aria-pressed', String(S.scn === s[0]));
        });
        panel.appendChild(sc);
      }
      // heatmap
      var hr = el('label', 'bm-row'), hc = el('input'); hc.type = 'checkbox'; hc.checked = S.heat;
      hc.addEventListener('change', function () { S.heat = hc.checked; req(); });
      hr.appendChild(hc);
      var ht = el('span'); ht.appendChild(el('b', null, 'Heatmap · our analysis'));
      ht.appendChild(el('small', null, S.region === 'gabrovo' ? 'Fused 1 km zones, sensor flags and confirmed reports' : 'Burned pixels, Sentinel-2 dNBR 28 Jul 2025'));
      hr.appendChild(ht); panel.appendChild(hr);
      var ramp = el('div', 'bm-ramp'); ramp.appendChild(el('span', null, '1 source')); ramp.appendChild(el('i')); ramp.appendChild(el('span', null, '3+ agree')); panel.appendChild(ramp);
      // overlay of the real product
      panel.appendChild(el('p', 'bm-plabel', 'Sentinel overlay · the pixels behind the flags'));
      var list = el('div', 'bm-ovs'); list.setAttribute('role', 'radiogroup'); list.setAttribute('aria-label', 'Satellite overlay');
      overlays().forEach(function (o) {
        var b = btn(list, el('span'), function () { S.overlay[S.region] = o.id; syncPanel(); req(); }, 'bm-ov');
        b.textContent = ''; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(S.overlay[S.region] === o.id));
        b.appendChild(el('b', null, o.name)); if (o.date) b.appendChild(el('span', null, o.date));
      });
      panel.appendChild(list);
      var op = el('label', 'bm-op'); op.appendChild(el('span', null, 'Opacity'));
      var rg = el('input'); rg.type = 'range'; rg.min = '0.1'; rg.max = '1'; rg.step = '0.05'; rg.value = String(S.opacity);
      rg.disabled = S.overlay[S.region] === 'none';
      rg.addEventListener('input', function () { S.opacity = +rg.value; req(); });
      op.appendChild(rg); panel.appendChild(op);
      syncFilters(); layoutRegions();
    }
    function syncFilters() {
      filt.textContent = '';
      var n = { system: 0, confirmed: 0, pending: 0, rejected: 0 };
      events().forEach(function (e) { n[e.origin === 'system' ? 'system' : e.status]++; });
      [['system', 'Satellites & sensors', 'sat'], ['confirmed', 'Confirmed', 'check'], ['pending', 'Awaiting validation', 'clock'], ['rejected', 'Rejected', 'cross']].forEach(function (f) {
        var b = btn(filt, el('span'), function () { S.show[f[0]] = !S.show[f[0]]; syncFilters(); req(); }, 'bm-chip f-' + f[0]);
        b.textContent = ''; b.appendChild(icon(f[2])); b.appendChild(el('span', null, f[1])); b.appendChild(el('em', null, String(n[f[0]])));
        b.setAttribute('aria-pressed', String(S.show[f[0]]));
      });
      notify();
    }
    function syncBase() {
      baseBtn.textContent = '';
      var other = S.base === 'map' ? 'sat' : 'map';
      baseBtn.className = 'bm-base is-' + other;
      baseBtn.appendChild(el('i')); baseBtn.appendChild(el('span', null, BASEMAPS[other].name));
      baseBtn.setAttribute('aria-label', 'Switch the basemap to ' + BASEMAPS[other].name);
    }
    baseBtn.type = 'button';
    baseBtn.addEventListener('click', function () { S.base = S.base === 'map' ? 'sat' : 'map'; syncBase(); req(); });
    btn(tools, icon('plus'), function () { zoomBy(1); }).setAttribute('aria-label', 'Zoom in');
    btn(tools, icon('minus'), function () { zoomBy(-1); }).setAttribute('aria-label', 'Zoom out');
    btn(tools, icon('target'), function () { flyTo(camRegion(S.region), 800); }).setAttribute('aria-label', 'Back to the region');
    var peek = btn(tools, icon('eye'), function () { }); peek.setAttribute('aria-label', 'Hold to hide the pins'); peek.title = 'Hold to look under the pins';
    function setPeek(on) { S.peek = on; root.classList.toggle('is-peek', on); req(); }
    peek.addEventListener('pointerdown', function (e) { e.preventDefault(); setPeek(true); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) { peek.addEventListener(n, function () { setPeek(false); }); });
    peek.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setPeek(true); } });
    peek.addEventListener('keyup', function () { setPeek(false); });

    function zoomBy(dz, px, py) {
      if (!S.landed) return;
      fly = null;
      px = px === undefined ? S.w / 2 : px; py = py === undefined ? S.h / 2 : py;
      var before = toWorld(px, py);
      S.cam.z += dz; clampCam();
      var after = toWorld(px, py);
      S.cam.x += before[0] - after[0]; S.cam.y += before[1] - after[1]; clampCam();
      S.user = true; req();
    }

    // ------------------------------------------------------------------ pointer
    var ptrs = {}, drag = null;
    function pdist() { var v = Object.keys(ptrs).map(function (k) { return ptrs[k]; }); return v.length < 2 ? 0 : Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]); }
    canvas.addEventListener('pointerdown', function (e) {
      if (!S.landed) return;
      fly = null; S.engaged = true; root.classList.add('is-engaged');
      ptrs[e.pointerId] = [e.offsetX, e.offsetY];
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      drag = { x: e.offsetX, y: e.offsetY, cx: S.cam.x, cy: S.cam.y, moved: false, pinch: Object.keys(ptrs).length === 2 ? { d: pdist(), z: S.cam.z } : null };
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!drag || !ptrs[e.pointerId]) return;
      ptrs[e.pointerId] = [e.offsetX, e.offsetY];
      if (drag.pinch && Object.keys(ptrs).length === 2) { S.cam.z = drag.pinch.z + Math.log2(pdist() / (drag.pinch.d || 1)); clampCam(); S.user = true; req(); return; }
      var dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (!drag.moved) return;
      var s = scale(); S.cam.x = drag.cx - dx / s; S.cam.y = drag.cy - dy / s; clampCam(); S.user = true;
      root.classList.add('is-dragging'); req();
    });
    function up(e) {
      if (!ptrs[e.pointerId]) return;
      delete ptrs[e.pointerId]; root.classList.remove('is-dragging');
      if (drag && !drag.moved && !drag.pinch) {
        var w = toWorld(e.offsetX, e.offsetY), hit = null;
        Object.keys(REG).forEach(function (id) { var b = REG[id].box; if (w[0] >= b.x0 && w[0] <= b.x1 && w[1] >= b.y0 && w[1] <= b.y1) hit = id; });
        if (hit && hit !== S.region && S.cam.z < 10) goRegion(hit); else select(null);
      }
      drag = Object.keys(ptrs).length ? drag : null;
    }
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    root.addEventListener('pointerleave', function () { S.engaged = false; root.classList.remove('is-engaged'); });
    root.addEventListener('wheel', function (e) {
      if (!S.landed || !(S.engaged || e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      var r = canvas.getBoundingClientRect();
      zoomBy(-e.deltaY * (e.deltaMode ? 0.08 : 0.003), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    root.addEventListener('keydown', function (e) { if (e.key === 'Escape') select(null); });
    canvas.addEventListener('keydown', function (e) {
      if (!S.landed) return;
      var st = 80 / scale(), done = true;
      if (e.key === 'ArrowLeft') S.cam.x -= st; else if (e.key === 'ArrowRight') S.cam.x += st;
      else if (e.key === 'ArrowUp') S.cam.y -= st; else if (e.key === 'ArrowDown') S.cam.y += st;
      else if (e.key === '+' || e.key === '=') zoomBy(0.5); else if (e.key === '-') zoomBy(-0.5); else done = false;
      if (done) { e.preventDefault(); clampCam(); S.user = true; req(); }
    });

    // ------------------------------------------------------------------ size and lifecycle
    function resize() {
      var r = root.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return;
      S.w = r.width; S.h = r.height; S.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(S.w * S.dpr); canvas.height = Math.round(S.h * S.dpr);
      root.classList.toggle('is-compact', S.w < 700);
      if (!S.user || !S.landed) S.cam = camAt(S.m);
      req();
    }
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(root);
    api.setProgress = function (m) {
      m = clamp(+m || 0, 0, 1);
      var changed = Math.abs(m - S.m) > 1e-4;
      S.m = m;
      var landed = m >= 0.97;
      if (landed !== S.landed) { S.landed = landed; root.classList.toggle('is-landed', landed); if (!landed) { S.user = false; fly = null; select(null); } }
      if (changed && (!S.user || !landed)) { fly = null; S.cam = camAt(m); }
      root.style.setProperty('--bm-ui', smooth(0.85, 1, m).toFixed(3));
      req();
    };
    api.pause = function () { S.running = false; };
    api.resume = function () { if (!S.running) { S.running = true; req(); } };
    api.resize = resize;
    // ------------------------------------------------------------------ for the mobile page: reports from people, the event list
    function lonOf(x) { return x * 360 - 180; }
    function latOf(y) { return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI; }
    function regionAt(x, y) {
      var hit = null, best = Infinity;
      Object.keys(REG).forEach(function (id) {
        var b = REG[id].box, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, d = Math.hypot(x - cx, y - cy);
        if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) d = -1;
        if (d < best) { best = d; hit = id; }
      });
      return hit;
    }
    var KIND_ICON = { fire: 'flame', dry_fuel: 'flame', flood: 'drop', dam_break: 'dam', power: 'bolt', other: 'report' };
    api.center = function () { return { lat: latOf(S.cam.y), lon: lonOf(S.cam.x), z: S.cam.z }; };
    api.flyTo = function (lat, lon, z) { flyTo({ x: mx(lon), y: my(lat), z: z || Math.max(S.cam.z, 12.5) }, 800); };
    api.addReport = function (o) {
      var x = mx(o.lon), y = my(o.lat), id = o.id || ('YOU-' + String(userReports.length + 1).padStart(2, '0'));
      var region = regionAt(x, y), uv = worldUV(REG[region], x, y), inside = uv[0] >= 0 && uv[0] <= 1 && uv[1] >= 0 && uv[1] <= 1;
      var r = { id: id, role: o.role || 'you', gnss_auth: false, uv: uv, time: o.time || new Date().toISOString(), kind: o.kind || 'other', text: o.text || '',
        lat: o.lat, lon: o.lon, accuracy: o.accuracy, located: o.located || 'map',
        checks: { origin: { ok: true, reason: 'sent from this phone; ' + (o.located === 'gps' ? 'GPS position' + (o.accuracy ? ' ±' + Math.round(o.accuracy) + ' m' : '') + ', not Galileo-authenticated' : 'position picked on the map') },
          alive: { ok: true, reason: 'new report' } },
        verdict: 'trusted', confirmed: false };
      var e = { region: region, id: id, origin: 'user', kind: KIND_ICON[r.kind] || 'report', report: r, uv: uv, status: 'pending', scn: S.scn, mine: true,
        evidence: region === 'struma' ? 's2_dnbr' : S.scn === 'summer' ? 'summer_ndmi' : 'flood_dndwi', outside: !inside };
      if (o.status === 'confirmed' || o.status === 'rejected') { e.status = o.status; r.confirmed = o.status === 'confirmed'; }
      if (o.scn) e.scn = o.scn;
      userReports.push(e); heatRev++;
      syncFilters();
      if (!o.quiet) { flyTo({ x: x, y: y, z: Math.max(S.cam.z, 12) }, 700); select(id); }
      req();
      return id;
    };
    api.reports = function () { return userReports.map(function (e) { var r = e.report; return { id: e.id, kind: r.kind, text: r.text, role: r.role, lat: r.lat, lon: r.lon, accuracy: r.accuracy, located: r.located, time: r.time, status: e.status, scn: e.scn }; }); };
    api.events = function () {
      return events().map(function (e) {
        var w = evWorld(e);
        return { id: e.id, title: title(e), region: e.region, origin: e.origin, level: e.level, status: e.status, kind: e.kind, colour: colourOf(e), mine: !!e.mine,
          time: e.report ? e.report.time : null, lat: latOf(w[1]), lon: lonOf(w[0]), rank: rank(e) };
      });
    };
    api.select = function (id) {
      var e = null; events().forEach(function (x) { if (x.id === id) e = x; });
      if (!e) return select(null);
      var w = evWorld(e); flyTo({ x: w[0], y: w[1], z: Math.max(S.cam.z, 12) }, 700); select(id);
    };
    api.region = function (id) { if (REG[id]) goRegion(id); else { select(null); flyTo(camCountry(), 1000); } };
    api.scenario = function (scn) { if (scn !== S.scn && T && T.scenarios[scn]) { S.scn = scn; select(null); syncPanel(); req(); } return S.scn; };
    api.onChange = function (f) { listeners.push(f); };
    api.state = function () { return { m: S.m, landed: S.landed, region: S.region, scn: S.scn, cam: S.cam, overlay: S.overlay, tiles: [tileOk, tileFail], selected: S.selected }; };

    heatStruma();
    S.cam = camAt(0);
    syncPanel(); syncBase();
    resize();
    return api;
  }

  window.TSMap = { create: create };
})();
