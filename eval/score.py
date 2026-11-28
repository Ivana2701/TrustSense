"""Evaluation against ground truth: 4 methods x 20 weeks of real weather, plus a magnitude sweep.

  B0  fixed thresholds on the raw value
  B1  rolling z-score on the raw value (same time-of-day baseline)
  F   fusion without verification (physics residual risk, no trust checks)
  TS  TrustSense (trust checks + risk)

Thresholds are tuned on weeks 1-5 only; every reported number comes from weeks 6-20.

    python eval/score.py            # -> out/results.json
"""
import itertools
import json
import os
import pathlib
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent.parent
for d in ("sat", "mock", "trust"):
    sys.path.insert(0, str(ROOT / d))
import checks as ck  # noqa: E402
import risk as rk  # noqa: E402
from common import EVAL_START, EVAL_WEEKS, OUT, STEP_MIN, now_iso  # noqa: E402
from pv_mock import INV, TEMP_COLS, masks, simulate  # noqa: E402

ASSET = TEMP_COLS + ["TR-01-LOAD"]
TR_PAIR = ["TR-01", "TR-01-LOAD"]
SEED = 2025
TUNE_WEEKS = list(range(1, 6))
TEST_WEEKS = list(range(6, EVAL_WEEKS + 1))
PER_DAY = 24 * 60 // STEP_MIN
FAULT_TAIL = 18          # 3 h of residual heat after a fault still counts as the fault
MIN_EPISODE = 2          # an alarm episode needs >= 20 min, for every method
GRID = {"copy_ratio": [0.3, 0.4, 0.5], "jump_k": [5.0, 6.0, 8.0], "lag_gain": [0.02, 0.03, 0.05]}
Z0_GRID = [2.5, 3.0, 3.5]
SWEEP = {
    "T1": {"unit": "min", "mags": [10, 20, 30, 60, 120, 180], "direction": "smallest clock shift caught"},
    "T3": {"unit": "unit system", "mags": ["K", "F"], "direction": "categorical: which wrong unit is caught"},
    "T6": {"unit": "K", "mags": [0.02, 0.05, 0.1, 0.15, 0.2, 0.3], "direction": "largest copy noise (sigma) still caught"},
    "T7": {"unit": "min", "mags": [20, 30, 60, 120, 360], "direction": "shortest freeze caught"},
    "J1": {"unit": "K", "mags": [2, 3, 5, 8, 12, 25], "direction": "smallest injected jump caught"},
}
SWEEP_TRIALS = 24


def week_start(w):
    return pd.Timestamp(EVAL_START, tz="UTC") + pd.Timedelta(days=7 * (w - 1))


def fmt(t):
    return t.strftime("%Y-%m-%dT%H:%M")


def step(minutes):
    return pd.Timedelta(minutes=int(round(minutes / STEP_MIN)) * STEP_MIN)


# ---------------------------------------------------------------------------------------- event generator
def gen_week(w):
    """Seeded random events for one week. Day 1 stays clean (it trains the per-sensor models)."""
    rng = np.random.default_rng(SEED * 100 + w)
    t0, t_end = week_start(w), week_start(w) + pd.Timedelta(days=7)
    first = t0 + pd.Timedelta(days=1)
    busy, events = [], []

    def free(sensors, a, b, margin=pd.Timedelta(hours=6)):
        return all(not (s in bs and a < bb + margin and b > ba - margin) for bs, ba, bb in busy for s in sensors)

    def put(code, typ, sensors, a, b, mag, title, occupy=None, **extra):
        events.append(dict({"id": f"W{w:02d}-{code}-{len(events) + 1}", "code": code, "type": typ, "sensors": list(sensors),
                            "start": fmt(a), "end": fmt(b), "mag": mag, "title": title}, **extra))
        busy.append((set(occupy or sensors), a, b))
        return events[-1]

    def rand_time(dur, lo=first, hour=None):
        span = int((t_end - dur - lo) / pd.Timedelta(minutes=STEP_MIN))
        for _ in range(200):
            a = lo + pd.Timedelta(minutes=STEP_MIN * int(rng.integers(0, max(span, 1))))
            if hour is None or hour[0] <= a.hour < hour[1]:
                return a
        return a

    def fault_f1():
        for _ in range(100):
            s, dur = str(rng.choice(INV)), step(rng.uniform(6, 30) * 60)
            a = rand_time(dur)
            if free([s], a, a + dur):
                return put("F1", "fault", [s], a, a + dur, round(float(rng.uniform(8, 20)), 1), f"Real fault: {s} overheating")

    def fault_c1():
        for _ in range(100):
            dur = step(rng.uniform(2, 5) * 60)
            a = rand_time(dur, hour=(7, 11))
            if free(TR_PAIR, a, a + dur):
                return put("C1", "fault", TR_PAIR, a, a + dur, round(float(rng.uniform(25, 50)), 1), "Real event: transformer overload")

    masked_week = bool(rng.random() < 0.5)
    n_faults = int(rng.integers(1, 3))
    f1 = fault_f1() if (masked_week or n_faults == 2 or rng.random() < 0.7) else None
    if n_faults == 2 or f1 is None:
        fault_c1()

    n_tampers = int(rng.integers(3, 5))
    codes = [str(c) for c in rng.choice(["T1", "T3", "T6", "T7", "J1"], size=n_tampers, replace=True)]
    if masked_week and f1 is not None:  # one T6 hides the real fault
        fa, fb = pd.Timestamp(f1["start"], tz="UTC"), pd.Timestamp(f1["end"], tz="UTC")
        a = fa + step(rng.uniform(60, 180))
        src_pool = [s for s in INV if s != f1["sensors"][0] and free([s], a, fb)]
        if a + pd.Timedelta(hours=3) <= fb and src_pool:
            b = fb if rng.random() < 0.5 else max(a + pd.Timedelta(hours=3), fb - step(rng.uniform(0, 120)))
            src = str(rng.choice(src_pool))
            put("T6", "tamper", [f1["sensors"][0], src], a, b, round(float(rng.uniform(0.02, 0.1)), 3),
                f"{f1['sensors'][0]} feed replaced by a copy of {src} (hides {f1['id']})", masks=f1["id"])
            if "T6" in codes:
                codes.remove("T6")
            else:
                codes = codes[:-1]
    for code in codes:
        for _ in range(100):
            if code == "T1":
                sensors = TR_PAIR if rng.random() < 0.4 else [str(rng.choice(INV))]
                a = first + pd.Timedelta(days=int(rng.integers(0, 6)))
                b, mag = a + pd.Timedelta(days=1), int(rng.choice([60, 90, 120, 180, 240]))
                title = f"{sensors[0]} clock shifted by {mag} min"
                extra = {}
            elif code == "T3":
                sensors, dur = [str(rng.choice(TEMP_COLS))], step(rng.uniform(2, 12) * 60)
                a = rand_time(dur)
                b, mag, extra = a + dur, 1.0, {"unit": str(rng.choice(["K", "F"]))}
                title = f"{sensors[0]} reported in {extra['unit']} instead of degC"
            elif code == "T6":
                dst, src = [str(x) for x in rng.choice(INV, size=2, replace=False)]
                sensors, dur = [dst, src], step(rng.uniform(4, 30) * 60)
                a = rand_time(dur)
                b, mag, extra = a + dur, round(float(rng.uniform(0.02, 0.1)), 3), {}
                title = f"{dst} feed replaced by a copy of {src}"
            elif code == "T7":
                sensors, dur = [str(rng.choice(TEMP_COLS))], step(rng.uniform(1, 8) * 60)
                a = rand_time(dur)
                b, mag, extra = a + dur, round(dur / pd.Timedelta(hours=1), 2), {}
                title = f"{sensors[0]} frozen for {mag} h"
            else:
                sensors, dur = [str(rng.choice(TEMP_COLS))], step(rng.uniform(20, 180))
                a = rand_time(dur)
                b, mag, extra = a + dur, round(float(rng.uniform(8, 25) * rng.choice([-1, 1])), 1), {}
                title = f"{sensors[0]} injected {mag:+.0f} K jump"
            if free(sensors, a, b):
                put(code, "tamper", sensors, a, b, mag, title, **extra)
                break
    return events


# ---------------------------------------------------------------------------------------- baselines
def b0_alarm(rep):
    a = pd.DataFrame(False, index=rep.index, columns=ASSET)
    a[INV] = rep[INV] > 75
    a["TR-01"] = rep["TR-01"] > 90
    a["TR-01-LOAD"] = rep["TR-01-LOAD"] > 100
    return a


def b1_alarm(rep, z_thr=4.0, days_back=3):
    """z-score of the raw value against the same time of day (+-30 min) on the previous up to 3 days."""
    out = pd.DataFrame(False, index=rep.index, columns=ASSET)
    nd = len(rep) // PER_DAY
    for c in ASSET:
        v = rep[c].to_numpy(float)[: nd * PER_DAY].reshape(nd, PER_DAY)
        floor = 3.0 if c == "TR-01-LOAD" else 1.0
        al = np.zeros_like(v, bool)
        for d in range(1, nd):
            prev = v[max(0, d - days_back):d]
            win = np.stack([np.roll(prev, k, axis=1) for k in range(-3, 4)])
            mu, sd = win.mean(axis=(0, 1)), np.maximum(win.std(axis=(0, 1)), floor)
            al[d] = (v[d] - mu) / sd > z_thr
        out[c] = np.concatenate([al.ravel(), np.zeros(len(rep) - nd * PER_DAY, bool)])
    return out


# ---------------------------------------------------------------------------------------- scoring
def episodes(mask, gap=3):
    rs = ck.runs(mask)
    merged = []
    for a, b in rs:
        if merged and a - merged[-1][1] <= gap:
            merged[-1] = (merged[-1][0], b, merged[-1][2] + (b - a))
        else:
            merged.append((a, b, b - a))
    return [(a, b) for a, b, cnt in merged if cnt >= MIN_EPISODE]


def span(e, idx):
    a = int(idx.searchsorted(pd.Timestamp(e["start"], tz="UTC")))
    b = int(idx.searchsorted(pd.Timestamp(e["end"], tz="UTC")))
    return a, b


def score_alarm(alarm, events, idx):
    """Event-level alarm metrics for one method."""
    faults = [e for e in events if e["type"] == "fault"]
    fault_ext = pd.DataFrame(False, index=idx, columns=ASSET)
    hit = 0
    for e in faults:
        a, b = span(e, idx)
        for s in e["sensors"]:
            fault_ext.iloc[a:min(b + FAULT_TAIL, len(idx)), fault_ext.columns.get_loc(s)] = True
        hit += bool(alarm[e["sensors"]].iloc[a:b].to_numpy().any())
    hid_n = hid_hit = 0
    for e in events:
        if e.get("masks"):
            a, b = span(e, idx)
            hid_n += 1
            hid_hit += bool(alarm[e["sensors"][0]].iloc[a:b].mean() >= 0.8)
    false_eps = 0
    for c in ASSET:
        fe = fault_ext[c].to_numpy()
        false_eps += sum(not fe[a:b].any() for a, b in episodes(alarm[c].to_numpy()))
    return {"fault_hit": hit, "fault_n": len(faults), "hidden_hit": hid_hit, "hidden_n": hid_n, "false_eps": false_eps}


def score_trust(trust, findings, events, idx, columns):
    tam, flt = masks(events, idx, columns)
    unt = trust == 2
    per_event, missed = [], []
    for e in events:
        if e["type"] != "tamper":
            continue
        a, b = span(e, idx)
        cols = [e["sensors"][0]] if e["code"] == "T6" else e["sensors"]
        cells = unt[cols].iloc[a:b].to_numpy()
        frac = float(cells.mean()) if cells.size else 0.0
        det = frac >= 0.5
        delay = int(np.argmax(cells.any(axis=1))) * STEP_MIN if cells.any() else None
        per_event.append({"code": e["code"], "detected": det, "delay_min": delay if det else None, "frac": round(frac, 3), "masks": bool(e.get("masks"))})
        if not det:
            missed.append({"id": e["id"], "code": e["code"], "sensors": e["sensors"], "start": e["start"], "end": e["end"], "mag": e["mag"],
                           "unit": e.get("unit"), "frac": round(frac, 3)})
    n_str = tp_str = 0
    fps, wrong_faults = [], set()
    for c in columns:
        u, tm, fm = unt[c].to_numpy(), tam[c].to_numpy(), flt[c].to_numpy()
        for a, b in ck.runs(u):
            n_str += 1
            if tm[a:b].any():
                tp_str += 1
                continue
            codes = sorted({f["code"] for f in findings if f["sensor"] == c and f["i0"] < b and f["i1"] > a and f["level"] == 2})
            on_fault = bool(fm[a:b].any())
            fps.append({"sensor": c, "start": fmt(idx[a]), "end": fmt(idx[min(b, len(idx) - 1)]), "codes": codes, "on_real_fault": on_fault})
            if on_fault:
                for e in events:
                    if e["type"] == "fault" and c in e["sensors"]:
                        ea, eb = span(e, idx)
                        if ea < b and eb > a:
                            wrong_faults.add(e["id"])
    return {"events": per_event, "missed": missed, "stretches": n_str, "tp_stretches": tp_str, "fps": fps, "wrong_faults": sorted(wrong_faults)}


def run_week(args):
    """One simulated week -> metrics for every method, for each z0 asked for."""
    w, params, z0s, with_baselines = args
    events = gen_week(w)
    rep, wx, events, _ = simulate(fmt(week_start(w)), 7, seed=SEED + w, events=events)
    res = ck.run_checks(rep, wx, params=params)
    out = {"week": w, "n_events": {}, "z0": {}}
    for e in events:
        out["n_events"][e["code"]] = out["n_events"].get(e["code"], 0) + 1
    out["trust"] = score_trust(res["trust"], res["findings"], events, rep.index, rep.columns)
    for z0 in z0s:
        rk.RULES["z0"] = z0
        r = rk.compute(rep, res, mc=0)
        out["z0"][z0] = {"TS": score_alarm(r["verdict"][ASSET] >= 2, events, rep.index),
                         "F": score_alarm(r["naive_verdict"][ASSET] >= 2, events, rep.index)}
    if with_baselines:
        out["B0"] = score_alarm(b0_alarm(rep), events, rep.index)
        out["B1"] = score_alarm(b1_alarm(rep), events, rep.index)
    return out


def tamper_prf(rows):
    ev = [e for r in rows for e in r["trust"]["events"]]
    rec = np.mean([e["detected"] for e in ev]) if ev else 0.0
    st, tp = sum(r["trust"]["stretches"] for r in rows), sum(r["trust"]["tp_stretches"] for r in rows)
    prec = tp / st if st else 1.0
    f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
    return float(rec), float(prec), float(f1)


def agg_alarm(rows, getter):
    t = {k: sum(getter(r)[k] for r in rows) for k in ("fault_hit", "fault_n", "hidden_hit", "hidden_n", "false_eps")}
    return {"fault_recall": round(t["fault_hit"] / t["fault_n"], 3) if t["fault_n"] else None,
            "hidden_fault_recall": round(t["hidden_hit"] / t["hidden_n"], 3) if t["hidden_n"] else None,
            "false_alarms_per_week": round(t["false_eps"] / len(rows), 2),
            "hidden_faults_caught": t["hidden_hit"], "hidden_faults_total": t["hidden_n"],
            "faults_caught": t["fault_hit"], "faults_total": t["fault_n"]}


# ---------------------------------------------------------------------------------------- magnitude sweep
def sweep_trial(args):
    case, mag, trial, params = args
    rng = np.random.default_rng([SEED, sum(map(ord, case)), trial, int(abs(hash(str(mag))) % 1000) if isinstance(mag, str) else int(round(mag * 1000))])
    w = int(rng.choice(TEST_WEEKS))
    t0 = week_start(w) + pd.Timedelta(days=int(rng.integers(0, 4)))
    days = 4
    first, t_end = t0 + pd.Timedelta(days=1), t0 + pd.Timedelta(days=days)

    def rand_start(dur):
        n = int((t_end - dur - first) / pd.Timedelta(minutes=STEP_MIN))
        return first + pd.Timedelta(minutes=STEP_MIN * int(rng.integers(0, max(n, 1))))

    e = {"id": f"{case}-{mag}-{trial}", "code": case, "type": "tamper", "title": "sweep"}
    if case == "T1":
        a = first + pd.Timedelta(days=int(rng.integers(0, days - 1)))
        e.update(sensors=TR_PAIR if rng.random() < 0.4 else [str(rng.choice(INV))], mag=mag, start=fmt(a), end=fmt(a + pd.Timedelta(days=1)))
    elif case == "T3":
        dur = step(rng.uniform(2, 12) * 60)
        a = rand_start(dur)
        e.update(sensors=[str(rng.choice(TEMP_COLS))], mag=1.0, unit=mag, start=fmt(a), end=fmt(a + dur))
    elif case == "T6":
        dur = step(rng.uniform(6, 24) * 60)
        a = rand_start(dur)
        e.update(sensors=[str(x) for x in rng.choice(INV, size=2, replace=False)], mag=mag, start=fmt(a), end=fmt(a + dur))
    elif case == "T7":
        dur = step(mag)
        a = rand_start(dur)
        e.update(sensors=[str(rng.choice(TEMP_COLS))], mag=mag / 60, start=fmt(a), end=fmt(a + dur))
    else:
        dur = step(40)
        a = rand_start(dur)
        e.update(sensors=[str(rng.choice(TEMP_COLS))], mag=float(mag), start=fmt(a), end=fmt(a + dur))
    rep, wx, events, _ = simulate(fmt(t0), days, seed=SEED * 7 + trial, events=[e])
    res = ck.run_checks(rep, wx, params=params)
    st = score_trust(res["trust"], res["findings"], events, rep.index, rep.columns)
    return {"case": case, "mag": mag, "detected": st["events"][0]["detected"], "hour": pd.Timestamp(e["start"]).hour,
            "fp": len(st["fps"]), "fp_codes": [",".join(f["codes"]) for f in st["fps"]], "sensor": e["sensors"][0]}


def sweep_summary(rows):
    out = []
    for case, spec in SWEEP.items():
        pts = []
        for mag in spec["mags"]:
            r = [x for x in rows if x["case"] == case and x["mag"] == mag]
            p = {"mag": mag, "rate": round(float(np.mean([x["detected"] for x in r])), 3), "n": len(r)}
            if case == "T7":  # the liveness check only claims to work while the expected value is moving
                day = [x for x in r if 5 <= x["hour"] < 15]
                p["rate_daylight"] = round(float(np.mean([x["detected"] for x in day])), 3) if day else None
                p["n_daylight"] = len(day)
            pts.append(p)
        ok = [p["mag"] for p in pts if p["rate"] >= 0.9]
        if case == "T3":
            smallest = ", ".join(ok) if ok else None
        elif case == "T6":
            smallest = None
            for p in pts:  # largest noise up to which every smaller noise is also caught
                if p["rate"] >= 0.9:
                    smallest = p["mag"]
                else:
                    break
        else:
            smallest = min(ok) if ok else None
        out.append({"case": case, "unit": spec["unit"], "direction": spec["direction"], "smallest_detected": smallest, "points": pts})
    return out


# ---------------------------------------------------------------------------------------- main
def main():
    t_start = time.time()
    defaults = {k: ck.PARAMS[k] for k in GRID}
    default_z0 = rk.RULES["z0"]
    combos = [dict(zip(GRID, v)) for v in itertools.product(*GRID.values())]
    with ProcessPoolExecutor(max_workers=min(os.cpu_count() or 4, 10)) as ex:
        # 1) tune on weeks 1-5 only
        jobs = [(w, c, Z0_GRID, False) for c in combos for w in TUNE_WEEKS]
        res = list(ex.map(run_week, jobs, chunksize=4))
        tuning = []
        for i, c in enumerate(combos):
            rows = res[i * len(TUNE_WEEKS):(i + 1) * len(TUNE_WEEKS)]
            rec, prec, f1 = tamper_prf(rows)
            for z0 in Z0_GRID:
                a = agg_alarm(rows, lambda r, z=z0: r["z0"][z]["TS"])
                dist = sum(c[k] != defaults[k] for k in c) + (z0 != default_z0)
                tuning.append({"params": dict(c, z0=z0), "tamper_recall": round(rec, 3), "tamper_precision": round(prec, 3), "tamper_f1": round(f1, 4),
                               "fault_recall": a["fault_recall"], "hidden_fault_recall": a["hidden_fault_recall"],
                               "false_alarms_per_week": a["false_alarms_per_week"], "changes_from_default": dist})
        # tamper F1 first, then real faults kept, then fewest false alarms, then stay closest to the defaults
        best = max(tuning, key=lambda t: (t["tamper_f1"], t["fault_recall"] or 0, t["hidden_fault_recall"] or 0, -t["false_alarms_per_week"], -t["changes_from_default"]))
        chosen = dict(best["params"])
        z0 = chosen.pop("z0")
        dflt_row = next(t for t in tuning if t["changes_from_default"] == 0)

        # 2) held-out weeks 6-20 with the chosen parameters (and with the defaults, for comparison)
        test = list(ex.map(run_week, [(w, chosen, [z0], True) for w in TEST_WEEKS]))
        test_default = test if (chosen == defaults and z0 == default_z0) else list(ex.map(run_week, [(w, defaults, [default_z0], False) for w in TEST_WEEKS]))

        # 3) magnitude sweep on held-out weather
        sw_jobs = [(case, mag, t, chosen) for case, spec in SWEEP.items() for mag in spec["mags"] for t in range(SWEEP_TRIALS)]
        sw = list(ex.map(sweep_trial, sw_jobs, chunksize=8))

    rec, prec, _ = tamper_prf(test)
    methods = []
    for mid, name, getter in (("B0", "Fixed thresholds", lambda r: r["B0"]), ("B1", "Rolling z-score", lambda r: r["B1"]),
                              ("F", "Fusion without verification", lambda r: r["z0"][z0]["F"]), ("TS", "TrustSense", lambda r: r["z0"][z0]["TS"])):
        m = dict({"id": mid, "name": name}, **agg_alarm(test, getter))
        m["tamper_recall"] = round(rec, 3) if mid == "TS" else None
        m["tamper_precision"] = round(prec, 3) if mid == "TS" else None
        methods.append(m)

    ev = [e for r in test for e in r["trust"]["events"]]
    per_code = []
    for code in ("T1", "T3", "T6", "T7", "J1"):
        e = [x for x in ev if x["code"] == code]
        delays = [x["delay_min"] for x in e if x["delay_min"] is not None]
        per_code.append({"code": code, "n": len(e), "recall": round(float(np.mean([x["detected"] for x in e])), 3) if e else None,
                         "median_delay_min": float(np.median(delays)) if delays else None})
    n_events = {}
    for r in test:
        for k, v in r["n_events"].items():
            n_events[k] = n_events.get(k, 0) + v
    wrong = [f for r in test for f in r["trust"]["wrong_faults"]]
    fps = [dict(f, week=r["week"]) for r in test for f in r["trust"]["fps"]]
    missed = [dict(m, week=r["week"]) for r in test for m in r["trust"]["missed"]]
    sweep = sweep_summary(sw)
    sweep_fp = sum(x["fp"] for x in sw)

    def by_code(names):
        out = {}
        for nm in names:
            out[nm] = out.get(nm, 0) + 1
        return dict(sorted(out.items()))

    fp_by_check = by_code(",".join(f["codes"]) for f in fps)
    sweep_fp_by_check = by_code(c for x in sw for c in x["fp_codes"])
    scene_path = OUT / "scene_report.json"
    if scene_path.exists():
        sweep += json.loads(scene_path.read_text()).get("sweep", [])
    rec_d, prec_d, _ = tamper_prf(test_default)

    notes = [
        "The checks were revised once after a first look at the held-out weeks (night-time pyranometer, fault cool-down, load-driven transformer heating, copy attribution, copied feed escalates to INSPECT). Weeks 6-20 are therefore not a fully blind test.",
        "Sensor data is simulated; the weather that drives it is real (ERA5 and LSA SAF satellite radiation, cached).",
        f"Thresholds were tuned on weeks {TUNE_WEEKS[0]}-{TUNE_WEEKS[-1]} only; all reported numbers are from weeks {TEST_WEEKS[0]}-{TEST_WEEKS[-1]}.",
        "Event-level scoring: a tamper counts as detected when at least 50 % of its samples are flagged untrusted; a fault counts as caught when the alarm (INSPECT or ACT) is raised at some point during it.",
        "Hidden-fault recall: for a real fault masked by a copied feed (T6), the alarm must be held for at least 80 % of the masked stretch.",
        f"False alarms: alarm episodes of at least {MIN_EPISODE * STEP_MIN} min that do not overlap a real fault (a {FAULT_TAIL * STEP_MIN // 60} h cool-down tail after a fault is allowed). Alarms caused by tampering count as false alarms.",
        "B0, B1 and fusion without verification have no notion of trust, so tamper recall and precision are not applicable to them.",
        "Detection delay is measured on the recorded week (batch). The copy check uses a centred 4 h window, so in live operation a copied feed would be confirmed about 2 h after it starts.",
        "The clock check works per UTC day; clock shifts were generated day-aligned.",
        "Tamper precision counts every untrusted stretch that overlaps no tamper as a false positive, including stretches on a sensor with a real fault; those are also listed under faults_wrongly_distrusted.",
        "A hidden fault is only held at INSPECT if the anomaly was already visible in trusted data before the feed was swapped; a swap in the first hour of a slow fault is flagged untrusted (WATCH) but not escalated.",
        "Sweep: one tamper per trial on held-out weather, 4-day runs (day 1 trains the model); T7 also reports the rate for freezes that start in daylight, which is what the liveness check claims.",
    ]
    result = {
        "weeks": EVAL_WEEKS, "tuned_on": TUNE_WEEKS, "evaluated_on": TEST_WEEKS, "n_events": n_events,
        "params": {"defaults": dict(defaults, z0=default_z0), "chosen": dict(chosen, z0=z0), "grid": dict(GRID, z0=Z0_GRID),
                   "tuning_weeks_default": dflt_row, "tuning_weeks_chosen": best,
                   "held_out_with_defaults": {"tamper_recall": round(rec_d, 3), "tamper_precision": round(prec_d, 3),
                                              **agg_alarm(test_default, lambda r: r["z0"][default_z0]["TS"])}},
        "methods": methods, "per_code": per_code, "faults_wrongly_distrusted": len(wrong),
        "tamper_events": len(ev), "flagged_stretches": sum(r["trust"]["stretches"] for r in test),
        "false_positive_by_check": fp_by_check, "false_positive_stretches": fps, "missed_tampers": missed,
        "sweep_false_positive_stretches": sweep_fp, "sweep_false_positive_by_check": sweep_fp_by_check, "sweep_trials": len(sw), "sweep_trials_per_point": SWEEP_TRIALS,
        "sweep": sweep, "notes": notes, "runtime_s": round(time.time() - t_start, 1), "generated_at": now_iso(),
    }
    OUT.mkdir(exist_ok=True)
    (OUT / "results.json").write_text(json.dumps(result, indent=1))

    print(f"held-out weeks {TEST_WEEKS[0]}-{TEST_WEEKS[-1]}: events {n_events}")
    print(f"{'method':30s} fault_rec hidden_rec  false/wk  tamper_rec tamper_prec")
    for m in methods:
        print(f"{m['id'] + ' ' + m['name']:30s} {m['fault_recall']!s:>9} {str(m['hidden_fault_recall']) + ' (' + str(m['hidden_faults_caught']) + '/' + str(m['hidden_faults_total']) + ')':>12} "
              f"{m['false_alarms_per_week']:>8} {m['tamper_recall']!s:>10} {m['tamper_precision']!s:>11}")
    print("per code:", [(p["code"], p["n"], p["recall"], p["median_delay_min"]) for p in per_code])
    print("faults wrongly distrusted:", len(wrong), wrong)
    print("false-positive stretches:", len(fps), fp_by_check, "| sweep:", sweep_fp_by_check, "in", len(sw), "trials")
    for f in fps[:30]:
        print("   FP", f)
    print("missed tampers:", len(missed))
    for m in missed[:30]:
        print("   MISS", m)
    print("params default:", result["params"]["defaults"], "-> chosen:", result["params"]["chosen"])
    print("  tuning weeks, default:", {k: dflt_row[k] for k in ("tamper_f1", "tamper_recall", "tamper_precision", "fault_recall", "false_alarms_per_week")})
    print("  tuning weeks, chosen: ", {k: best[k] for k in ("tamper_f1", "tamper_recall", "tamper_precision", "fault_recall", "false_alarms_per_week")})
    print("  held-out with defaults:", result["params"]["held_out_with_defaults"])
    for s in sweep:
        print(f"sweep {s['case']} [{s.get('unit')}] smallest_detected={s.get('smallest_detected')}: " + ", ".join(
            f"{p['mag']}={p['rate']}" + (f" (day {p['rate_daylight']})" if p.get("rate_daylight") is not None else "") for p in s.get("points", [])))
    print("sweep false-positive stretches:", sweep_fp, "| runtime", result["runtime_s"], "s")


if __name__ == "__main__":
    main()
