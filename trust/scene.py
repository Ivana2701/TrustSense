"""Trust checks for the thermal satellite scene (real Landsat 8/9 surface temperature).

Builds the two tampered scenes of the demo and checks any scene three ways:

  1 Provenance   sha256 of the file against the hash recorded at ingestion, plus the STAC product trail
  3 Physics      content only, no hash: (a) closed rectangular steps in the change against the other trusted
                 acquisition (the difference cancels the static, genuinely blocky emissivity layer of the ST product),
                 (b) consistency with ERA5 air temperature and cloud cover on the claimed date
  4 Agreement    the fire that Sentinel-2 maps must show up as heat in a scene claimed for 27.07

    python trust/scene.py        # regenerate tampered scenes, images, sweep and out/scene_report.json (offline)
"""
import json
import pathlib
import sys

import numpy as np
import pandas as pd
import rasterio
from PIL import Image
from rasterio.warp import transform, transform_bounds
from scipy import ndimage as ndi

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "sat"))
from common import COP, OUT, SITE, WEB_IMG, sha256_file  # noqa: E402

SCENE_DIR = OUT / "scene"
CLAIMED = "20250727"
PRE = "20250719"
PX_M = 30.0
PATCH_PX = 20  # 600 m
PATCH_K = 10.0
SWEEP_MAGS = [0.5, 1, 2, 3, 5, 10]
SWEEP_POSITIONS = 24
SEED = 822

# detector settings (edge statistics are in kelvin)
SEG_LEN = 9          # px along an edge used for the robust (median) step estimate
STEP_MIN_K = 0.35    # weakest sharp step considered as a rectangle side
MIN_SIDE_PX = 5      # shortest run of rows/columns that counts as a side
MAX_SIDE_PX = 200
BALANCE = 0.35       # opposite sides must agree in magnitude within this fraction
EVIDENCE_MIN = 12.0  # |step in K| x sqrt(area in px); the strongest natural hit in the genuine pair scores 9.2
FIRE_MIN_HA = 5.0    # burned patches at least this large on 28.07 define the wildfire zone
COLOUR_LO_C, COLOUR_HI_C = 20.0, 60.0
STOPS = np.array([[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]], float)


# ---------------------------------------------------------------- io

def scene_path(date=CLAIMED):
    return COP / f"landsat_st_{date}.tif"


def load(path):
    with rasterio.open(path) as ds:
        return ds.read(1).astype("float32"), ds.profile


def save(path, arr, profile):
    path.parent.mkdir(parents=True, exist_ok=True)
    prof = dict(profile, dtype="float32", count=1, compress="deflate")
    with rasterio.open(path, "w", **prof) as dst:
        dst.write(arr.astype("float32"), 1)


def sidecar(date=CLAIMED):
    return json.loads((COP / f"landsat_st_{date}.tif.prov.json").read_text())


def park_px(profile):
    """(col, row) of the simulated park inside the scene window."""
    xs, ys = transform("EPSG:4326", profile["crs"], [SITE["lon"]], [SITE["lat"]])
    col, row = ~profile["transform"] * (xs[0], ys[0])
    return int(col), int(row)


def weather():
    w = pd.read_csv(COP / "weather_hourly.csv", parse_dates=["time"]).set_index("time")
    return w


def air_at(when_iso):
    """ERA5 air temperature (deg C) and cloud cover (%) interpolated to the overpass time."""
    w = weather()
    t = pd.Timestamp(when_iso)
    t = t.tz_convert("UTC") if t.tzinfo else t.tz_localize("UTC")
    lo = t.floor("h")
    f = (t - lo).total_seconds() / 3600
    a, b = w.loc[lo], w.loc[lo + pd.Timedelta(hours=1)]
    return float(a.t_air * (1 - f) + b.t_air * f), float(a.cloud * (1 - f) + b.cloud * f)


def _components(m, min_ha):
    lab, n = ndi.label(m)
    if not n:
        return m
    sizes = ndi.sum(m, lab, range(1, n + 1)) * 0.04  # ha per 20 m pixel
    return np.isin(lab, 1 + np.nonzero(sizes >= min_ha)[0])


def fire_zone():
    """Area within 1 km of a burned patch >= FIRE_MIN_HA on 28.07 (20 m grid): the wildfire, not field changes."""
    big = _components(np.load(COP / "s2_burned_post2.npy"), FIRE_MIN_HA)
    return ndi.binary_dilation(big, iterations=50)


def burned_mask(tag="post2", min_ha=1.0, shape=800, fire_only=True):
    """Sentinel-2 dNBR burned mask (20 m), speckle under min_ha removed, limited to the wildfire zone,
    optionally resampled to the Landsat grid."""
    m = _components(np.load(COP / f"s2_burned_{tag}.npy"), min_ha)
    if fire_only:
        m = m & fire_zone()
    if shape and shape != m.shape[0]:
        ii = ((np.arange(shape) + 0.5) * m.shape[0] / shape).astype(int)
        m = m[np.ix_(ii, ii)]
    return m


# ---------------------------------------------------------------- tamper generators

def tamper_patch(arr, x, y, delta_k=PATCH_K, size=PATCH_PX, feather=False):
    """T5: add delta_k to a square patch. feather=True spreads each edge over two pixels."""
    out = arr.copy()
    out[y:y + size, x:x + size] += delta_k
    if feather:
        ring = np.zeros(arr.shape, bool)
        ring[y - 1:y + size + 1, x - 1:x + size + 1] = True
        ring[y:y + size, x:x + size] = False
        out[ring] += delta_k / 2
    return out


def make_tampered():
    post, prof = load(scene_path(CLAIMED))
    pre, _ = load(scene_path(PRE))
    cx, cy = park_px(prof)
    x, y = cx - PATCH_PX // 2, cy - PATCH_PX // 2
    t5 = SCENE_DIR / f"landsat_st_{CLAIMED}_T5.tif"
    t4 = SCENE_DIR / f"landsat_st_{CLAIMED}_T4.tif"
    save(t5, tamper_patch(post, x, y), prof)
    save(t4, pre, prof)  # the 19.07 layer under the 27.07 name and georeference
    return {"t5": t5, "t4": t4, "patch": {"x": x, "y": y, "w": PATCH_PX, "h": PATCH_PX, "delta_k": PATCH_K}}


# ---------------------------------------------------------------- content detector (T5)

def sharp_steps(x):
    """Step height between neighbouring pixels minus what the neighbouring gradients explain, taken as the
    median along SEG_LEN pixels of a straight axis-aligned edge. Isolated hot pixels (fire) do not respond."""
    gx = np.diff(x, axis=1)
    hx = np.zeros_like(x)
    hx[:, 1:-2] = gx[:, 1:-1] - 0.5 * (gx[:, :-2] + gx[:, 2:])  # step between column j and j+1
    gy = np.diff(x, axis=0)
    hy = np.zeros_like(x)
    hy[1:-2, :] = gy[1:-1, :] - 0.5 * (gy[:-2, :] + gy[2:, :])
    return ndi.median_filter(hx, size=(SEG_LEN, 1)), ndi.median_filter(hy, size=(1, SEG_LEN)), hx, hy


def _segments(mask, values):
    """Vertical runs (>= MIN_SIDE_PX rows) in a boolean mask: (col, row0, row1, mean value)."""
    segs = []
    lab, n = ndi.label(mask, structure=[[0, 1, 0], [0, 1, 0], [0, 1, 0]])
    if not n:
        return segs
    for i, sl in enumerate(ndi.find_objects(lab), 1):
        r0, r1 = sl[0].start, sl[0].stop
        if r1 - r0 >= MIN_SIDE_PX:
            c = sl[1].start
            segs.append((c, r0, r1, float(values[r0:r1, c].mean())))
    return segs


def _rects_x(sx, hy, step_min):
    """Pairs of opposite vertical sides closed by matching horizontal sides. Returns boxes in array coords."""
    found = []
    for sign in (1, -1):  # +1: warm patch (rise then fall), -1: cold patch
        first = _segments(sign * sx > step_min, sx)
        second = _segments(-sign * sx > step_min, sx)
        if not first or not second:
            continue
        by_col = {}
        for s in second:
            by_col.setdefault(s[0], []).append(s)
        for c0, a0, a1, m0 in first:
            for c1 in range(c0 + MIN_SIDE_PX, min(c0 + MAX_SIDE_PX, sx.shape[1] - 1)):
                for _, b0, b1, m1 in by_col.get(c1, ()):
                    lo, hi = max(a0, b0), min(a1, b1)
                    if hi - lo < MIN_SIDE_PX or abs(m0 + m1) > BALANCE * abs(m0):
                        continue
                    delta = (abs(m0) + abs(m1)) / 2 * sign
                    # closing sides: row profile of the vertical step, median across the patch width
                    half = SEG_LEN // 2
                    r_lo, r_hi = max(lo - half - 3, 1), min(hi + half + 3, sx.shape[0] - 2)
                    prof = np.median(hy[r_lo:r_hi, c0 + 2:c1 - 1], axis=1) * sign
                    top, bot = int(prof.argmax()), int(prof.argmin())
                    if top >= bot:
                        continue
                    if abs(prof[top] - abs(delta)) > BALANCE * abs(delta) or abs(-prof[bot] - abs(delta)) > BALANCE * abs(delta):
                        continue
                    found.append({"x": c0 + 1, "y": r_lo + top + 1, "w": c1 - c0, "h": bot - top, "delta_k": round(float(delta), 2),
                                  "closure": round(float(min(prof[top], -prof[bot]) / abs(delta)), 2)})
    return found


def find_rectangles(x, step_min=STEP_MIN_K, evidence_min=EVIDENCE_MIN):
    """Axis-aligned rectangles whose four sides are sharp steps of equal height: the signature of a pasted
    constant offset. Run on the change against a trusted acquisition; natural change is neither closed nor
    equal on all four sides, and the few small natural hits stay under evidence_min."""
    sx, sy, hx, hy = sharp_steps(x)
    rects = _rects_x(sx, hy, step_min)
    for r in rects:
        r["evidence"] = round(abs(r["delta_k"]) * float(np.sqrt(r["w"] * r["h"])), 1)
    rects = [r for r in rects if r["evidence"] >= evidence_min]
    # deduplicate overlapping hits, strongest first
    rects.sort(key=lambda r: -abs(r["delta_k"]) * r["w"] * r["h"])
    keep = []
    for r in rects:
        if all(abs(r["x"] - k["x"]) > 3 or abs(r["y"] - k["y"]) > 3 for k in keep):
            keep.append(r)
    return keep


# ---------------------------------------------------------------- checks

def _check(name, score, reason, **extra):
    score = float(np.clip(score, 0, 1))
    return dict({"name": name, "score": round(score, 2), "passed": bool(score >= 0.5), "reason": reason}, **extra)


def check_provenance(path, claimed=CLAIMED):
    prov = sidecar(claimed)
    got = sha256_file(path)
    trail = f"{prov['product_id']} ({prov['platform']}, {prov['datetime'][:16]}Z) via {prov['via']}"
    if got == prov["sha256"]:
        return _check("1 · Provenance", 1.0, f"sha256 {got[:12]}… matches the hash recorded at ingestion ({prov['retrieved_at']}). Trail: {trail}.",
                      sha256=got, expected_sha256=prov["sha256"])
    return _check("1 · Provenance", 0.0, f"sha256 {got[:12]}… does not match the ingestion hash {prov['sha256'][:12]}… for {trail}. "
                  "The file was changed after download.", sha256=got, expected_sha256=prov["sha256"])


def reference_for(claimed=CLAIMED):
    """The other trusted acquisition of the same window, as recorded at ingestion."""
    other = PRE if claimed == CLAIMED else CLAIMED
    return load(scene_path(other))[0], sidecar(other)


def check_spatial(arr, claimed=CLAIMED):
    ref, ref_prov = reference_for(claimed)
    rects = find_rectangles(arr - ref)
    if not rects:
        return _check("3 · Physics: spatial", 1.0, f"No closed rectangular step in the change against {ref_prov['product_id']}. "
                      "Real change between acquisitions is irregular.", rectangles=[], reference=ref_prov["product_id"])
    r = max(rects, key=lambda q: abs(q["delta_k"]))
    cx, cy = r["x"] + r["w"] // 2, r["y"] + r["h"] // 2
    return _check("3 · Physics: spatial", 0.0, f"A {r['w'] * PX_M:.0f} × {r['h'] * PX_M:.0f} m rectangle at pixel ({cx}, {cy}) is {r['delta_k']:+.1f} K "
                  "against its surroundings, with four straight one-pixel sides of equal height. Surface temperature does not form "
                  f"axis-aligned plateaus between acquisitions (reference {ref_prov['product_id']}); this is a pasted offset.",
                  rectangles=rects, reference=ref_prov["product_id"])


def check_date(arr, claimed=CLAIMED):
    """Is the content consistent with ERA5 weather at the claimed overpass time?"""
    prov = sidecar(claimed)
    t_air, cloud_era5 = air_at(prov["datetime"])
    c = arr - 273.15
    cold = float((c < t_air - 12).mean() * 100)          # summer daytime land far below air temperature = cloud top
    offset = float(np.median(c) - t_air)
    hot = float((c > t_air + 30).mean() * 100)
    meta_cloud = float(prov.get("cloud_cover") or 0)
    allowed = max(meta_cloud, cloud_era5) + 3.0
    facts = (f"Median surface is {offset:+.1f} K against ERA5 air ({t_air:.1f} °C at {prov['datetime'][11:16]}Z). "
             f"{cold:.1f} % of pixels are cloud-cold; ERA5 gives {cloud_era5:.0f} % cloud and the product metadata {meta_cloud:.1f} %.")
    if cold > allowed:
        return _check("3 · Physics: date", 0.0, facts + " The content shows cloud that neither source reports for the claimed date.",
                      cloud_cold_pct=round(cold, 2), surface_minus_air_k=round(offset, 2))
    if not -5 <= offset <= 25:
        return _check("3 · Physics: date", 0.2, facts + " The surface-to-air offset is outside the plausible daytime range (−5…+25 K).",
                      cloud_cold_pct=round(cold, 2), surface_minus_air_k=round(offset, 2))
    return _check("3 · Physics: date", 1.0, facts + f" Consistent. ({hot:.2f} % of pixels exceed air +30 K.)",
                  cloud_cold_pct=round(cold, 2), surface_minus_air_k=round(offset, 2))


def fire_signature(arr):
    """Heat inside the area Sentinel-2 maps as burned by 28.07, against the rest of the scene."""
    c = arr - 273.15
    m = burned_mask("post2", shape=arr.shape[0])
    inside = ndi.binary_dilation(m, iterations=3)
    outside = ~ndi.binary_dilation(m, iterations=10)
    ref = float(np.percentile(c[outside], 99.9))
    n_hot = int((c[inside] > ref).sum())
    return {"hot_px": n_hot, "hot_ha": round(n_hot * PX_M * PX_M / 1e4, 1), "max_c": round(float(c[inside].max()), 1),
            "p95_c": round(float(np.percentile(c[inside], 95)), 1), "median_c": round(float(np.median(c[inside])), 1),
            "scene_p999_c": round(ref, 1), "mask_ha": round(float(m.sum() * PX_M * PX_M / 1e4), 0)}


def check_agreement(arr, claimed=CLAIMED):
    if claimed != CLAIMED:
        return _check("4 · Agreement", 1.0, "No independent fire mapping for this date; check not applicable.")
    scenes = json.loads((COP / "scenes.json").read_text())["s2"]
    f = fire_signature(arr)
    basis = (f"Sentinel-2 shows {scenes['active_fire_px_post']} active-fire pixels on 26.07 and {scenes['burned_ha_post2']:.0f} ha burned by 28.07. ")
    if f["hot_px"] >= 20 and f["max_c"] > f["scene_p999_c"] + 5:
        return _check("4 · Agreement", 1.0, basis + f"The scene shows the fire where Sentinel-2 maps it: {f['hot_ha']} ha hotter than the rest of "
                      f"the scene ({f['scene_p999_c']} °C), peak {f['max_c']} °C.", fire=f)
    return _check("4 · Agreement", 0.0, basis + f"A scene from 27.07 must show that fire, but the burn area peaks at only {f['max_c']} °C with "
                  f"{f['hot_px']} hot pixels. The content is not from the claimed date.", fire=f)


def run_scene_checks(path, claimed=CLAIMED):
    """All scene checks for a file claimed to be the Landsat scene of `claimed` (YYYYMMDD)."""
    arr, _ = load(path)
    return [check_provenance(path, claimed), check_spatial(arr, claimed), check_date(arr, claimed), check_agreement(arr, claimed)]


def content_detects(arr, claimed=CLAIMED):
    """True if any content-based check (no hash) fails."""
    return not (check_spatial(arr, claimed)["passed"] and check_date(arr, claimed)["passed"] and check_agreement(arr, claimed)["passed"])


# ---------------------------------------------------------------- context: smoke and burn near the park

def smoke_table():
    w = weather()
    d = w.loc["2025-07-20":"2025-07-28", ["pm25", "aod", "co"]].resample("1D").max()
    season = w[["pm25", "co"]].resample("1D").max()
    rows = [{"date": t.strftime("%Y-%m-%d"), "pm25_max": round(float(r.pm25), 1), "aod_max": round(float(r.aod), 2), "co_max": round(float(r.co), 0)}
            for t, r in d.iterrows()]
    base = {"pm25_median": round(float(season.pm25.median()), 1), "pm25_p95": round(float(season.pm25.quantile(0.95)), 1),
            "co_median": round(float(season.co.median()), 0), "co_p95": round(float(season.co.quantile(0.95)), 0)}
    return rows, base


def park_distance_km(tag):
    post, prof = load(scene_path(CLAIMED))
    cx, cy = park_px(prof)
    m = burned_mask(tag, shape=None)
    rr, cc = np.nonzero(m)
    if not len(rr):
        return None
    d = np.hypot(rr * 20 + 10 - (cy * PX_M + 15), cc * 20 + 10 - (cx * PX_M + 15))
    return round(float(d.min() / 1000), 2)


def statement(rows, base, d26, d28, ha26, ha28):
    smoky = [r for r in rows if r["pm25_max"] > base["pm25_p95"] and r["co_max"] > base["co_p95"]]
    calm = [r for r in rows if r not in smoky]
    s = (f"CAMS at the park, 20–28.07.2025: daily PM2.5 maximum {min(r['pm25_max'] for r in calm):.0f}–{max(r['pm25_max'] for r in calm):.0f} µg/m³ "
         f"and CO {min(r['co_max'] for r in calm):.0f}–{max(r['co_max'] for r in calm):.0f} µg/m³ on {len(calm)} of {len(rows)} days "
         f"(June–October 95th percentile: {base['pm25_p95']} and {base['co_p95']:.0f}). ")
    if smoky:
        s += "Smoke reaches the park on " + ", ".join(f"{r['date'][8:]}.{r['date'][5:7]} (PM2.5 {r['pm25_max']:.0f}, CO {r['co_max']:.0f}, AOD {r['aod_max']})" for r in smoky) + ". "
    else:
        s += "No day exceeds both seasonal thresholds. "
    s += (f"Sentinel-2 dNBR maps {ha26:.0f} ha of wildfire burn on 26.07 and {ha28:.0f} ha on 28.07 inside the 24 km window; "
          f"its nearest edge is {d26} km from the park on 26.07 and {d28} km on 28.07.")
    return s


# ---------------------------------------------------------------- sweep

def sweep(post, pre):
    rng = np.random.default_rng(SEED)
    n = post.shape[0]
    pos = [(int(rng.integers(40, n - 40 - PATCH_PX)), int(rng.integers(40, n - 40 - PATCH_PX))) for _ in range(SWEEP_POSITIONS)]

    def hit(arr, x, y):
        return any(abs(r["x"] - x) <= 3 and abs(r["y"] - y) <= 3 for r in find_rectangles(arr - pre))

    out = []
    for feather in (False, True):
        pts = []
        for mag in SWEEP_MAGS:
            rate = float(np.mean([hit(tamper_patch(post, x, y, mag, feather=feather), x, y) for x, y in pos]))
            pts.append({"mag": mag, "rate": round(rate, 3)})
        ok = [p["mag"] for p in pts if p["rate"] >= 0.9]
        out.append({"feather": feather, "points": pts, "smallest_detected": min(ok) if ok else None})
    return out, pos


def false_positives():
    """Untouched data: rectangles reported per genuine scene, and share of random 40x40 px windows containing one."""
    rng = np.random.default_rng(SEED + 1)
    res = {}
    total_windows = hits = 0
    for date in (CLAIMED, PRE):
        arr, _ = load(scene_path(date))
        rects = find_rectangles(arr - reference_for(date)[0])
        res[date] = len(rects)
        for _ in range(200):
            x, y = rng.integers(0, arr.shape[0] - 40, 2)
            total_windows += 1
            hits += any(x <= r["x"] < x + 40 and y <= r["y"] < y + 40 for r in rects)
    return {"rectangles_per_scene": res, "windows": total_windows, "rate": round(hits / total_windows, 4)}


# ---------------------------------------------------------------- images

def heat_png(arr_k, path, lo=COLOUR_LO_C, hi=COLOUR_HI_C):
    x = np.clip((arr_k - 273.15 - lo) / (hi - lo), 0, 1) * (len(STOPS) - 1)
    i = np.minimum(x.astype(int), len(STOPS) - 2)
    f = (x - i)[..., None]
    Image.fromarray((STOPS[i] * (1 - f) + STOPS[i + 1] * f).astype(np.uint8)).save(path, optimize=True)


def diff_png(diff_k, path, span=10.0):
    """Tampered minus genuine: neutral where identical, red where warmer, blue where cooler."""
    x = np.clip(diff_k / span, -1, 1)[..., None]
    base = np.array([18, 20, 28], float)
    rgb = np.where(x >= 0, base + (np.array([255, 70, 50]) - base) * x, base + (np.array([60, 130, 255]) - base) * -x)
    Image.fromarray(rgb.astype(np.uint8)).save(path, optimize=True)


def jpegs():
    for name in ("s2_swir_pre", "s2_swir_post", "s2_swir_post2", "s2_dnbr_post2"):
        src = WEB_IMG / f"{name}.png"
        if src.exists():
            im = Image.open(src).convert("RGB")
            im.thumbnail((1200, 1200))
            im.save(WEB_IMG / f"{name}.jpg", quality=85, optimize=True)


# ---------------------------------------------------------------- main

def main():
    SCENE_DIR.mkdir(parents=True, exist_ok=True)
    WEB_IMG.mkdir(parents=True, exist_ok=True)
    post, prof = load(scene_path(CLAIMED))
    pre, _ = load(scene_path(PRE))
    t = make_tampered()
    t5, _ = load(t["t5"])

    heat_png(post, WEB_IMG / "landsat_st.png")
    heat_png(t5, WEB_IMG / "landsat_st_tampered.png")
    heat_png(pre, WEB_IMG / "landsat_st_pre.png")
    diff_png(t5 - post, WEB_IMG / "landsat_diff.png")
    jpegs()

    checks = {"genuine": run_scene_checks(scene_path(CLAIMED)), "t5": run_scene_checks(t["t5"]), "t4": run_scene_checks(t["t4"]),
              "genuine_pre": run_scene_checks(scene_path(PRE), PRE)}
    for k, cs in checks.items():
        print(f"\n[{k}]")
        for c in cs:
            print(f"  {'PASS' if c['passed'] else 'FAIL'} {c['score']:.2f} {c['name']}: {c['reason']}")

    sw, _ = sweep(post, pre)
    fp = false_positives()
    print("\nT5 sweep (content check only):")
    for s in sw:
        print("  feathered" if s["feather"] else "  hard edge", [(p["mag"], p["rate"]) for p in s["points"]], "smallest >=90%:", s["smallest_detected"])
    print("  false positives:", fp)
    t4_arr, _ = load(t["t4"])
    t4_detected = content_detects(t4_arr)

    scenes = json.loads((COP / "scenes.json").read_text())
    prov = sidecar(CLAIMED)
    rows, base = smoke_table()
    ha26 = float(burned_mask("post", shape=None).sum() * 0.04)
    ha28 = float(burned_mask("post2", shape=None).sum() * 0.04)
    d26, d28 = park_distance_km("post"), park_distance_km("post2")
    text = statement(rows, base, d26, d28, ha26, ha28)
    print("\n" + text)
    cx, cy = park_px(prof)
    ems = json.loads((COP / "ems_emsr822.json").read_text())
    report = {
        "landsat": {
            "id": prov["product_id"], "datetime": prov["datetime"], "platform": prov["platform"], "via": prov["via"],
            "png": "data/img/landsat_st.png", "tampered_png": "data/img/landsat_st_tampered.png", "pre_png": "data/img/landsat_st_pre.png",
            "diff_png": "data/img/landsat_diff.png", "sha256": prov["sha256"], "tampered_sha256": sha256_file(t["t5"]),
            "t4_sha256": sha256_file(t["t4"]), "pre_id": sidecar(PRE)["product_id"], "pre_datetime": sidecar(PRE)["datetime"],
            "bounds": list(transform_bounds(prof["crs"], "EPSG:4326", *rasterio.transform.array_bounds(prof["height"], prof["width"], prof["transform"]))),
            "size_px": [prof["width"], prof["height"]], "pixel_m": PX_M, "min_c": COLOUR_LO_C, "max_c": COLOUR_HI_C,
            "data_min_c": round(float(post.min() - 273.15), 1), "data_max_c": round(float(post.max() - 273.15), 1),
            "park_px": [cx, cy], "patch": t["patch"], "fire": fire_signature(post),
            "checks_genuine": checks["genuine"], "checks_t5": checks["t5"], "checks_t4": checks["t4"], "checks_pre_genuine": checks["genuine_pre"],
        },
        "s2": {"fire_png": "data/img/s2_swir_post2.jpg", "fire_0726_png": "data/img/s2_swir_post.jpg", "pre_png": "data/img/s2_swir_pre.jpg",
               "dnbr_png": "data/img/s2_dnbr_post2.jpg", "burned_ha_0726": round(ha26, 1), "burned_ha_0728": round(ha28, 1),
               "burned_ha_0726_raw": scenes["s2"]["burned_ha_post"], "burned_ha_0728_raw": scenes["s2"]["burned_ha_post2"],
               "active_fire_px_0726": scenes["s2"]["active_fire_px_post"], "active_fire_px_0728": scenes["s2"]["active_fire_px_post2"],
               "ids": scenes["s2"]["ids"], "method": scenes["s2"]["method"] + "; patches under 1 ha and changes outside the wildfire zone dropped",
               "window_note": "24 × 24 km window; the fire extends beyond it, so the area is a lower bound",
               "park_distance_km_0726": d26, "park_distance_km_0728": d28},
        "s3": json.loads((COP / "cdse_s3_trace.json").read_text()),
        "ems": {"code": ems["code"], "name": ems["name"], "activationTime": ems["activationTime"], "url": ems["url"]},
        "smoke": rows, "smoke_baseline": base, "statement": text,
        "sweep": [
            {"case": "T5", "unit": "K", "label": "Pasted warm patch, 600 m, hard edge", "smallest_detected": sw[0]["smallest_detected"],
             "false_positive_rate": fp["rate"], "false_positive_detail": fp, "positions": SWEEP_POSITIONS, "points": sw[0]["points"],
             "feathered": {"smallest_detected": sw[1]["smallest_detected"], "points": sw[1]["points"]},
             "note": "content check only; the hash check detects every magnitude"},
            {"case": "T4", "unit": "scene", "label": "Layer of 19.07 served as 27.07", "smallest_detected": "detected" if t4_detected else "not detected",
             "detected": bool(t4_detected), "false_positive_rate": 0.0 if all(c["passed"] for c in checks["genuine"] + checks["genuine_pre"]) else None,
             "points": [{"mag": 1, "rate": 1.0 if t4_detected else 0.0}],
             "note": "one substituted scene; detected by cloud and fire-signature mismatch, and always by the hash"},
        ],
    }
    (OUT / "scene_report.json").write_text(json.dumps(report, indent=1))
    print("\nwrote", OUT / "scene_report.json")
    return report


if __name__ == "__main__":
    main()
