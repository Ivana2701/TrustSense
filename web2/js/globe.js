// The globe for the landing intro: Earth, the real orbits around it, and a descent to the site.
//
// Built so that nothing on screen can change unless it is meant to:
//   1. The camera is a pure function of scroll progress. No idle drift, no sway. When the page is still, the globe is still.
//   2. No post-processing. The scene is drawn straight to the canvas with its own multisampling; there is no bloom to pump.
//   3. The Earth texture is sampled slightly below its sharpest level (LOD bias, modest anisotropy), so fine detail
//      cannot sparkle while the camera moves.
//   4. Orbit rings are fixed. Each ring is the satellite's real path, drawn once; only the satellite moves along it.
//      Rings are screen-space wide lines, which antialias properly.
//   5. Everything that fades does so through a smooth function of progress. Nothing pulses, blinks or snaps.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const easeIn = (t) => t * t * (2 - t);   // starts from rest and is still moving at the end, so the descent carries into the cut

const SEG = 160;            // points per orbit ring
const TIME_LAPSE = 40;      // satellites move at 40x real time
const START_DIST = 3.35, END_DIST = 1.3;   // camera distance in Earth radii

export function createGlobe({ THREE, SAT, Line2, LineGeometry, LineMaterial, renderer, site, orbits, groups, groupOf, labelHost, legendEl, zoomFrom = 0.09, zoomTo = 0.5 }) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 300);
  const sunDir = new THREE.Vector3(0.82, 0.46, 0.34).normalize();   // afternoon light over Europe

  /* ---------- Earth ---------- */
  const earthMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: null }, mapMix: { value: 0 }, sunDir: { value: sunDir } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D map; uniform float mapMix; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){
        vec3 ocean = vec3(.012, .035, .09);
        vec3 col = mix(ocean, texture2D(map, vUv, .45).rgb, mapMix);       // +0.45 LOD bias: band-limited, no shimmer in motion
        vec3 n = normalize(vN), v = normalize(cameraPosition - vW);
        float day = smoothstep(-.25, .45, dot(n, sunDir));
        col *= mix(.18, 1.05, day);
        float rim = pow(1. - max(dot(n, v), 0.), 3.2);
        col += vec3(.16, .38, .8) * rim * (.3 + .7 * day);
        gl_FragColor = vec4(col, 1.);
        #include <colorspace_fragment>
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 160, 120), earthMat));
  let mapAt = 0;   // when the texture arrived; it fades in over 0.6 s of wall-clock time
  new THREE.ImageLoader().load("data/img/earth.jpg", (img) => {
    const maxTex = renderer.capabilities.maxTextureSize || 4096;
    let src = img;
    if (img.width > maxTex || img.height > maxTex) {          // downscale on a canvas rather than let the GPU reject it
      const k = Math.min(maxTex / img.width, maxTex / img.height), c = document.createElement("canvas");
      c.width = Math.floor(img.width * k); c.height = Math.floor(img.height * k);
      const cx = c.getContext("2d"); cx.imageSmoothingQuality = "high"; cx.drawImage(img, 0, 0, c.width, c.height); src = c;
    }
    const tex = new THREE.Texture(src);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
    earthMat.uniforms.map.value = tex; mapAt = performance.now();
  }, undefined, () => {});

  // Atmosphere: a thin additive shell seen from behind, brightest at the limb.
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.085, 128, 96), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { sunDir: { value: sunDir } },
    vertexShader: `varying vec3 vN; varying vec3 vW; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 sunDir; varying vec3 vN; varying vec3 vW;
      void main(){ vec3 n = normalize(vN), v = normalize(cameraPosition - vW); float i = pow(clamp(.82 + dot(n, v), 0., 1.), 3.6);
        float day = smoothstep(-.5, .6, dot(-n, sunDir)); gl_FragColor = vec4(vec3(.22, .5, .95) * i * (.45 + 1.1 * day), i);
        #include <colorspace_fragment>
      }`,
  })));

  // One soft round sprite, shared by stars and satellites. Soft edges mean a point never pops between pixels.
  const dotTex = (() => { const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(255,255,255,.85)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();

  /* ---------- stars: fixed, soft, few ---------- */
  {
    const n = 2200, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let seed = 20250720; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };   // same sky on every load
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1, a = rnd() * 6.2832, r = Math.sqrt(1 - u * u), R = 120;
      pos.set([R * r * Math.cos(a), R * u, R * r * Math.sin(a)], i * 3);
      const b = 0.25 + Math.pow(rnd(), 3) * 0.6, w = rnd();
      col.set([b * (0.85 + 0.15 * w), b * 0.92, b * (1 - 0.15 * w)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false })));
  }

  /* ---------- site marker: a steady dot and ring ---------- */
  const ll = (lat, lon, r = 1) => { const a = lat * Math.PI / 180, o = lon * Math.PI / 180; return new THREE.Vector3(r * Math.cos(a) * Math.cos(o), r * Math.sin(a), -r * Math.cos(a) * Math.sin(o)); };
  const siteV = ll(site.lat, site.lon);
  const marker = new THREE.Group();
  marker.position.copy(siteV).multiplyScalar(1.002); marker.lookAt(siteV.clone().multiplyScalar(2));
  const mkMat = new THREE.MeshBasicMaterial({ color: 0xf4f4f4, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, depthTest: false, toneMapped: false });
  marker.add(new THREE.Mesh(new THREE.CircleGeometry(0.0055, 32), mkMat), new THREE.Mesh(new THREE.RingGeometry(0.0135, 0.016, 64), mkMat));
  marker.visible = false; scene.add(marker);

  /* ---------- orbits ---------- */
  // Display radius: altitudes are compressed so that Galileo (23 000 km) fits beside low Earth orbit (700 km).
  const dispR = (rKm) => 1 + 0.55 * Math.pow(Math.max(0, rKm - 6371) / 6371, 0.6);
  const t0 = Date.now();
  // Earth's rotation angle at load. Rings and satellites are placed in the Earth frame of this instant and the frame is then held,
  // so the rings do not sweep. Satellites still move along their real paths.
  const gm0 = SAT ? SAT.gstime(new Date(t0)) : 0, cg = Math.cos(gm0), sg = Math.sin(gm0);
  const place = (p, out) => {   // ECI km -> display units in three's axes (x, z, -y), rotated into the Earth frame
    const r = Math.hypot(p.x, p.y, p.z), s = dispR(r) / r, x = p.x * s, y = p.y * s, z = p.z * s;
    return out.set(x * cg + y * sg, z, x * sg - y * cg);
  };
  const sats = [], tmp = new THREE.Vector3();
  if (SAT) for (const o of orbits || []) {
    try {
      const rec = SAT.twoline2satrec(o.tle1, o.tle2), periodMin = (2 * Math.PI) / rec.no;
      if (!isFinite(periodMin) || periodMin <= 0) continue;
      const grp = groupOf(o), color = new THREE.Color(groups[grp][1]), pts = new Float32Array((SEG + 1) * 3);
      let ok = true;
      for (let k = 0; k < SEG; k++) {
        const pv = SAT.propagate(rec, new Date(t0 + (k / SEG) * periodMin * 60000)), p = pv && pv.position;
        if (!p || !isFinite(p.x)) { ok = false; break; }
        place(p, tmp); pts[k * 3] = tmp.x; pts[k * 3 + 1] = tmp.y; pts[k * 3 + 2] = tmp.z;
      }
      if (!ok) continue;
      pts[SEG * 3] = pts[0]; pts[SEG * 3 + 1] = pts[1]; pts[SEG * 3 + 2] = pts[2];   // close the ring
      const baseOpacity = grp === "galileo" ? 0.16 : 0.55;
      const line = new Line2(new LineGeometry().setPositions(pts), new LineMaterial({ color, linewidth: 1.5, transparent: true, opacity: baseOpacity, depthWrite: false, toneMapped: false }));
      line.frustumCulled = false; scene.add(line);
      sats.push({ o, rec, grp, color, line, baseOpacity, pos: new THREE.Vector3(), label: null });
    } catch { /* skip a malformed element set */ }
  }
  const satGeo = new THREE.BufferGeometry(), satPos = new Float32Array(Math.max(1, sats.length) * 3), satCol = new Float32Array(Math.max(1, sats.length) * 3);
  sats.forEach((s, i) => satCol.set([s.color.r, s.color.g, s.color.b], i * 3));
  satGeo.setAttribute("position", new THREE.BufferAttribute(satPos, 3)); satGeo.setAttribute("color", new THREE.BufferAttribute(satCol, 3));
  const satPts = new THREE.Points(satGeo, new THREE.PointsMaterial({ size: 10, sizeAttenuation: false, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
  satPts.frustumCulled = false; scene.add(satPts);

  // Labels: every low-orbit satellite, plus one for the Galileo constellation.
  let galLabel = false;
  sats.forEach((s) => {
    if (s.grp === "galileo") { if (galLabel) return; galLabel = true; }
    const el = document.createElement("div"); el.className = "sat-label"; el.style.setProperty("--c", groups[s.grp][1]);
    el.textContent = s.grp === "galileo" ? "GALILEO" : s.o.name.replace(/\s*\(.*\)/, ""); labelHost.append(el); s.label = el;
  });
  if (legendEl) legendEl.innerHTML = [...new Set(sats.map((s) => s.grp))].map((g) => `<li><i style="--c:${groups[g][1]}"></i>${groups[g][0]} · ${sats.filter((s) => s.grp === g).length}</li>`).join("");

  /* ---------- camera path ---------- */
  const UP = new THREE.Vector3(0, 1, 0);
  const d0 = siteV.clone().applyAxisAngle(UP, -0.3); d0.y *= 0.82; d0.normalize();   // start: Europe already facing the camera
  const d1 = siteV.clone().add(new THREE.Vector3(0, -0.2, 0)).normalize();           // arrive slightly from the south
  const q1 = new THREE.Quaternion().setFromUnitVectors(d0, d1), qm = new THREE.Quaternion(), dir = new THREE.Vector3(), right = new THREE.Vector3(), look = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();

  const put = (el, prop, val) => { const c = el.__s || (el.__s = {}); if (c[prop] !== val) { c[prop] = val; el.style[prop] = val; } };
  let simMs = t0, mapDone = false;

  function resize(w, h) { camera.aspect = w / h; camera.updateProjectionMatrix(); }

  // P: scroll progress through the intro (0..1). dt: seconds since the last frame. w, h: viewport in CSS pixels.
  function update(P, dt, w, h) {
    if (mapAt && !mapDone) { const m = clamp((performance.now() - mapAt) / 600); earthMat.uniforms.mapMix.value = smooth(m); mapDone = m >= 1; }   // the texture fades in, it never pops

    const e = easeIn(clamp((P - zoomFrom) / (zoomTo - zoomFrom)));
    qm.identity().slerp(q1, e);
    dir.copy(d0).applyQuaternion(qm).normalize();
    const dist = START_DIST * Math.pow(END_DIST / START_DIST, e);   // exponential: the ground grows at a steady rate
    camera.position.copy(dir).multiplyScalar(dist);
    right.crossVectors(UP, dir).normalize();
    const wide = w / h > 1.1;
    const side = (1 - smooth(clamp((P - 0.24) / 0.2))) * (wide ? 1.12 : 0);   // the globe sits right of the copy, then centres on the site
    look.copy(right).multiplyScalar(-side * dist / START_DIST).addScaledVector(siteV, e).addScaledVector(UP, wide ? 0 : (1 - e) * 0.55);
    camera.up.copy(UP); camera.lookAt(look);
    camera.updateMatrixWorld();

    // orbits fade out as the descent begins
    const fade = 1 - smooth(clamp((P - 0.3) / 0.12));
    simMs += dt * 1000 * TIME_LAPSE;
    const date = new Date(simMs), camLen2 = camera.position.lengthSq();
    sats.forEach((s, i) => {
      s.line.material.opacity = s.baseOpacity * fade; s.line.visible = fade > 0.004;
      const pv = SAT.propagate(s.rec, date), q = pv && pv.position;
      if (q && isFinite(q.x)) place(q, s.pos);
      satPos[i * 3] = s.pos.x; satPos[i * 3 + 1] = s.pos.y; satPos[i * 3 + 2] = s.pos.z;
      if (!s.label) return;
      // Label follows its satellite and fades smoothly as the satellite passes behind the globe or off screen.
      v1.copy(s.pos).sub(camera.position); const L = v1.length(); v1.divideScalar(L);
      const tca = -camera.position.dot(v1), miss = Math.sqrt(Math.max(0, camLen2 - tca * tca));   // closest approach of the sight line to Earth's centre
      const behind = tca > 0 && tca < L ? smooth(clamp((miss - 1.0) / 0.07)) : 1;
      v2.copy(s.pos).project(camera);
      const edge = v2.z < 1 ? smooth(clamp((1.02 - Math.max(Math.abs(v2.x), Math.abs(v2.y))) / 0.06)) : 0;
      const o = fade * behind * edge * (s.grp === "galileo" ? 0.75 : 1);
      put(s.label, "opacity", o.toFixed(2));
      if (o > 0.01) put(s.label, "transform", `translate(${((v2.x * 0.5 + 0.5) * w + 8).toFixed(1)}px, ${((-v2.y * 0.5 + 0.5) * h - 8).toFixed(1)}px)`);
    });
    satGeo.attributes.position.needsUpdate = true;
    satPts.material.opacity = fade; satPts.visible = fade > 0.004;

    const mk = smooth(clamp((P - 0.2) / 0.08));
    marker.visible = mk > 0.004; marker.scale.setScalar(lerp(2.2, 0.5, e)); mkMat.opacity = 0.8 * mk;
  }

  function hideLabels() { for (const s of sats) if (s.label) put(s.label, "opacity", "0.00"); }

  return { scene, camera, resize, update, hideLabels };
}
