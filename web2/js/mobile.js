/* TrustSense on the phone (mobile.html).
   The map is js/bgmap.js, landed on the focus region from the start. This file adds the phone parts around it:
   the region switch, the list of logged problems in a bottom sheet, the layers sheet, and "Report a signal":
   pick the spot (map centre or GPS), say what you see, send. A new report shows as "awaiting validation" until
   it is checked against Sentinel-2 and the weather (the button in its card). Reports stay in this browser. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var body = document.body, root = $('map');
  var map = window.TSMap && window.TSMap.create(root);
  if (!map || !map.ok) { root.textContent = 'The map could not start.'; return; }
  map.setProgress(1);
  map.resize();

  var KEY = 'trustsense.mobile.reports.v1';
  var ICON = {
    flame: ['M12 3c.6 3.2 4.8 4.9 4.8 9.6A4.8 4.8 0 0 1 7.2 12.6c0-2 1-3.4 2-4.3.2 1.7 1 2.6 2 2.7C11 8.6 10.9 5.6 12 3z'],
    drop: ['M12 3.2s6 6.4 6 10.9a6 6 0 0 1-12 0c0-4.5 6-10.9 6-10.9z'],
    dam: ['M3 20h18', 'M6 20V8.5l12-3V20', 'M9 12h6M9 15.5h6'],
    bolt: ['M13 2.5L5 13.5h6l-1 8 8-11h-6z'],
    leaf: ['M5 19c0-8 5-13 14-14 0 9-5 14-13 14z', 'M5 19l8-8'],
    waves: ['M3 9.5c2.2 0 2.2-1.6 4.5-1.6S9.8 9.5 12 9.5s2.3-1.6 4.5-1.6S18.8 9.5 21 9.5', 'M3 14c2.2 0 2.2-1.6 4.5-1.6S9.8 14 12 14s2.3-1.6 4.5-1.6S18.8 14 21 14'],
    camera: ['M4 8h3l1.5-2h7L17 8h3v11H4z', 'M12 16.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
    report: ['M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z', 'M12 7v5M12 14.5v.5']
  };
  function svg(name) {
    var s = '<svg viewBox="0 0 24 24" aria-hidden="true">';
    (ICON[name] || ICON.report).forEach(function (d) { s += '<path d="' + d + '"/>'; });
    return s + '</svg>';
  }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fmtLL(lat, lon) { return lat.toFixed(4) + '° N, ' + lon.toFixed(4) + '° E'; }
  var toastT = 0;
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('is-on'); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('is-on'); }, 2600); }

  var segBtns = [].slice.call(document.querySelectorAll('.m-seg button'));
  // ------------------------------------------------------------------ saved reports
  var saved = [];
  try { saved = JSON.parse(localStorage.getItem(KEY) || '[]') || []; } catch (e) { saved = []; }
  saved.forEach(function (r) { if (isFinite(r.lat) && isFinite(r.lon)) map.addReport(Object.assign({}, r, { quiet: true })); });
  function save() { try { localStorage.setItem(KEY, JSON.stringify(map.reports())); } catch (e) { /* private mode: keep it in memory */ } }

  // ------------------------------------------------------------------ region switch
    function setSeg(id) { segBtns.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.region === id)); }); }
  segBtns.forEach(function (b) { b.addEventListener('click', function () { closeSheet(); map.region(b.dataset.region); setSeg(b.dataset.region); }); });

  // ------------------------------------------------------------------ the list of logged problems
  var REGION = { gabrovo: 'Gabrovo · Dryanovo', struma: 'Struma valley' };
  var STATUS = { pending: ['Awaiting validation', '#fbbf24'], confirmed: ['Confirmed', '#34d399'], rejected: ['Rejected', '#7d8ba3'] };
  function logged() {
    // the problems: flags at INSPECT or ACT, and every report from people (sensors that read OK are not problems)
    return map.events().filter(function (e) { return e.origin === 'user' || e.level === 'ACT' || e.level === 'INSPECT'; })
      .sort(function (a, b) { return (b.mine - a.mine) || (a.rank - b.rank) || String(b.time || '').localeCompare(String(a.time || '')); });
  }
  function render() {
    if (!segBtns.some(function (b) { return b.dataset.region === 'bulgaria' && b.getAttribute('aria-pressed') === 'true'; }) || map.state().selected) setSeg(map.state().region);
    var L = logged(), n = { ACT: 0, INSPECT: 0, pending: 0 };
    L.forEach(function (e) { if (e.origin === 'user') { if (e.status === 'pending') n.pending++; } else n[e.level]++; });
    $('sumN').textContent = L.length;
    $('sumSub').textContent = L.filter(function (e) { return e.origin === 'user'; }).length + ' from people · ' + L.filter(function (e) { return e.origin !== 'user'; }).length + ' from satellites & sensors';
    $('sumDots').innerHTML = [['ACT', '#fb4f6e'], ['INSPECT', '#fb923c'], ['pending', '#fbbf24']].filter(function (k) { return n[k[0]]; })
      .map(function (k) { return '<span style="background:' + k[1] + '" title="' + (k[0] === 'pending' ? 'awaiting validation' : k[0]) + '">' + n[k[0]] + '</span>'; }).join('');
    var html = '', groups = [['mine', 'Your reports'], ['gabrovo', REGION.gabrovo], ['struma', REGION.struma]];
    groups.forEach(function (g) {
      var list = L.filter(function (e) { return g[0] === 'mine' ? e.mine : !e.mine && e.region === g[0]; });
      if (!list.length) return;
      html += '<h3>' + esc(g[1]) + '</h3>';
      list.forEach(function (e) {
        var st = e.origin === 'user' ? STATUS[e.status] : [e.level, e.colour];
        var sub = e.origin === 'user' ? 'Report' + (e.time ? ' · ' + String(e.time).slice(0, 16).replace('T', ' ') : '') : 'Satellites, weather & sensors agree';
        if (e.mine && e.region) sub += ' · near ' + REGION[e.region];
        html += '<button type="button" class="m-item" data-id="' + esc(e.id) + '"><span class="m-ico" style="background:' + e.colour + '">' + svg(e.kind) + '</span>' +
          '<span><b>' + esc(e.title) + '</b><small>' + esc(sub) + '</small></span><span class="m-tag" style="color:' + st[1] + '">' + esc(st[0]) + '</span></button>';
      });
    });
    $('list').innerHTML = html || '<p class="m-empty">Nothing logged in this scenario yet.</p>';
  }
  $('list').addEventListener('click', function (ev) {
    var b = ev.target.closest('.m-item'); if (!b) return;
    closeSheet(); map.select(b.dataset.id);
  });
  function openSheet() { $('sheet').classList.add('is-open'); $('grip').setAttribute('aria-expanded', 'true'); }
  function closeSheet() { $('sheet').classList.remove('is-open'); $('grip').setAttribute('aria-expanded', 'false'); }
  $('grip').addEventListener('click', function () { if ($('sheet').classList.contains('is-open')) closeSheet(); else { closeLayers(); openSheet(); } });
  // a swipe on the grip opens or closes the sheet
  var sy = null;
  $('grip').addEventListener('touchstart', function (e) { sy = e.touches[0].clientY; }, { passive: true });
  $('grip').addEventListener('touchend', function (e) {
    if (sy === null) return; var dy = e.changedTouches[0].clientY - sy; sy = null;
    if (dy < -30) openSheet(); else if (dy > 30) closeSheet();
  });

  var pending = false;
  map.onChange(function () { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; render(); save(); }); });
  render();

  // ------------------------------------------------------------------ layers sheet
  function closeLayers() { body.classList.remove('show-layers'); $('layersBtn').setAttribute('aria-expanded', 'false'); }
  $('layersBtn').addEventListener('click', function () {
    var on = !body.classList.contains('show-layers');
    closeSheet(); body.classList.toggle('show-layers', on); $('layersBtn').setAttribute('aria-expanded', String(on));
  });
  document.addEventListener('click', function (ev) {
    if (body.classList.contains('show-layers') && !ev.target.closest('.bm-panel') && !ev.target.closest('#layersBtn')) closeLayers();
  });

  // ------------------------------------------------------------------ report a signal: pick the spot, then the form
  var spot = null, located = 'map', accuracy = null;
  function showWhere() { var c = map.center(); $('pickWhere').textContent = fmtLL(c.lat, c.lon); }
  var whereT = 0;
  function trackWhere() { showWhere(); whereT = requestAnimationFrame(trackWhere); }
  function startPick() {
    closeSheet(); closeLayers();
    var sel = document.querySelector('.bm-card:not([hidden]) .bm-x'); if (sel) sel.click();
    located = 'map'; accuracy = null;
    body.classList.add('is-picking'); $('pick').hidden = false; trackWhere();
  }
  function endPick() { body.classList.remove('is-picking'); $('pick').hidden = true; cancelAnimationFrame(whereT); }
  $('reportBtn').addEventListener('click', startPick);
  $('pickCancel').addEventListener('click', endPick);
  $('pickOk').addEventListener('click', function () { var c = map.center(); spot = { lat: c.lat, lon: c.lon }; endPick(); openForm(); });
  $('pickGps').addEventListener('click', function () {
    if (!navigator.geolocation) { toast('This browser cannot share a location. Move the map instead.'); return; }
    var b = $('pickGps'); b.disabled = true; toast('Finding your location…');
    navigator.geolocation.getCurrentPosition(function (p) {
      b.disabled = false; located = 'gps'; accuracy = p.coords.accuracy;
      map.flyTo(p.coords.latitude, p.coords.longitude, 14);
      toast('Your location ±' + Math.round(p.coords.accuracy) + ' m. Adjust it if needed, then tap Here.');
    }, function (err) {
      b.disabled = false;
      toast(err.code === 1 ? 'Location is off for this page. Move the map to the spot instead.' : 'No location fix. Move the map to the spot instead.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });
  function openForm() {
    $('formWhere').textContent = fmtLL(spot.lat, spot.lon) + (located === 'gps' ? ' · from GPS ±' + Math.round(accuracy || 0) + ' m' : ' · picked on the map');
    $('formWrap').hidden = false;
    var first = $('form').querySelector('input[name="kind"]'); if (first) first.focus({ preventScroll: true });
  }
  function closeForm() { $('formWrap').hidden = true; }
  $('formClose').addEventListener('click', closeForm);
  $('formWrap').addEventListener('click', function (ev) { if (ev.target === $('formWrap')) closeForm(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { if (!$('formWrap').hidden) closeForm(); else if (body.classList.contains('is-picking')) endPick(); else { closeLayers(); closeSheet(); } } });
  $('form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var f = new FormData($('form'));
    var id = map.addReport({ lat: spot.lat, lon: spot.lon, kind: f.get('kind'), text: String(f.get('text') || '').trim(), role: f.get('role'),
      located: located, accuracy: accuracy });
    closeForm(); $('form').reset();
    save(); render();
    toast('Report ' + id + ' logged · awaiting validation');
  });

  window.addEventListener('resize', function () { map.resize(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) map.pause(); else map.resume(); });
})();
