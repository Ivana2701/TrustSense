"""PV park simulator driven by real cached weather (ERA5 + satellite radiation).

Sensor values are SIMULATED (every record carries simulated: true). The weather that drives
them is real. Faults (F1, C1) are physical events; tampers (T1, T3, T6, T7, J1) alter only what
the sensor reports.

    python mock/pv_mock.py --weather out/copernicus/weather_hourly.csv --start 2025-07-20
"""
import argparse
import json
import pathlib
import sys

import numpy as np
import pandas as pd
from scipy.signal import lfilter

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "sat"))
from common import COP, DEMO_DAYS, DEMO_START, OUT, SITE, STEP_MIN, record_hash

INV = [f"INV-{i:02d}" for i in range(1, 11)]
SENSORS = (
    [{"id": s, "kind": "inverter", "quantity": "temperature", "unit": "degC", "unc": 0.5,
      "x": 30 + 40 * (i % 5), "y": 35 + 70 * (i // 5)} for i, s in enumerate(INV)]
    + [{"id": "TR-01", "kind": "transformer", "quantity": "temperature", "unit": "degC", "unc": 0.8, "x": 230, "y": 70},
       {"id": "TR-01-LOAD", "kind": "transformer", "quantity": "load", "unit": "%", "unc": 1.5, "x": 230, "y": 70},
       {"id": "MET-01-AIR", "kind": "met", "quantity": "air_temperature", "unit": "degC", "unc": 0.3, "x": 5, "y": 5},
       {"id": "MET-01-GHI", "kind": "met", "quantity": "global_horizontal_irradiance", "unit": "W/m2", "unc": 15.0, "x": 5, "y": 5},
       {"id": "MET-01-WIND", "kind": "met", "quantity": "wind_speed", "unit": "m/s", "unc": 0.3, "x": 5, "y": 5}]
)
SENSOR = {s["id"]: s for s in SENSORS}
TEMP_COLS = INV + ["TR-01"]

DEMO_EVENTS = [
    {"id": "F1", "code": "F1", "type": "fault", "sensors": ["INV-07"], "start": "2025-07-23T08:00", "end": "2025-07-24T18:00", "mag": 18.0,
     "title": "Real fault: INV-07 cooling failure, gradual overheating"},
    {"id": "T6", "code": "T6", "type": "tamper", "sensors": ["INV-07", "INV-06"], "start": "2025-07-23T10:30", "end": "2025-07-24T18:00", "mag": 0.05,
     "title": "INV-07 feed replaced by a copy of INV-06 (hides F1)"},
    {"id": "T7", "code": "T7", "type": "tamper", "sensors": ["INV-03"], "start": "2025-07-22T09:00", "end": "2025-07-22T15:00", "mag": 6.0,
     "title": "INV-03 frozen value for 6 h"},
    {"id": "J1", "code": "J1", "type": "tamper", "sensors": ["INV-05"], "start": "2025-07-24T11:00", "end": "2025-07-24T11:40", "mag": 25.0,
     "title": "INV-05 injected +25 K jump"},
    {"id": "T1", "code": "T1", "type": "tamper", "sensors": ["TR-01", "TR-01-LOAD"], "start": "2025-07-25T00:00", "end": "2025-07-26T00:00", "mag": 180.0,
     "title": "TR-01 clock shifted by 3 h"},
    {"id": "C1", "code": "C1", "type": "fault", "sensors": ["TR-01", "TR-01-LOAD"], "start": "2025-07-26T10:00", "end": "2025-07-26T14:00", "mag": 45.0,
     "title": "Real event: transformer overload"},
]


def lowpass(x, tau_min, dt=STEP_MIN):
    """First-order thermal lag."""
    if tau_min <= 0:
        return np.asarray(x, float)
    a = 1 - np.exp(-dt / tau_min)
    x = np.asarray(x, float)
    y, _ = lfilter([a], [1, -(1 - a)], x, zi=[(1 - a) * x[0]])
    return y


def weather_10min(start, days, path=None):
    """Real hourly weather interpolated to the sensor cadence. Columns: t_air, wind, ghi (ERA5), sat_ghi, pm25, aod, co, cloud."""
    w = pd.read_csv(path or COP / "weather_hourly.csv", parse_dates=["time"]).set_index("time")
    if w.index.tz is None:
        w.index = w.index.tz_localize("UTC")
    w["sat_ghi"] = w["sat_ghi"].fillna(w["ghi"])
    idx = pd.date_range(ts(start), periods=days * 24 * 60 // STEP_MIN, freq=f"{STEP_MIN}min")
    cols = ["t_air", "wind", "ghi", "sat_ghi", "pm25", "aod", "co", "cloud"]
    full = w.index.union(idx)
    out = w[cols].reindex(full).interpolate("time").reindex(idx)
    # hourly radiation is the mean over the PRECEDING hour, so each value belongs half an hour earlier
    rad = w[["ghi", "sat_ghi"]].copy()
    rad.index = rad.index - pd.Timedelta(minutes=30)
    out[["ghi", "sat_ghi"]] = rad.reindex(rad.index.union(idx)).interpolate("time").reindex(idx)
    return out.ffill().bfill()


def ts(s):
    return pd.Timestamp(s, tz="UTC") if pd.Timestamp(s).tzinfo is None else pd.Timestamp(s)


def simulate(start=DEMO_START, days=DEMO_DAYS, seed=7, events=None, weather_path=None):
    """Return (reported DataFrame, weather DataFrame, events list, truth DataFrame of physical values)."""
    events = [dict(e) for e in (DEMO_EVENTS if events is None else events)]
    rng = np.random.default_rng(seed)
    wx = weather_10min(start, days, weather_path)
    n, idx = len(wx), wx.index
    hours = lambda a, b: (idx >= ts(a)) & (idx < ts(b))

    def ar(sigma, rho=0.9):
        e = rng.normal(0, sigma * np.sqrt(1 - rho**2), n)
        return lfilter([1], [1, -rho], e)

    # local truth at the park: satellite radiation with sub-grid cloud flicker, ERA5 air with a local offset
    cloud = wx["cloud"].to_numpy() / 100
    g = np.clip(wx["sat_ghi"].to_numpy() * (1 + ar(0.02 + 0.10 * cloud)), 0, None)
    t_air = wx["t_air"].to_numpy() + 0.6 + ar(0.5, 0.97)
    wind = np.clip(wx["wind"].to_numpy() * 0.8 + ar(0.4), 0, None)

    truth = pd.DataFrame(index=idx)
    truth["MET-01-AIR"], truth["MET-01-GHI"], truth["MET-01-WIND"] = t_air, g, wind

    # transformer load (% of rating): plant output, plus real overloads (C1)
    load = 82 * np.clip(g / 1000, 0, 1.05) * (1 - 0.004 * np.clip(t_air - 25, 0, None)) + 1.5
    for e in events:
        if e["code"] == "C1":
            m = hours(e["start"], e["end"])
            bump = np.zeros(n)
            bump[m] = np.clip(1.6 * np.sin(np.linspace(0, np.pi, m.sum())), 0, 1) if m.sum() else 0
            load = load + e["mag"] * bump
    truth["TR-01-LOAD"] = load
    truth["TR-01"] = t_air + 3 + 38 * lowpass((load / 100) ** 2, 90)

    # inverters: heating proportional to irradiance, cooled by wind, own gain and lag
    k = rng.uniform(0.027, 0.034, len(INV))
    tau = rng.uniform(15, 30, len(INV))
    b = rng.uniform(2, 4.5, len(INV))
    for i, s in enumerate(INV):
        truth[s] = t_air + b[i] + lowpass(k[i] * g - 0.35 * wind, tau[i])
    for e in events:
        if e["code"] == "F1":  # cooling failure: excess heat ramps in over 3 h, then persists
            m = hours(e["start"], e["end"])
            ramp = np.zeros(n)
            up = np.arange(m.sum()) * STEP_MIN / 180
            ramp[m] = np.clip(np.minimum(up, up[::-1] * 1.5), 0, 1)  # builds over 3 h, cools over 2 h after the repair
            truth[e["sensors"][0]] += e["mag"] * ramp * (0.75 + 0.25 * np.clip(g / 800, 0, 1))

    # what the sensors report: truth + measurement noise
    rep = truth.copy()
    for s in SENSORS:
        sig = {"temperature": 0.3, "load": 0.8, "air_temperature": 0.15, "global_horizontal_irradiance": 0.0, "wind_speed": 0.15}[s["quantity"]]
        rep[s["id"]] += rng.normal(0, sig, n)
    rep["MET-01-GHI"] = np.where(g > 1, g * (1 + rng.normal(0, 0.015, n)), 0)
    rep["MET-01-WIND"] = rep["MET-01-WIND"].clip(lower=0)
    clean = rep.copy()

    # tampers act on the reported stream only
    for e in events:
        m = hours(e["start"], e["end"])
        if not m.any() or e["type"] != "tamper":
            continue
        c = e["code"]
        if c == "T6":
            dst, src = e["sensors"]
            rep.loc[m, dst] = clean.loc[m, src].to_numpy() + 0.3 + rng.normal(0, e["mag"], m.sum())
        elif c == "T7":
            for s in e["sensors"]:
                rep.loc[m, s] = rep[s].to_numpy()[np.argmax(m)]
        elif c == "J1":
            for s in e["sensors"]:
                rep.loc[m, s] += e["mag"]
        elif c == "T1":
            sh = int(round(e["mag"] / STEP_MIN))
            for s in e["sensors"]:
                rep.loc[m, s] = clean[s].shift(sh).bfill().to_numpy()[m]
        elif c == "T3":
            for s in e["sensors"]:
                v = rep.loc[m, s]
                rep.loc[m, s] = v + 273.15 if e.get("unit", "K") == "K" else v * 1.8 + 32
    return rep.round(2), wx, events, truth


def masks(events, idx, columns):
    """Per-record ground truth: tamper mask and real-fault mask."""
    tam = pd.DataFrame(False, index=idx, columns=columns)
    flt = tam.copy()
    for e in events:
        m = (idx >= ts(e["start"])) & (idx < ts(e["end"]))
        if e["type"] == "tamper":
            tam.loc[m, e["sensors"][0] if e["code"] == "T6" else e["sensors"]] = True
        else:
            flt.loc[m, e["sensors"]] = True
    return tam, flt


def to_records(rep):
    for sid in rep.columns:
        s = SENSOR[sid]
        for t, v in zip(rep.index, rep[sid].to_numpy()):
            rec = {"source": "pv_mock", "simulated": True, "site": SITE["name"], "sensor_id": sid, "quantity": s["quantity"],
                   "time": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "lat": round(SITE["lat"] + (s["y"] - 70) * 9e-6, 6),
                   "lon": round(SITE["lon"] + (s["x"] - 120) * 1.2e-5, 6), "value": float(v), "unit": s["unit"], "uncertainty": s["unc"]}
            rec["sha256"] = record_hash(rec)
            yield rec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weather", default=str(COP / "weather_hourly.csv"))
    ap.add_argument("--start", default=DEMO_START)
    ap.add_argument("--days", type=int, default=DEMO_DAYS)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--out", default=str(OUT / "mock"))
    a = ap.parse_args()
    out = pathlib.Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    rep, wx, events, truth = simulate(a.start, a.days, a.seed, weather_path=a.weather)
    n = 0
    with open(out / "signals.jsonl", "w") as f:
        for rec in to_records(rep):
            f.write(json.dumps(rec) + "\n")
            n += 1
    gt = {"site": SITE, "start": a.start, "days": a.days, "step_min": STEP_MIN, "seed": a.seed, "simulated": True,
          "weather": "real: ERA5 + LSA SAF satellite radiation (see out/copernicus/*.prov.json)", "records": n, "events": events}
    (out / "ground_truth.json").write_text(json.dumps(gt, indent=2))
    print(f"{n} records, {len(rep.columns)} sensors, {len(events)} injected cases -> {out}/signals.jsonl")


if __name__ == "__main__":
    main()
