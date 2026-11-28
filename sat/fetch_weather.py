"""Download and cache real weather for the site: ERA5 (via Open-Meteo), CAMS Europe air quality,
and satellite-derived radiation. Run once online; everything downstream reads the cache.

    python sat/fetch_weather.py            # demo week + 20 evaluation weeks
"""
import json
import sys
from datetime import date, timedelta

import pandas as pd

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
from common import COP, DEMO_DAYS, DEMO_START, EVAL_START, EVAL_WEEKS, SITE, get, now_iso, record_hash, write_provenance

SOURCES = {
    "era5": {
        "url": "https://archive-api.open-meteo.com/v1/archive",
        "params": {
            "hourly": "temperature_2m,wind_speed_10m,shortwave_radiation,direct_normal_irradiance,diffuse_radiation,cloud_cover",
            "models": "era5", "wind_speed_unit": "ms",
        },
        "prov": {"service": "Copernicus Climate Change Service (C3S)", "dataset": "ERA5 hourly reanalysis",
                 "via": "Open-Meteo Archive API (no CDS account)"},
    },
    "cams": {
        "url": "https://air-quality-api.open-meteo.com/v1/air-quality",
        "params": {"hourly": "pm2_5,pm10,carbon_monoxide,dust", "domains": "cams_europe"},
        "prov": {"service": "Copernicus Atmosphere Monitoring Service (CAMS)", "dataset": "CAMS European air quality reanalysis/forecast",
                 "via": "Open-Meteo Air Quality API (no ADS account)"},
    },
    "cams_global": {
        "url": "https://air-quality-api.open-meteo.com/v1/air-quality",
        "params": {"hourly": "aerosol_optical_depth", "domains": "cams_global"},
        "prov": {"service": "Copernicus Atmosphere Monitoring Service (CAMS)", "dataset": "CAMS global atmospheric composition",
                 "via": "Open-Meteo Air Quality API (no ADS account)"},
    },
    "satrad": {
        "url": "https://satellite-api.open-meteo.com/v1/archive",
        "params": {"hourly": "shortwave_radiation,direct_normal_irradiance", "models": "eumetsat_lsa_saf_msg"},
        "prov": {"service": "EUMETSAT Meteosat (MSG) surface radiation", "dataset": "LSA SAF MSG downward surface shortwave flux",
                 "via": "Open-Meteo Satellite Radiation API"},
    },
}


def fetch(kind, start, end):
    src = SOURCES[kind]
    params = dict(src["params"], latitude=SITE["lat"], longitude=SITE["lon"], start_date=start, end_date=end, timezone="UTC")
    r = get(src["url"], params)
    d = r.json()
    df = pd.DataFrame(d["hourly"])
    df["time"] = pd.to_datetime(df["time"], utc=True)
    meta = {"request_url": r.url, "grid_lat": d["latitude"], "grid_lon": d["longitude"], "units": d["hourly_units"]}
    return df, meta


def main():
    COP.mkdir(parents=True, exist_ok=True)
    eval_start = date.fromisoformat(EVAL_START)
    eval_end = eval_start + timedelta(weeks=EVAL_WEEKS) - timedelta(days=1)
    demo_start = date.fromisoformat(DEMO_START)
    start = min(eval_start, demo_start).isoformat()
    end = max(eval_end, demo_start + timedelta(days=DEMO_DAYS)).isoformat()
    frames, provs = {}, {}
    for kind in SOURCES:
        df, meta = fetch(kind, start, end)
        path = COP / f"{kind}_{start}_{end}.csv"
        df.to_csv(path, index=False, date_format="%Y-%m-%dT%H:%M:%SZ")
        provs[kind] = write_provenance(path, dict(SOURCES[kind]["prov"], **meta, retrieved_at=now_iso()))
        frames[kind] = df
        print(f"{kind}: {len(df)} hourly rows, nulls={int(df.isna().sum().sum())} -> {path.name}")

    # one merged hourly table used by the simulator and the checks
    w = frames["era5"].rename(columns={"temperature_2m": "t_air", "wind_speed_10m": "wind", "shortwave_radiation": "ghi",
                                       "direct_normal_irradiance": "dni", "diffuse_radiation": "dhi", "cloud_cover": "cloud"})
    c = frames["cams"].rename(columns={"pm2_5": "pm25", "carbon_monoxide": "co"})
    c = c.merge(frames["cams_global"].rename(columns={"aerosol_optical_depth": "aod"}), on="time", how="left")
    s = frames["satrad"].rename(columns={"shortwave_radiation": "sat_ghi", "direct_normal_irradiance": "sat_dni"})
    m = w.merge(c, on="time", how="left").merge(s, on="time", how="left")
    path = COP / "weather_hourly.csv"
    m.to_csv(path, index=False, date_format="%Y-%m-%dT%H:%M:%SZ")
    write_provenance(path, {"service": "merged", "dataset": "ERA5 + CAMS + satellite radiation", "via": "sat/fetch_weather.py",
                            "inputs": {k: v["sha256"] for k, v in provs.items()}})

    # Signal JSON for the demo week so Copernicus records share the sensor format
    d0 = pd.Timestamp(DEMO_START, tz="UTC")
    demo = m[(m.time >= d0) & (m.time < d0 + pd.Timedelta(days=DEMO_DAYS))]
    spec = [("t_air", "era5", "air_temperature", "degC", 0.8), ("wind", "era5", "wind_speed", "m/s", 1.0),
            ("ghi", "era5", "global_horizontal_irradiance", "W/m2", 40.0), ("sat_ghi", "satrad", "global_horizontal_irradiance", "W/m2", 30.0),
            ("pm25", "cams", "pm2_5", "ug/m3", 3.0), ("aod", "cams_global", "aerosol_optical_depth", "1", 0.05)]
    n = 0
    with open(COP / "signals_copernicus.jsonl", "w") as f:
        for col, kind, quantity, unit, unc in spec:
            p = provs[kind]
            for t, v in zip(demo.time, demo[col]):
                if pd.isna(v):
                    continue
                rec = {"source": kind, "simulated": False, "site": SITE["name"], "sensor_id": f"{kind.upper()}-{col}", "quantity": quantity,
                       "time": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "lat": p["grid_lat"], "lon": p["grid_lon"], "value": float(v), "unit": unit,
                       "uncertainty": unc,
                       "provenance": {"service": p["service"], "dataset": p["dataset"], "via": p["via"], "request": p["request_url"],
                                      "retrieved_at": p["retrieved_at"], "file_sha256": p["sha256"]}}
                rec["sha256"] = record_hash(rec)
                f.write(json.dumps(rec) + "\n")
                n += 1
    print(f"signals_copernicus.jsonl: {n} records; merged table {len(m)} rows {start}..{end}")
    print(m[(m.time >= d0)].head(30)[["time", "t_air", "ghi", "sat_ghi", "pm25", "aod"]].describe().round(2).to_string())


if __name__ == "__main__":
    main()
