"""Assemble everything the web app shows into web/data/dashboard_data.js (window.TS_DATA).

Runs the checks and risk for the demo week, registers every input and output in the hash-chained
ledger, signs the trust reports, and exports. Works offline from the caches.
"""
import json
import pathlib
import sys

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "trust"))
sys.path.insert(0, str(ROOT / "sat"))
import risk as rk_mod  # noqa: E402
from common import COP, OUT, SITE, STEP_MIN, now_iso  # noqa: E402
from ledger import Ledger  # noqa: E402
from pv_mock import SENSORS, ts  # noqa: E402
from risk import ASSET_COLS, TRUST, VERDICTS  # noqa: E402

WEB_DATA = ROOT / "web" / "data"
FMT = "%Y-%m-%dT%H:%M:%SZ"


def r(a, nd=2):
    return [None if not np.isfinite(x) else round(float(x), nd) for x in np.asarray(a, float)]


def load_json(path, default=None):
    return json.loads(path.read_text()) if path.exists() else default


def main():
    rep, wx, res, rk, alarms, reports = rk_mod.main()
    idx = rep.index
    gt = load_json(OUT / "mock" / "ground_truth.json")

    # ---- ledger: every input, the signal file, the verdicts, then the signed reports ------------------------
    led = Ledger()
    led.reset()
    for p in sorted(COP.glob("*")):
        if p.suffix in (".csv", ".tif", ".json", ".jsonl") and not p.name.endswith(".prov.json") and p.name != "scenes.json":
            prov = load_json(p.with_suffix(p.suffix + ".prov.json"), {})
            led.add_file(p, kind="scene" if p.suffix == ".tif" else "file",
                         meta={k: prov[k] for k in ("service", "dataset", "via", "product_id", "retrieved_at") if k in prov})
    for p in (OUT / "mock" / "signals.jsonl", OUT / "mock" / "ground_truth.json", OUT / "verdicts.jsonl"):
        led.add_file(p, meta={"simulated": True} if "mock" in str(p) else {"producer": "trust/checks.py + trust/risk.py"})
    signed = {}
    for rid, rp in reports.items():
        key = f"{rp['sensor']}@{rp['time']}"
        s = led.sign_report(dict(rp, id=key))
        signed[key] = s
        (OUT / "reports" / (rid.replace("@", "_").replace(":", "") + ".json")).write_text(json.dumps(s, indent=2))
    ver = led.verify()
    print(f"ledger: {ver['entries']} entries, verify {'PASS' if ver['ok'] else 'FAIL'}, head {ver['head'][:16]}…")

    # ---- events with what the checks actually found -------------------------------------------------------
    events = []
    for e in gt["events"]:
        a, b = idx.searchsorted(ts(e["start"])), idx.searchsorted(ts(e["end"]))
        s0 = e["sensors"][0]
        ev = {"id": e["id"], "type": e["type"], "sensor": s0, "sensors": e["sensors"], "start": ts(e["start"]).strftime(FMT), "end": ts(e["end"]).strftime(FMT),
              "title": e["title"], "detected": False, "first_detected": None, "check": None, "reason": None}
        if e["type"] == "tamper":
            fl = res["trust"][s0].to_numpy()[a:b] == 2
            fs = [f for f in res["findings"] if f["sensor"] == s0 and f["i0"] < b and f["i1"] > a and f["level"] == 2]
            if fl.mean() >= 0.5 and fs:
                ev.update(detected=True, first_detected=idx[a + int(np.argmax(fl))].strftime(FMT), check=fs[0]["check"], reason=fs[0]["reason"],
                          coverage=round(float(fl.mean()), 3))
        else:
            v, t = rk["verdict"][s0].to_numpy()[a:b], res["trust"][s0].to_numpy()[a:b]
            hit = (v >= 2) & (t == 0)
            if hit.any():
                i = a + int(np.argmax(hit))
                ev.update(detected=True, first_detected=idx[i].strftime(FMT), check="risk",
                          reason=f"trusted alarm {VERDICTS[int(v.max())]}: {float(rk['z'][s0].iloc[a:b].max()):.0f} sigma above its own norm",
                          wrongly_distrusted=bool((t == 2).any() and e["id"] != "F1"))
        events.append(ev)

    sensors = []
    for s in SENSORS:
        c = s["id"]
        sensors.append({"id": c, "kind": s["kind"], "quantity": s["quantity"], "unit": s["unit"], "x": s["x"], "y": s["y"], "asset": c in ASSET_COLS,
                        "values": r(rep[c]), "expected": r(res["expected"][c]), "trust": res["trust"][c].astype(int).tolist(),
                        "risk": r(rk["risk"][c], 3), "naive_risk": r(rk["naive_risk"][c], 3), "verdict": rk["verdict"][c].astype(int).tolist(),
                        "naive_verdict": rk["naive_verdict"][c].astype(int).tolist(),
                        "A": r(rk["A_hold"][c].where(res["trust"][c] == 2, rk["A"][c]), 3), "Q": r(rk["Q"][c], 2), "C": r(rk["C"][c], 2), "S": r(rk["S"][c], 2),
                        "sigma": round(res["sigma"][c], 3), "model": res["models"].get(c)})

    sources = []
    for p in sorted(COP.glob("*.prov.json")):
        pv = json.loads(p.read_text())
        if pv.get("service") == "merged":
            continue
        sources.append({"name": pv["file"], "service": pv.get("service"), "dataset": pv.get("dataset"), "via": pv.get("via"),
                        "product_id": pv.get("product_id"), "retrieved_at": pv.get("retrieved_at"), "sha256": pv.get("sha256")})

    scene = load_json(OUT / "scene_report.json", {})
    results = load_json(OUT / "results.json", {})
    tle = load_json(COP / "tle.json", [])
    gal = [t for t in tle if t["group"] == "Galileo"]
    orbits = [t for t in tle if t["group"] != "Galileo"] + gal[:: max(1, len(gal) // 24)][:24]

    key_i = int(idx.get_indexer([pd.Timestamp("2025-07-23T12:00Z")])[0])
    data = {
        "meta": {"site": SITE, "start": idx[0].strftime(FMT), "end": idx[-1].strftime(FMT), "step_min": STEP_MIN, "generated_at": now_iso(),
                 "simulated_sensor_data": True, "records": int(rep.size), "sources": sources,
                 "disclaimer": "Sensor values are simulated. Weather, satellite scenes and catalogue records are real."},
        "times": list(idx.strftime(FMT)),
        "weather": {k: r(wx[k]) for k in ("t_air", "ghi", "wind", "pm25", "aod", "sat_ghi", "co")} | {"clearsky": r(res["clearsky"], 1)},
        "sensors": sensors,
        "events": events,
        "alarms": [{k: v for k, v in a.items() if k != "i"} | {"report": f"{a['sensor']}@{idx[a['i']].strftime(FMT)}"} for a in alarms],
        "findings": [{k: f[k] for k in ("sensor", "check", "code", "i0", "i1", "reason", "level")} for f in res["findings"]],
        "reports": signed,
        "moments": [{"key": "1", "label": "Swap: INV-07 feed replaced, fault hidden", "sensor": "INV-07", "time": idx[key_i].strftime(FMT), "i": key_i},
                    {"key": "2", "label": "Freeze: INV-03 stuck for 6 h", "sensor": "INV-03", "time": "2025-07-22T12:00:00Z", "i": int(idx.get_indexer([pd.Timestamp("2025-07-22T12:00Z")])[0])},
                    {"key": "3", "label": "Jump: INV-05 +25 K injected", "sensor": "INV-05", "time": "2025-07-24T11:20:00Z", "i": int(idx.get_indexer([pd.Timestamp("2025-07-24T11:20Z")])[0])},
                    {"key": "4", "label": "Clock: TR-01 shifted 3 h", "sensor": "TR-01", "time": "2025-07-25T12:00:00Z", "i": int(idx.get_indexer([pd.Timestamp("2025-07-25T12:00Z")])[0])},
                    {"key": "5", "label": "Real overload: TR-01 (trusted, ACT)", "sensor": "TR-01", "time": "2025-07-26T12:30:00Z", "i": int(idx.get_indexer([pd.Timestamp("2025-07-26T12:30Z")])[0])}],
        "checks_ok_reason": rk_mod.OK_REASON, "verdict_labels": VERDICTS, "trust_labels": TRUST, "next_steps": {f"{k[0]}{'u' if k[1] else 't'}": v for k, v in rk_mod.NEXT.items()},
        "scene": scene, "results": results,
        "ledger": {"entries": ver["entries"], "head": ver["head"], "public_key": ver["public_key"], "verified": ver["ok"],
                   "tail": [{k: e[k] for k in ("seq", "time", "kind", "name", "sha256", "entry_hash")} for e in led.entries()[-12:]]},
        "orbits": orbits,
    }
    WEB_DATA.mkdir(parents=True, exist_ok=True)
    js = "window.TS_DATA = " + json.dumps(data, separators=(",", ":")) + ";\n"
    (WEB_DATA / "dashboard_data.js").write_text(js)
    (OUT / "dashboard_data.json").write_text(json.dumps(data))
    print(f"web/data/dashboard_data.js: {len(js) // 1024} kB; events detected: " + ", ".join(f"{e['id']}={'yes' if e['detected'] else 'NO'}" for e in events))
    print("scene:", "yes" if scene else "MISSING", "| results:", "yes" if results else "MISSING", "| orbits:", len(orbits))


if __name__ == "__main__":
    main()
