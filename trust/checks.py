"""The four trust checks for the sensor streams.

1 Provenance  record hashes, gaps/duplicates, clock lag against the sun
2 Liveness    a value that stops moving while irradiance changes
3 Physics     T = T_air + k * lowpass(G) + b learned on day one; impossible jumps; range/units
4 Agreement   near-identical neighbours (copy), park met mast vs ERA5 and satellite radiation

A smooth, physically possible deviation is NOT distrust: it is a trusted alarm (see risk.py).

    python trust/checks.py            # demo week -> out/verdicts.jsonl
"""
import json
import pathlib
import sys

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "sat"))
sys.path.insert(0, str(ROOT / "mock"))
from common import OUT, SITE, STEP_MIN, record_hash  # noqa: E402
from pv_mock import INV, SENSOR, TEMP_COLS, lowpass  # noqa: E402

CHECKS = ["provenance", "liveness", "physics", "agreement"]
PARAMS = {
    "train_steps": 144,        # first day teaches the per-sensor model
    "sigma_floor": 1.0,        # K, minimum residual sigma
    "freeze_steps": 3,         # >= 30 min of identical values
    "freeze_ref_change": 1.0,  # expected value must have moved this much (in sigma) during the run
    "jump_k": 6.0,             # jump threshold in sigmas of the step-to-step residual change
    "jump_floor": 2.5,         # K
    "jump_cap_steps": 144,
    "copy_window": 24,         # 4 h
    "copy_ratio": 0.4,         # pair difference is this much quieter than on day one
    "lag_min": 30,             # minutes of clock offset that fail the check
    "lag_gain": 0.03,          # correlation gain required before blaming the clock
    "met_air_tol": 5.0,        # K vs ERA5
    "met_ghi_tol": 220.0,      # W/m2 vs satellite
}
TAUS = [0, 10, 20, 30, 45, 60, 90, 120, 180]


def clear_sky(idx):
    """Ineichen clear-sky irradiance for the site (pvlib): the most sunlight physics allows at each moment."""
    import pvlib
    loc = pvlib.location.Location(SITE["lat"], SITE["lon"], tz="UTC", altitude=SITE.get("altitude_m", 110))
    return loc.get_clearsky(idx, model="ineichen")["ghi"].to_numpy()


def runs(mask):
    """Start/end (exclusive) index pairs of True runs."""
    m = np.asarray(mask, bool)
    if not m.any():
        return []
    d = np.diff(np.concatenate([[0], m.view(np.int8), [0]]))
    return list(zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1)))


def fit_model(y, t_air, g, train):
    """y - t_air = k * lowpass(feature, tau) + b; pick feature (G or G^2) and tau by day-one fit."""
    best = None
    for name, feat in (("G", g), ("G2", (g / 1000) ** 2 * 1000)):
        for tau in TAUS:
            x = lowpass(feat, tau)
            A = np.c_[x[train], np.ones(train.sum())]
            coef, *_ = np.linalg.lstsq(A, (y - t_air)[train], rcond=None)
            res = (y - t_air)[train] - A @ coef
            sse = float(res @ res)
            if best is None or sse < best["sse"]:
                best = {"sse": sse, "feature": name, "tau": tau, "k": float(coef[0]), "b": float(coef[1])}
    feat = g if best["feature"] == "G" else (g / 1000) ** 2 * 1000
    best["expected"] = t_air + best["k"] * lowpass(feat, best["tau"]) + best["b"]
    return best


def robust_sigma(r, floor):
    r = r[np.isfinite(r)]
    return max(float(1.4826 * np.median(np.abs(r - np.median(r)))), floor)


def verify_records(path):
    """Check 1a on the raw Signal JSON: recompute every record hash; find duplicate and missing timestamps."""
    bad, seen, dup, n = [], set(), 0, 0
    with open(path) as f:
        for line in f:
            rec = json.loads(line)
            n += 1
            if record_hash(rec) != rec.get("sha256"):
                bad.append((rec["sensor_id"], rec["time"]))
            key = (rec["sensor_id"], rec["time"])
            dup += key in seen
            seen.add(key)
    return {"records": n, "hash_mismatch": bad, "duplicates": dup}


def load_records(path):
    rows = [json.loads(l) for l in open(path)]
    df = pd.DataFrame(rows)
    df["time"] = pd.to_datetime(df["time"], utc=True)
    return df.pivot_table(index="time", columns="sensor_id", values="value", aggfunc="first")


def run_checks(rep, wx, params=None, bad_hash=()):
    """rep: wide DataFrame of reported values; wx: real weather at the same index.
    Returns dict with expected, z, sigma, findings (interval list), score[check] DataFrames, trust DataFrame (0/1/2)."""
    P = dict(PARAMS, **(params or {}))
    idx, n = rep.index, len(rep)
    train = np.zeros(n, bool)
    train[: P["train_steps"]] = True
    ref_air, ref_g, era_g = wx["t_air"].to_numpy(), wx["sat_ghi"].to_numpy(), wx["ghi"].to_numpy()
    findings = []

    def add(sensor, check, code, a, b, reason, level=2):
        findings.append({"sensor": sensor, "check": check, "code": code, "i0": int(a), "i1": int(b), "start": idx[a].isoformat(),
                         "end": idx[min(b, n - 1)].isoformat(), "reason": reason, "level": level})

    # ---- park met mast against independent Copernicus/EUMETSAT references (check 4b) ------------------------
    met_air, met_g = rep["MET-01-AIR"].to_numpy(), rep["MET-01-GHI"].to_numpy()
    air_bias = float(np.median((met_air - ref_air)[train]))
    air_dev = pd.Series(np.abs(met_air - ref_air - air_bias)).rolling(18, center=True, min_periods=6).median().to_numpy()
    g_dev = pd.Series(np.abs(met_g - ref_g)).rolling(18, center=True, min_periods=6).median().to_numpy()
    for a, b in runs(air_dev > P["met_air_tol"]):
        add("MET-01-AIR", "agreement", "MET_AIR", a, b, f"park thermometer differs from ERA5 by {np.nanmax(air_dev[a:b]):.1f} K (tolerance {P['met_air_tol']:.0f} K)", 1)
    for a, b in runs(g_dev > P["met_ghi_tol"]):
        add("MET-01-GHI", "agreement", "MET_GHI", a, b, f"park pyranometer differs from satellite radiation by {np.nanmax(g_dev[a:b]):.0f} W/m2", 1)
    met_ok = ~((air_dev > P["met_air_tol"]) | (g_dev > P["met_ghi_tol"]))
    drv_air = np.where(met_ok, met_air, ref_air + air_bias)
    drv_g = np.where(met_ok, met_g, ref_g)

    # ---- per-sensor physical model (check 3a) -------------------------------------------------------------
    expected = pd.DataFrame(index=idx, columns=rep.columns, dtype=float)
    expected_ref = expected.copy()
    sigma, models = {}, {}
    for c in rep.columns:
        y = rep[c].to_numpy(float)
        if c in TEMP_COLS:
            m = fit_model(y, drv_air, drv_g, train)
            mr = fit_model(y, ref_air, ref_g, train)
            expected[c], expected_ref[c] = m["expected"], mr["expected"]
            models[c] = {k: m[k] for k in ("feature", "tau", "k", "b")}
        elif c == "TR-01-LOAD":
            for drv, tgt in ((drv_g, expected), (ref_g, expected_ref)):
                A = np.c_[drv[train], np.ones(train.sum())]
                coef, *_ = np.linalg.lstsq(A, y[train], rcond=None)
                tgt[c] = coef[0] * drv + coef[1]
        elif c == "MET-01-AIR":
            expected[c] = expected_ref[c] = ref_air + air_bias
        elif c == "MET-01-GHI":
            expected[c] = expected_ref[c] = ref_g
        else:
            expected[c] = expected_ref[c] = wx["wind"].to_numpy() * 0.8
        floor = {"temperature": P["sigma_floor"], "load": 3.0, "air_temperature": 1.5, "global_horizontal_irradiance": 60.0, "wind_speed": 1.0}[SENSOR[c]["quantity"]]
        sigma[c] = robust_sigma((y - expected[c].to_numpy())[train], floor)
    resid = rep - expected
    flagged = pd.DataFrame(False, index=idx, columns=rep.columns)  # hard failures so far

    # ---- check 1: provenance -----------------------------------------------------------------------------
    for sensor, t in bad_hash:
        i = idx.get_indexer([pd.Timestamp(t)])[0]
        if i >= 0:
            add(sensor, "provenance", "HASH", i, i + 1, "record sha256 does not match its content")
            flagged.iloc[i, rep.columns.get_loc(sensor)] = True
    step = pd.Timedelta(minutes=STEP_MIN)
    gaps = np.flatnonzero((idx[1:] - idx[:-1]) != step)
    for i in gaps:
        for c in rep.columns:
            add(c, "provenance", "GAP", i, i + 1, f"missing or duplicated timestamps after {idx[i].isoformat()}", 1)

    # ---- check 3b: range and units -----------------------------------------------------------------------
    for c in TEMP_COLS + ["MET-01-AIR"]:
        v, e = rep[c].to_numpy(float), expected[c].to_numpy()
        as_k = np.abs((v - 273.15) - e) < np.maximum(np.abs(v - e) * 0.2, 4 * sigma[c])
        as_f = (np.abs((v - 32) / 1.8 - e) < 3 * sigma[c]) & (np.abs(v - e) > 12 * sigma[c])
        out = (v < -40) | (v > 130)
        for a, b in runs(pd.Series(as_f).rolling(6, center=True, min_periods=1).mean().to_numpy() > 0.6):
            add(c, "physics", "UNIT", a, b, "values match the expected curve only when read as Fahrenheit")
            flagged.iloc[a:b, rep.columns.get_loc(c)] = True
        for a, b in runs((out | as_k) & ~flagged[c].to_numpy()):
            why = "values match the expected curve only when read as Kelvin" if as_k[a:b].mean() > 0.5 else f"value outside the physical range ({np.nanmax(np.abs(v[a:b])):.0f} degC)"
            add(c, "physics", "UNIT", a, b, why)
            flagged.iloc[a:b, rep.columns.get_loc(c)] = True
    cs = clear_sky(idx)
    v = rep["MET-01-GHI"].to_numpy(float)
    for a, b in runs(v > 1.5 * cs + 100):
        add("MET-01-GHI", "physics", "CLEARSKY", a, b, f"pyranometer reads {v[a:b].max():.0f} W/m2, above the clear-sky limit for this sun position ({cs[a:b].max():.0f} W/m2, pvlib Ineichen)")
        flagged.iloc[a:b, rep.columns.get_loc("MET-01-GHI")] = True
    for c, lo, hi in (("TR-01-LOAD", -5, 200), ("MET-01-GHI", -5, 1500), ("MET-01-WIND", 0, 60)):
        v = rep[c].to_numpy(float)
        for a, b in runs((v < lo) | (v > hi)):
            add(c, "physics", "RANGE", a, b, "value outside the physical range")
            flagged.iloc[a:b, rep.columns.get_loc(c)] = True

    # ---- check 2: liveness -------------------------------------------------------------------------------
    for c in rep.columns:
        if c == "MET-01-WIND":
            continue
        v, e = rep[c].to_numpy(float), expected[c].to_numpy()
        same = np.concatenate([[False], np.abs(np.diff(v)) < 1e-9])
        for a, b in runs(same):
            a0 = a - 1
            moved = np.ptp(e[a0:b])
            dark = c == "MET-01-GHI" and v[a0] <= 5  # a pyranometer reading zero at night is alive
            if b - a >= P["freeze_steps"] and moved > P["freeze_ref_change"] * sigma[c] and not dark:
                add(c, "liveness", "FROZEN", a0, b, f"value stuck at {v[a0]:.2f} for {(b - a0) * STEP_MIN} min while the expected value moved {moved:.1f} {SENSOR[c]['unit']}")
                flagged.iloc[a0:b, rep.columns.get_loc(c)] = True

    # ---- check 4a: a neighbour that is too close is a copy ---------------------------------------------------
    w = P["copy_window"]
    R = resid[INV].to_numpy()
    V = rep[INV].to_numpy(float)
    for i in range(len(INV)):
        for j in range(i + 1, len(INV)):
            d = V[:, i] - V[:, j]
            ad = np.abs(np.diff(d, prepend=d[0]))
            base = max(float(ad[train].mean()), 0.05)
            quiet = pd.Series(ad).rolling(w, center=True, min_periods=w).mean().to_numpy() < P["copy_ratio"] * base
            quiet &= ~(flagged[INV[i]].to_numpy() | flagged[INV[j]].to_numpy())
            for a, b in runs(quiet):
                if b - a < 6:
                    continue
                lo, hi = max(a - w, 1), min(b + w, n - 1)
                level = float(np.median(d[a:b]))
                near = np.abs(d - level) < 6 * max(float(ad[a:b].mean()), 0.02) + 0.05
                t0 = a
                while t0 > lo and near[t0 - 1]:
                    t0 -= 1
                t1 = b
                while t1 < hi and near[t1]:
                    t1 += 1
                # the copy is the sensor whose own residual jumps when the pair locks together
                pre, post = slice(max(t0 - 6, 0), t0), slice(t0, min(t0 + 6, n))
                si = abs(np.median(R[post, i]) - np.median(R[pre, i])) / sigma[INV[i]] if t0 >= 6 else 0
                sj = abs(np.median(R[post, j]) - np.median(R[pre, j])) / sigma[INV[j]] if t0 >= 6 else 0
                # ... and which then stops behaving like itself (the source keeps following its own model)
                ri = float(np.sqrt(np.mean((R[t0:t1, i] / sigma[INV[i]]) ** 2)))
                rj = float(np.sqrt(np.mean((R[t0:t1, j] / sigma[INV[j]]) ** 2)))
                ei, ej = si + ri, sj + rj
                copy, src = (INV[i], INV[j]) if ei >= ej else (INV[j], INV[i])
                why = f"within {ad[a:b].mean():.2f} K step-to-step (normal for this pair: {base:.2f} K)"
                add(copy, "agreement", "COPY", t0, t1, f"tracks {src} {why}: a copied feed, not an independent sensor")
                flagged.iloc[t0:t1, rep.columns.get_loc(copy)] = True
                if max(ei, ej) < 1.3 * min(ei, ej) + 0.3:  # cannot tell the two apart with confidence
                    add(src, "agreement", "COPY_PAIR", t0, t1, f"locked to {copy} {why}; one of the two is a copy and this one could not be cleared", 1)

    # ---- check 1b: clock against the sun (per UTC day) -----------------------------------------------------------
    shifts = np.arange(-36, 37)
    days = idx.normalize()
    for c in TEMP_COLS + ["TR-01-LOAD", "MET-01-GHI"]:
        v, e = rep[c].to_numpy(float), expected[c].to_numpy()
        fl = flagged[c].to_numpy()
        for day in days.unique():
            m = np.flatnonzero(days == day)
            if len(m) < 100 or np.std(e[m]) < 2 * sigma[c] or fl[m].mean() > 0.3:
                continue
            ok = ~fl[m]
            cors = []
            for s in shifts:
                src = np.clip(m - s, 0, n - 1)
                cors.append(np.corrcoef(v[m][ok], e[src][ok])[0, 1])
            cors = np.array(cors)
            k = int(np.nanargmax(cors))
            lag = int(shifts[k]) * STEP_MIN
            if abs(lag) >= P["lag_min"] and cors[k] - cors[36] > P["lag_gain"] and cors[k] > 0.98:
                add(c, "provenance", "CLOCK", m[0], m[-1] + 1, f"daily curve lags the sun by {lag:+d} min (correlation {cors[36]:.2f} as stamped, {cors[k]:.2f} when shifted): timestamps are not trustworthy")
                flagged.iloc[m[0]:m[-1] + 1, rep.columns.get_loc(c)] = True

    # ---- check 3c: jumps no heat flow can produce -------------------------------------------------------------
    dload = np.diff(rep["TR-01-LOAD"].to_numpy(float), prepend=rep["TR-01-LOAD"].iloc[0])
    for c in TEMP_COLS:
        r = resid[c].to_numpy()
        dr = np.diff(r, prepend=r[0])
        thr = max(P["jump_k"] * robust_sigma(dr[train], 0.2), P["jump_floor"])
        fl = flagged[c].to_numpy()
        i = 1
        while i < n:
            if abs(dr[i]) > thr and not fl[i]:
                if c == "TR-01" and np.abs(dload[max(i - 2, 0):i + 1]).max() > 8:  # the load moved first: a jump with a cause
                    i += 1
                    continue
                if fl[max(i - 3, 0):i].any():  # stepping back from a frozen/copied/garbled stretch: recovery, not a new tamper
                    i += 1
                    continue
                base = np.median(r[max(i - 3, 0):i])
                j = i
                while j < min(i + P["jump_cap_steps"], n) and abs(r[j] - base) > 0.5 * abs(dr[i]) and not fl[j]:
                    j += 1
                j = max(j, i + 1)
                add(c, "physics", "JUMP", i, j, f"{dr[i]:+.1f} K in {STEP_MIN} min with no change in irradiance or air temperature (limit {thr:.1f} K): thermally impossible")
                flagged.iloc[i:j, rep.columns.get_loc(c)] = True
                i = j
            else:
                i += 1

    # ---- assemble scores ---------------------------------------------------------------------------------------
    score = {ch: pd.DataFrame(1.0, index=idx, columns=rep.columns) for ch in CHECKS}
    trust = pd.DataFrame(0, index=idx, columns=rep.columns, dtype=np.int8)
    for f in findings:
        ci = rep.columns.get_loc(f["sensor"])
        sl = slice(f["i0"], f["i1"])
        val = 0.0 if f["level"] == 2 else 0.5
        score[f["check"]].iloc[sl, ci] = np.minimum(score[f["check"]].iloc[sl, ci], val)
        trust.iloc[sl, ci] = np.maximum(trust.iloc[sl, ci], f["level"])
    z = resid / pd.Series(sigma)
    z_ref = (rep - expected_ref) / pd.Series(sigma)
    return {"expected": expected, "expected_ref": expected_ref, "z": z, "z_ref": z_ref, "sigma": sigma, "models": models, "findings": findings,
            "score": score, "trust": trust, "met_ok": met_ok, "params": P, "clearsky": cs}


def reasons_at(findings, sensor, i):
    out = {ch: "" for ch in CHECKS}
    for f in findings:
        if f["sensor"] == sensor and f["i0"] <= i < f["i1"]:
            out[f["check"]] = f["reason"]
    return out


OK_REASON = {"provenance": "hash valid, timestamps continuous, clock in phase with the sun", "liveness": "value is moving with irradiance",
             "physics": "consistent with air temperature and irradiance", "agreement": "independent of neighbours; met mast agrees with ERA5 and satellite"}


def main():
    from pv_mock import simulate
    src = OUT / "mock" / "signals.jsonl"
    if src.exists():
        hv = verify_records(src)
        rep = load_records(src)
        from pv_mock import weather_10min
        wx = weather_10min(rep.index[0], len(rep) // 144)
        print(f"provenance: {hv['records']} records, {len(hv['hash_mismatch'])} hash mismatches, {hv['duplicates']} duplicates")
    else:
        rep, wx, _, _ = simulate()
        hv = {"hash_mismatch": []}
    res = run_checks(rep, wx, bad_hash=hv["hash_mismatch"])
    for f in res["findings"]:
        print(f"  {f['sensor']:11s} {f['check']:10s} {f['code']:6s} {f['start'][5:16]} -> {f['end'][5:16]}  {f['reason']}")
    return rep, wx, res


if __name__ == "__main__":
    main()
