"""Risk from verified signals: A (anomaly), Q (signal quality), C (independent confirmation), S (stability).

Only trusted signals move the risk. An untrusted signal cannot lower it: the last trusted anomaly is held.
The "plain dashboard" (naive_*) computes the same anomaly on the raw values with no trust checks.

    python trust/risk.py              # demo week -> out/verdicts.jsonl, out/reports/*.json
"""
import json
import pathlib
import sys

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "trust"))
import checks as ck  # noqa: E402
from checks import CHECKS, OK_REASON, OUT, reasons_at, runs  # noqa: E402
from pv_mock import INV, SENSOR, TEMP_COLS  # noqa: E402

VERDICTS = ["OK", "WATCH", "INSPECT", "ACT"]
TRUST = ["trusted", "suspect", "untrusted"]
ASSET_COLS = TEMP_COLS + ["TR-01-LOAD"]
RULES = {"z0": 3.0, "z_span": 5.0, "watch": 0.15, "inspect": 0.5, "act": 0.8, "act_c": 0.66, "mc": 200}
NEXT = {
    (0, False): "No action.",
    (1, False): "Keep watching; re-evaluate on the next scan.",
    (2, False): "Send a technician to inspect within 24 h.",
    (3, False): "Reduce load or isolate the unit and dispatch a crew now.",
    (1, True): "Feed is untrusted and there was no anomaly before it failed: check the sensor and its telemetry path.",
    (2, True): "Feed is untrusted and either was abnormal when last trusted or has been replaced by a copy: inspect on site, do not rely on this sensor.",
}


def anomaly(z):
    return np.clip((z - RULES["z0"]) / RULES["z_span"], 0, 1)


def verdict_trusted(A, C):
    v = np.zeros(A.shape, np.int8)
    v[A >= RULES["watch"]] = 1
    v[A >= RULES["inspect"]] = 2
    v[(A >= RULES["act"]) & (C >= RULES["act_c"])] = 3
    return v


def corroboration(z, z_ref, cols):
    """C: share of independent references under which the anomaly holds.
    1 model driven by the park met mast; 2 model driven by ERA5 + satellite radiation; 3 peers (inverters) or the
    transformer's own load/temperature pair."""
    C = pd.DataFrame(0.0, index=z.index, columns=cols)
    parts = {}
    zi = z[INV]
    for c in cols:
        a = (z[c] > 3).to_numpy()
        b = (z_ref[c] > 3).to_numpy()
        if c in INV:
            peers = zi.drop(columns=c).median(axis=1)
            d = ((z[c] - peers) > 3).to_numpy()
        elif c == "TR-01":
            d = (z["TR-01-LOAD"] > 3).rolling(18, min_periods=1).max().to_numpy() > 0  # heat follows load within 3 h
        else:
            d = (z["TR-01"] > 2).rolling(18, min_periods=1).max().shift(-12).ffill().to_numpy() > 0
        C[c] = (a.astype(float) + b + d) / 3
        parts[c] = (a, b, d)
    return C, parts


def compute(rep, res, mc=0, seed=1):
    cols = [c for c in rep.columns if c in ASSET_COLS]
    zs = res["z"].rolling(3, min_periods=1).median()
    zr = res["z_ref"].rolling(3, min_periods=1).median()
    trust = res["trust"]
    A = pd.DataFrame(0.0, index=rep.index, columns=rep.columns)
    A[cols] = anomaly(zs[cols].to_numpy())
    C, parts = corroboration(zs, zr, cols)
    C = C.reindex(columns=rep.columns, fill_value=0.0)
    Q = sum(res["score"][ch] for ch in CHECKS) / len(CHECKS)

    untr = trust.to_numpy() == 2
    # last trusted anomaly, held while the feed is untrusted
    A_hold = A.where(~untr).rolling(6, min_periods=1).max().ffill().fillna(0.0)
    C_raw = C
    C = C.where(~untr).rolling(6, min_periods=1).max().ffill().fillna(0.0).where(untr, C)  # same hold for the confirmation count
    v_tr = verdict_trusted(A.to_numpy(), C_raw.to_numpy())
    v_un = np.where(A_hold.to_numpy() >= RULES["inspect"], 2, 1).astype(np.int8)
    for f in res["findings"]:  # a copied feed is active concealment: someone has to look at the unit
        if f["code"] == "COPY":
            v_un[f["i0"]:f["i1"], rep.columns.get_loc(f["sensor"])] = 2
    verdict = np.where(untr, v_un, v_tr)
    verdict = np.where((trust.to_numpy() == 1) & (verdict < 1), 1, verdict)
    risk = np.where(untr, np.maximum(0.35, 0.8 * A_hold.to_numpy()), A.to_numpy() * (0.6 + 0.4 * C.to_numpy()))
    naive_v = v_tr
    naive_risk = A.to_numpy() * (0.6 + 0.4 * C_raw.to_numpy())

    S = pd.DataFrame(1.0, index=rep.index, columns=rep.columns)
    if mc:
        rng = np.random.default_rng(seed)
        for c in cols:
            eps = rng.normal(0, SENSOR[c]["unc"] / res["sigma"][c], (len(rep), mc))
            a, b, d = parts[c]
            zc, zrc = zs[c].to_numpy()[:, None] + eps, zr[c].to_numpy()[:, None] + eps
            Am = anomaly(zc)
            Cm = ((zc > 3).astype(float) + (zrc > 3) + d[:, None]) / 3
            vm = verdict_trusted(Am, Cm)
            hold = A_hold[c].to_numpy()[:, None] + eps * 0 + rng.normal(0, SENSOR[c]["unc"] / res["sigma"][c] / RULES["z_span"], (len(rep), mc))
            vu = np.where(hold >= RULES["inspect"], 2, 1)
            u = untr[:, rep.columns.get_loc(c)][:, None]
            vm = np.where(u, vu, vm)
            S[c] = (vm == verdict[:, rep.columns.get_loc(c)][:, None]).mean(axis=1)

    def df(a, dtype=float):
        return pd.DataFrame(a, index=rep.index, columns=rep.columns).astype(dtype)

    return {"A": A, "A_hold": A_hold, "C": C, "Q": Q, "S": S, "risk": df(risk), "verdict": df(verdict, np.int8),
            "naive_risk": df(naive_risk), "naive_verdict": df(naive_v, np.int8), "z": zs}


def report(rep, res, rk, sensor, i):
    t = rep.index[i]
    tr = int(res["trust"][sensor].iloc[i])
    v = int(rk["verdict"][sensor].iloc[i])
    rs = reasons_at(res["findings"], sensor, i)
    checks = [{"name": ch, "score": float(res["score"][ch][sensor].iloc[i]), "reason": rs[ch] or OK_REASON[ch]} for ch in CHECKS]
    return {
        "id": f"{sensor}@{t.strftime('%Y-%m-%dT%H:%MZ')}", "sensor": sensor, "time": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "simulated_sensor_data": True,
        "value": float(rep[sensor].iloc[i]), "expected": round(float(res["expected"][sensor].iloc[i]), 2), "unit": SENSOR[sensor]["unit"],
        "trust": TRUST[tr], "A": round(float(rk["A_hold"][sensor].iloc[i] if tr == 2 else rk["A"][sensor].iloc[i]), 3),
        "A_source": "held from the last trusted reading" if tr == 2 else "current reading",
        "Q": round(float(rk["Q"][sensor].iloc[i]), 3), "C": round(float(rk["C"][sensor].iloc[i]), 3), "S": round(float(rk["S"][sensor].iloc[i]), 3),
        "risk": round(float(rk["risk"][sensor].iloc[i]), 3), "verdict": VERDICTS[v], "naive_verdict": VERDICTS[int(rk["naive_verdict"][sensor].iloc[i])],
        "naive_risk": round(float(rk["naive_risk"][sensor].iloc[i]), 3), "next_step": NEXT[(v, tr == 2)], "checks": checks,
        "model": res["models"].get(sensor), "monte_carlo_runs": RULES["mc"],
    }


def alarms(rep, res, rk):
    """Episodes worth an operator's attention: verdict >= INSPECT, plus every untrusted stretch."""
    out = []
    for c in rep.columns:
        v, tr = rk["verdict"][c].to_numpy(), res["trust"][c].to_numpy()
        hot = pd.Series((v >= 2) | (tr == 2)).rolling(7, center=True, min_periods=1).max().to_numpy() > 0  # bridge 30-min gaps
        for a, b in runs(hot):
            seg = slice(a, b)
            if not ((v[seg] >= 2) | (tr[seg] == 2)).any():
                continue
            a = a + int(np.argmax((v[seg] >= 2) | (tr[seg] == 2)))
            tmax = int(tr[a:b].max())
            # an episode that turns untrusted is reported in its untrusted state: that is what the operator must act on
            i = a + int(np.argmax(tr[a:b] == 2)) + 6 if tmax == 2 else a + int(np.argmax(v[a:b]))
            i = min(i, b - 1) if tr[min(i, b - 1)] == tmax or tmax != 2 else a + int(np.argmax(tr[a:b] == 2))
            vmax = int(v[i])
            b = a + int(np.flatnonzero((v[a:b] >= 2) | (tr[a:b] == 2))[-1]) + 1
            rs = [f["reason"] for f in res["findings"] if f["sensor"] == c and f["i0"] < b and f["i1"] > a and f["level"] == 2]
            if tmax == 2:
                title = f"{c}: feed untrusted" + (" while an anomaly was in progress" if vmax >= 2 else "")
                reason = rs[0] if rs else "trust check failed"
            else:
                peak = float(rk["z"][c].iloc[a:b].max())
                title = f"{c}: {'overload / overheating' if c.startswith('TR') else 'overheating'} confirmed by trusted signals"
                reason = f"{peak:.0f} sigma above its own norm; holds against {int(round(float(rk['C'][c].iloc[a:b].max()) * 3))} of 3 independent references"
            out.append({"time": rep.index[a].strftime("%Y-%m-%dT%H:%M:%SZ"), "end": rep.index[min(b, len(rep) - 1)].strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "sensor": c, "verdict": VERDICTS[vmax], "trust": TRUST[tmax], "title": title, "reason": reason,
                        "next_step": NEXT[(vmax, tmax == 2)], "report": f"{c}@{rep.index[i].strftime('%Y-%m-%dT%H:%MZ')}", "i": int(i)})
    return sorted(out, key=lambda x: x["time"])


def write_verdicts(rep, res, rk, src, dst):
    n = 0
    with open(src) as f, open(dst, "w") as g:
        pos = {t: i for i, t in enumerate(rep.index.strftime("%Y-%m-%dT%H:%M:%SZ"))}
        fmap = {}
        for fd in res["findings"]:
            fmap.setdefault(fd["sensor"], []).append(fd)
        for line in f:
            rec = json.loads(line)
            s, i = rec["sensor_id"], pos[rec["time"]]
            chk = {ch: {"score": float(res["score"][ch][s].iat[i]), "reason": ""} for ch in CHECKS}
            for fd in fmap.get(s, []):
                if fd["i0"] <= i < fd["i1"]:
                    chk[fd["check"]]["reason"] = fd["reason"]
            v = int(rk["verdict"][s].iat[i])
            rec.update({"verdict": TRUST[int(res["trust"][s].iat[i])], "checks": chk, "alarm": VERDICTS[v],
                        "risk": round(float(rk["risk"][s].iat[i]), 3)})
            g.write(json.dumps(rec) + "\n")
            n += 1
    return n


def main():
    rep, wx, res = ck.main()
    rk = compute(rep, res, mc=RULES["mc"])
    n = write_verdicts(rep, res, rk, OUT / "mock" / "signals.jsonl", OUT / "verdicts.jsonl")
    al = alarms(rep, res, rk)
    (OUT / "reports").mkdir(exist_ok=True)
    key = rep.index.get_indexer([pd.Timestamp("2025-07-23T12:00Z")])[0]
    reports = {r["id"]: r for r in [report(rep, res, rk, "INV-07", key)] + [report(rep, res, rk, a["sensor"], a["i"]) for a in al]}
    for rid, r in reports.items():
        (OUT / "reports" / (rid.replace("@", "_").replace(":", "") + ".json")).write_text(json.dumps(r, indent=2))
    print(f"\n{n} verdict records, {len(al)} alarm episodes, {len(reports)} trust reports")
    for a in al:
        print(f"  {a['time'][5:16]} -> {a['end'][5:16]} {a['sensor']:11s} {a['verdict']:8s} {a['trust']:10s} {a['title']}")
    k = reports[f"INV-07@2025-07-23T12:00Z"]
    print(f"\nINV-07 @ 23.07 12:00  TrustSense: {k['verdict']} ({k['trust']})  plain dashboard: {k['naive_verdict']}  A={k['A']} Q={k['Q']} C={k['C']} S={k['S']}")
    vd = rk["verdict"]
    print("verdict share per level (asset sensors):", {VERDICTS[i]: round(float((vd[ASSET_COLS] == i).mean().mean()), 4) for i in range(4)})
    return rep, wx, res, rk, al, reports


if __name__ == "__main__":
    main()
