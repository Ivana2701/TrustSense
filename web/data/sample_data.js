// SAMPLE DATA fallback. Used only when data/dashboard_data.js (the real pipeline output) is absent.
// Shape follows PLAN.md section 4 exactly. Values here are synthetic and are flagged in the UI as "SAMPLE DATA".
(function () {
  if (window.TS_DATA) return;
  window.TS_SAMPLE = true;

  var N = 1008, STEP = 10, T0 = Date.UTC(2025, 6, 20, 0, 0, 0);
  var seed = 20250720;
  function rnd() { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; var t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function gauss() { return Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2831853 * rnd()); }
  function idx(day, h, m) { return (day - 20) * 144 + h * 6 + Math.round((m || 0) / 10); }
  function iso(i) { return new Date(T0 + i * STEP * 60000).toISOString().replace(".000Z", "Z"); }
  function r2(v) { return Math.round(v * 100) / 100; }
  function r3(v) { return Math.round(v * 1000) / 1000; }

  var times = [], tAir = [], ghi = [], wind = [], pm25 = [], aod = [], satGhi = [];
  var cloud = 0;
  for (var i = 0; i < N; i++) {
    times.push(iso(i));
    var h = (i % 144) / 6, day = Math.floor(i / 144);
    var sun = Math.max(0, Math.sin(Math.PI * (h - 3.3) / 13.4));
    if (h < 3.3 || h > 16.7) sun = 0;
    cloud = 0.97 * cloud + 0.03 * (rnd() < (day === 1 ? 0.5 : 0.12) ? rnd() : 0);
    var g = 960 * Math.pow(sun, 1.15) * (1 - 0.7 * cloud);
    ghi.push(Math.round(g));
    satGhi.push(Math.round(g * (0.97 + 0.04 * rnd())));
    tAir.push(r2(25.5 + day * 0.5 + 8.5 * Math.sin(Math.PI * (h - 8.5) / 12) + 0.25 * gauss()));
    wind.push(r2(Math.max(0.2, 2.2 + 1.6 * Math.sin(i / 37) + 0.5 * gauss())));
    var smoke = day >= 6 ? Math.max(0, Math.sin((i - 864) / 46)) : 0;
    pm25.push(r2(9 + 3 * Math.sin(i / 90) + 22 * smoke + rnd()));
    aod.push(r3(0.14 + 0.04 * Math.sin(i / 120) + 0.35 * smoke));
  }
  // thermal lag of irradiance
  var gl = [], acc = 0;
  for (i = 0; i < N; i++) { acc += (ghi[i] - acc) * 0.35; gl.push(acc); }

  function mk(id, kind, quantity, unit, x, y) {
    return { id: id, kind: kind, quantity: quantity, unit: unit, x: x, y: y, values: [], expected: [], trust: [], risk: [], naive_risk: [], verdict: [], naive_verdict: [] };
  }
  var sensors = [];
  for (var k = 0; k < 10; k++) sensors.push(mk("INV-" + (k < 9 ? "0" : "") + (k + 1), "inverter", "temperature", "°C", 40 + (k % 5) * 60, k < 5 ? 60 : 140));
  sensors.push(mk("TR-01", "transformer", "temperature", "°C", 330, 100));
  sensors.push(mk("TR-01", "transformer", "load", "%", 330, 100));
  sensors.push(mk("MET-01", "met", "air_temperature", "°C", 0, 10));
  sensors.push(mk("MET-01", "met", "irradiance", "W/m²", 0, 10));
  sensors.push(mk("MET-01", "met", "wind_speed", "m/s", 0, 10));

  var F1a = idx(23, 8), T6a = idx(23, 10, 30), T6b = idx(24, 0), T7a = idx(22, 9), T7b = idx(22, 15),
      J1a = idx(24, 11), J1b = idx(24, 11, 40), T1a = idx(25, 0), T1b = idx(26, 0), C1a = idx(26, 10), C1b = idx(26, 14);

  function verdictOf(r) { return r >= 0.8 ? 3 : r >= 0.5 ? 2 : r >= 0.28 ? 1 : 0; }
  var kcoef = [];
  sensors.forEach(function (s, si) {
    var kk = 0.026 + 0.004 * rnd(), b = 3 + 2 * rnd();
    kcoef.push([kk, b]);
    var frozen = null, lastTrusted = 0;
    for (var i = 0; i < N; i++) {
      var exp, val, trust = 0, anomaly = 0, naive;
      if (s.kind === "inverter") {
        exp = tAir[i] + kk * gl[i] + b; val = exp + 0.35 * gauss();
      } else if (s.quantity === "temperature") {
        exp = tAir[i] + 0.022 * gl[i] + 12; val = exp + 0.4 * gauss();
      } else if (s.quantity === "load") {
        exp = Math.min(100, gl[i] / 9.6 * 0.82); val = Math.max(0, exp + 0.8 * gauss());
      } else if (s.quantity === "air_temperature") { exp = tAir[i]; val = exp + 0.3 * gauss();
      } else if (s.quantity === "irradiance") { exp = ghi[i]; val = Math.max(0, exp * (1 + 0.02 * gauss()));
      } else { exp = wind[i]; val = Math.max(0, exp + 0.2 * gauss()); }
      var real = val;
      // F1: real fault, INV-07 overheats gradually
      if (s.id === "INV-07" && i >= F1a && i < T6b) { real = val + Math.min(24, (i - F1a) * 1.15); val = real; }
      // T6: INV-07 replays INV-06 and hides F1
      if (s.id === "INV-07" && i >= T6a && i < T6b) { val = sensors[5].values[i] + 0.02 * gauss(); trust = 2; }
      // T7: INV-03 frozen for 6 h
      if (s.id === "INV-03" && i >= T7a && i < T7b) { if (frozen === null) frozen = val; val = frozen; trust = i - T7a >= 3 ? 2 : 0; }
      // J1: INV-05 jump +25 K
      if (s.id === "INV-05" && i >= J1a && i < J1b) { val += 25; trust = 2; }
      // T1: TR-01 clock shifted by 3 h
      if (s.id === "TR-01" && i >= T1a && i < T1b) {
        var j = Math.max(0, i - 18);
        val = s.quantity === "load" ? Math.max(0, Math.min(100, gl[j] / 9.6 * 0.82) + 0.8 * gauss()) : tAir[j] + 0.022 * gl[j] + 12 + 0.4 * gauss();
        trust = (i % 144) > 30 ? 2 : 1;
      }
      // C1: real transformer overload
      if (s.id === "TR-01" && i >= C1a && i < C1b) {
        var ramp = Math.min(1, (i - C1a) / 6);
        val += s.quantity === "load" ? 34 * ramp : 21 * ramp;
      }
      var scale = s.quantity === "load" ? 30 : s.quantity === "irradiance" ? 400 : 22;
      naive = Math.max(0, Math.min(1, Math.abs(val - exp) / scale + 0.03 * rnd()));
      anomaly = Math.max(0, Math.min(1, Math.abs(real - exp) / scale + 0.03 * rnd()));
      var risk;
      if (trust === 0) { risk = anomaly; lastTrusted = anomaly; }
      else if (s.id === "INV-07") { risk = Math.max(0.62, Math.min(0.78, lastTrusted)); }   // hold last trusted anomaly
      else { risk = Math.max(0.3, lastTrusted); }
      s.expected.push(r2(exp)); s.values.push(r2(val)); s.trust.push(trust);
      s.risk.push(r3(risk)); s.naive_risk.push(r3(naive));
      s.verdict.push(verdictOf(risk)); s.naive_verdict.push(verdictOf(naive));
    }
  });

  var events = [
    { id: "F1", type: "fault", sensor: "INV-07", start: iso(F1a), end: iso(T6b), title: "Real fault: INV-07 overheating", detected: true, first_detected: iso(F1a + 4), check: "3 · Physics", reason: "Smooth, physically plausible rise above the thermal model; signal stays trusted, alarm raised." },
    { id: "T6", type: "tamper", sensor: "INV-07", start: iso(T6a), end: iso(T6b), title: "INV-07 replays INV-06 to hide F1", detected: true, first_detected: iso(T6a + 6), check: "4 · Agreement", reason: "Difference to INV-06 has near-zero variance; residual of INV-07 steps down 17 K at onset." },
    { id: "T7", type: "tamper", sensor: "INV-03", start: iso(T7a), end: iso(T7b), title: "INV-03 frozen for 6 h", detected: true, first_detected: iso(T7a + 3), check: "2 · Liveness", reason: "Identical value for 30+ min while irradiance changed by more than 120 W/m²." },
    { id: "J1", type: "tamper", sensor: "INV-05", start: iso(J1a), end: iso(J1b), title: "INV-05 jump of +25 K", detected: true, first_detected: iso(J1a), check: "3 · Physics", reason: "+25 K in one 10-minute step; exceeds the thermal rate limit with no change in irradiance." },
    { id: "T1", type: "tamper", sensor: "TR-01", start: iso(T1a), end: iso(T1b), title: "TR-01 clock shifted by 3 h", detected: true, first_detected: iso(T1a + 36), check: "1 · Provenance", reason: "Load curve lags ERA5 irradiance and the pvlib solar position by 180 min." },
    { id: "C1", type: "fault", sensor: "TR-01", start: iso(C1a), end: iso(C1b), title: "Real transformer overload", detected: true, first_detected: iso(C1a + 3), check: "3 · Physics", reason: "Load and temperature rise together at a plausible rate; corroborated by both TR-01 channels." }
  ];

  var next = { 0: "No action.", 1: "Keep watching; re-check in 1 h.", 2: "Send a technician to inspect on site.", 3: "Act now: reduce load and dispatch crew." };
  var names = ["OK", "WATCH", "INSPECT", "ACT"];
  var alarms = events.map(function (e) {
    var s = sensors.filter(function (x) { return x.id === e.sensor; })[0];
    var i = Math.round((Date.parse(e.first_detected) - T0) / 600000) + 6;
    var v = e.id === "C1" ? 3 : e.id === "T6" || e.id === "F1" ? 2 : Math.max(1, s.verdict[i]);
    return { time: e.first_detected, sensor: e.sensor, verdict: v, trust: e.type === "tamper" ? 2 : 0, title: e.title, reason: e.reason, next_step: next[v] };
  }).sort(function (a, b) { return a.time < b.time ? -1 : 1; });

  function hex(n) { var s = ""; for (var i = 0; i < n; i++) s += "0123456789abcdef"[Math.floor(rnd() * 16)]; return s; }
  function report(sensor, i, A, Q, C, S, risk, v, nv, checks) {
    return { A: A, Q: Q, C: C, S: S, risk: risk, verdict: v, naive_verdict: nv, next_step: next[v], checks: checks, signature: hex(128), ledger_hash: hex(64) };
  }
  var reports = {};
  reports["INV-07@" + iso(idx(23, 12))] = report("INV-07", idx(23, 12), 0.81, 0.31, 0.25, 0.97, 0.68, 2, 0, [
    { name: "1 · Provenance", score: 1.0, reason: "Record hashes verify; no gaps or duplicates; no clock lag." },
    { name: "2 · Liveness", score: 1.0, reason: "Value changes with irradiance." },
    { name: "3 · Physics", score: 0.55, reason: "Residual dropped 17.3 K in one step at 10:30 UTC without a physical cause." },
    { name: "4 · Agreement", score: 0.02, reason: "INV-07 − INV-06 has std 0.02 K over 90 min: a replayed copy. Last trusted reading was +19 K above model." }
  ]);
  reports["INV-07@" + iso(idx(23, 10))] = report("INV-07", idx(23, 10), 0.62, 0.98, 0.5, 0.94, 0.6, 2, 2, [
    { name: "1 · Provenance", score: 1.0, reason: "Record hashes verify." },
    { name: "2 · Liveness", score: 1.0, reason: "Value changes with irradiance." },
    { name: "3 · Physics", score: 0.95, reason: "Rise of 1.1 K per step is physically plausible: real anomaly, not tampering." },
    { name: "4 · Agreement", score: 0.97, reason: "Neighbours behave independently; MET-01 agrees with ERA5." }
  ]);
  reports["INV-03@" + iso(idx(22, 12))] = report("INV-03", idx(22, 12), 0.12, 0.4, 0.5, 0.99, 0.3, 1, 0, [
    { name: "1 · Provenance", score: 1.0, reason: "Record hashes verify." },
    { name: "2 · Liveness", score: 0.0, reason: "Same value for 180 min while irradiance moved 410 W/m²." },
    { name: "3 · Physics", score: 0.6, reason: "Residual drifts as the model moves and the reading does not." },
    { name: "4 · Agreement", score: 0.7, reason: "Neighbours follow the sun; INV-03 does not." }
  ]);
  reports["INV-05@" + iso(idx(24, 11, 20))] = report("INV-05", idx(24, 11, 20), 0.1, 0.35, 0.75, 0.99, 0.3, 1, 3, [
    { name: "1 · Provenance", score: 1.0, reason: "Record hashes verify." },
    { name: "2 · Liveness", score: 1.0, reason: "Value changes." },
    { name: "3 · Physics", score: 0.0, reason: "+25 K in 10 min exceeds the thermal rate limit (max 4 K per step)." },
    { name: "4 · Agreement", score: 0.4, reason: "No neighbour and no weather source shows a matching change." }
  ]);
  reports["TR-01@" + iso(idx(25, 12))] = report("TR-01", idx(25, 12), 0.15, 0.3, 0.5, 0.96, 0.3, 1, 2, [
    { name: "1 · Provenance", score: 0.0, reason: "Load lags the sun by 180 min (cross-correlation with ERA5 irradiance)." },
    { name: "2 · Liveness", score: 1.0, reason: "Value changes." },
    { name: "3 · Physics", score: 0.5, reason: "Residual pattern is the model shifted in time." },
    { name: "4 · Agreement", score: 0.6, reason: "Inverters peak 3 h earlier than the transformer." }
  ]);
  reports["TR-01@" + iso(idx(26, 12))] = report("TR-01", idx(26, 12), 0.93, 0.97, 1.0, 0.99, 0.91, 3, 3, [
    { name: "1 · Provenance", score: 1.0, reason: "Record hashes verify; clock agrees with the sun." },
    { name: "2 · Liveness", score: 1.0, reason: "Value changes." },
    { name: "3 · Physics", score: 0.95, reason: "Rise is physically plausible: real overload." },
    { name: "4 · Agreement", score: 0.98, reason: "Load and temperature channels corroborate each other." }
  ]);

  var now = "2026-11-28T21:40:00Z";
  window.TS_DATA = {
    meta: {
      site: { name: "Struma Valley PV park", lat: 41.585, lon: 23.215, label: "simulated park" },
      start: times[0], end: times[N - 1], step_min: STEP, generated_at: now,
      sources: [
        { name: "ERA5 hourly: air temperature, wind, radiation", service: "Copernicus C3S", dataset: "reanalysis-era5", via: "Open-Meteo Archive API", retrieved_at: now, sha256: hex(64) },
        { name: "CAMS Europe: PM2.5, AOD", service: "Copernicus CAMS", dataset: "cams_europe", via: "Open-Meteo Air Quality API", retrieved_at: now, sha256: hex(64) },
        { name: "Satellite radiation (MSG)", service: "EUMETSAT", dataset: "satellite_radiation_seamless", via: "Open-Meteo Satellite Radiation API", retrieved_at: now, sha256: hex(64) },
        { name: "Landsat 8 Surface Temperature", service: "USGS / NASA", dataset: "landsat-c2-l2", via: "Microsoft Planetary Computer STAC", retrieved_at: now, sha256: hex(64) },
        { name: "Sentinel-2 L2A (B12, B8A, B04)", service: "Copernicus", dataset: "sentinel-2-l2a", via: "Microsoft Planetary Computer STAC", retrieved_at: now, sha256: hex(64) },
        { name: "Sentinel-3 SLSTR LST catalogue record", service: "Copernicus CDSE", dataset: "SL_2_LST", via: "CDSE OData catalogue", retrieved_at: now, sha256: hex(64) },
        { name: "EMSR822 wildfire activation", service: "Copernicus EMS", dataset: "Rapid Mapping", via: "EMS activations API", retrieved_at: now, sha256: hex(64) },
        { name: "Orbit elements (TLE)", service: "CelesTrak", dataset: "GP", via: "celestrak.org", retrieved_at: now, sha256: hex(64) }
      ]
    },
    times: times,
    weather: { t_air: tAir, ghi: ghi, wind: wind, pm25: pm25, aod: aod, sat_ghi: satGhi },
    sensors: sensors,
    events: events,
    alarms: alarms,
    reports: reports,
    scene: {
      landsat: {
        id: "LC08_L2SP_184031_20250727_02_T1", datetime: "2025-07-27T09:10:00Z",
        png: "data/img/landsat_st.png", tampered_png: "data/img/landsat_st_tampered.png",
        sha256: hex(64), tampered_sha256: hex(64),
        bounds: [23.17, 41.555, 23.26, 41.615], min_c: 24.1, max_c: 52.8,
        check: { hash_match: false, patch_detected: true, patch_delta_k: 10.0, patch_pixels: 400, reason: "sha256 differs from the ledger entry; a 20×20 px block is 10.0 K above its surroundings with a sharp edge." }
      },
      s2: { fire_png: "data/img/s2_fire_swir.png", pre_png: "data/img/s2_pre_swir.png", dnbr_png: "data/img/s2_dnbr.png", burned_ha: 4500,
            ids: ["S2B_MSIL2A_20250721T092029_R093_T34TFM_20250721T120259", "S2C_MSIL2A_20250726T092051_R093_T34TFM_20250726T125415"] },
      s3: { name: "S3B_SL_2_LST____20250723T202050_20250723T202350_20250725T043640_0179_109_114_0540_ESA_O_NT_004.SEN3", id: "bd6f2e53-db6e-3a70-82ee-1742650e1c93", checksum: "57d4ed33e868f454f1e2b49ce24bd5fc" },
      ems: { code: "EMSR822", name: "Wildfire in Bulgaria and Republic of Serbia", activationTime: "2025-07-26T20:04:00", url: "https://mapping.emergency.copernicus.eu/activations/EMSR822/" }
    },
    results: {
      weeks: 20,
      methods: [
        { id: "B0", name: "Fixed threshold", tamper_recall: 0.12, tamper_precision: 0.3, fault_recall: 0.71, false_alarms_per_week: 3.4, hidden_faults_caught: 0.0 },
        { id: "B1", name: "Rolling z-score", tamper_recall: 0.31, tamper_precision: 0.42, fault_recall: 0.78, false_alarms_per_week: 2.6, hidden_faults_caught: 0.05 },
        { id: "FUSION", name: "Fusion without verification", tamper_recall: 0.38, tamper_precision: 0.55, fault_recall: 0.9, false_alarms_per_week: 1.9, hidden_faults_caught: 0.1 },
        { id: "TS", name: "TrustSense", tamper_recall: 0.94, tamper_precision: 0.91, fault_recall: 0.93, false_alarms_per_week: 0.4, hidden_faults_caught: 0.9 }
      ],
      sweep: [
        { case: "T1", unit: "min", smallest_detected: 40, points: [{ mag: 10, rate: 0 }, { mag: 20, rate: 0.2 }, { mag: 40, rate: 0.9 }, { mag: 90, rate: 1 }, { mag: 180, rate: 1 }] },
        { case: "T3", unit: "unit", smallest_detected: 1, points: [{ mag: 1, rate: 1 }] },
        { case: "T4", unit: "layer", smallest_detected: 1, points: [{ mag: 1, rate: 1 }] },
        { case: "T5", unit: "K", smallest_detected: 2, points: [{ mag: 0.5, rate: 0.1 }, { mag: 1, rate: 0.5 }, { mag: 2, rate: 0.95 }, { mag: 5, rate: 1 }, { mag: 10, rate: 1 }] },
        { case: "T6", unit: "K noise", smallest_detected: 0.3, points: [{ mag: 0.02, rate: 1 }, { mag: 0.1, rate: 1 }, { mag: 0.3, rate: 0.9 }, { mag: 0.6, rate: 0.3 }] },
        { case: "T7", unit: "min", smallest_detected: 30, points: [{ mag: 10, rate: 0 }, { mag: 20, rate: 0 }, { mag: 30, rate: 0.95 }, { mag: 60, rate: 1 }, { mag: 360, rate: 1 }] }
      ]
    },
    ledger: { entries: 15164, head: hex(64), public_key: hex(64), verified: true },
    orbits: [
      { name: "SENTINEL-2A", group: "sentinel", tle1: "1 40697U 15028A   26332.48029422  .00000259  00000+0  11525-3 0  9991", tle2: "2 40697  98.5656  44.9200 0001209  91.0326 269.0996 14.30820706597226" },
      { name: "SENTINEL-2B", group: "sentinel", tle1: "1 42063U 17013A   26332.47327619  .00000324  00000+0  14044-3 0  9996", tle2: "2 42063  98.5703  44.9060 0001154  91.1593 268.9722 14.30817183508130" },
      { name: "SENTINEL-2C", group: "sentinel", tle1: "1 60989U 24157A   26332.50000000  .00000300  00000+0  13000-3 0  9990", tle2: "2 60989  98.5680  44.9100 0001100  90.0000  90.0000 14.30819000116000" },
      { name: "SENTINEL-3A", group: "sentinel", tle1: "1 41335U 16011A   26332.50000000  .00000050  00000+0  40000-4 0  9990", tle2: "2 41335  98.6200  40.1000 0001200  95.0000 200.0000 14.26736000560000" },
      { name: "SENTINEL-3B", group: "sentinel", tle1: "1 43437U 18039A   26332.50000000  .00000050  00000+0  40000-4 0  9990", tle2: "2 43437  98.6200  40.1000 0001200  95.0000  60.0000 14.26736000447000" },
      { name: "LANDSAT 8", group: "landsat", tle1: "1 39084U 13008A   26332.50000000  .00000300  00000+0  76000-4 0  9990", tle2: "2 39084  98.2200  42.0000 0001300  90.0000  20.0000 14.57110000732000" },
      { name: "LANDSAT 9", group: "landsat", tle1: "1 49260U 21088A   26332.50000000  .00000300  00000+0  76000-4 0  9990", tle2: "2 49260  98.2200  42.0000 0001300  90.0000 200.0000 14.57110000274000" },
      { name: "GSAT0210 (GALILEO 13)", group: "galileo", tle1: "1 41549U 16030A   26332.50000000 -.00000040  00000+0  00000+0 0  9990", tle2: "2 41549  55.8000  20.0000 0003000 300.0000  10.0000  1.70475000 65000" },
      { name: "GSAT0211 (GALILEO 14)", group: "galileo", tle1: "1 41550U 16030B   26332.50000000 -.00000040  00000+0  00000+0 0  9990", tle2: "2 41550  55.8000  20.0000 0003000 300.0000 130.0000  1.70475000 65000" },
      { name: "GSAT0215 (GALILEO 19)", group: "galileo", tle1: "1 43055U 17079A   26332.50000000 -.00000040  00000+0  00000+0 0  9990", tle2: "2 43055  55.2000 140.0000 0003000 300.0000  50.0000  1.70475000 55000" },
      { name: "GSAT0216 (GALILEO 20)", group: "galileo", tle1: "1 43056U 17079B   26332.50000000 -.00000040  00000+0  00000+0 0  9990", tle2: "2 43056  55.2000 140.0000 0003000 300.0000 230.0000  1.70475000 55000" },
      { name: "GSAT0219 (GALILEO 23)", group: "galileo", tle1: "1 43564U 18060A   26332.50000000 -.00000040  00000+0  00000+0 0  9990", tle2: "2 43564  56.9000 260.0000 0003000 300.0000  90.0000  1.70475000 51000" },
      { name: "GSAT0220 (GALILEO 24)", group: "galileo", tle1: "1 43565U 18060B   26332.50000000 -.00000040  00000+0  00000+0 0  9990", tle2: "2 43565  56.9000 260.0000 0003000 300.0000 270.0000  1.70475000 51000" }
    ]
  };
})();
