# TrustSense

Trust checks for infrastructure sensors, cross-examined against EU Space data. A sensor that has been tampered
with cannot lower the risk: TrustSense holds the last trusted anomaly and tells the operator what to do next.

**Sensor values in this demo are simulated** (`simulated: true` on every record). The weather, satellite scenes
and catalogue records they are checked against are real.

## Run

```bash
./run_all.sh            # rebuild everything offline from out/copernicus/
./run_all.sh --fetch    # re-download the real data first (internet, no accounts or keys)
cd web && python3 -m http.server 8000     # http://localhost:8000  (landing)  /dashboard.html
```

## What is real

| Data | Source | Used for |
| --- | --- | --- |
| ERA5 air temperature, wind, radiation, cloud | C3S ERA5 via Open-Meteo Archive API | drives the simulator; reference for checks 3 and 4 |
| PM2.5, CO, dust, aerosol optical depth | CAMS Europe / CAMS global via Open-Meteo | smoke near the park |
| Surface solar radiation | EUMETSAT LSA SAF (MSG) via Open-Meteo | second, independent radiation source |
| Landsat 8/9 surface temperature, 19.07 and 27.07.2025 | USGS C2 L2 via Microsoft Planetary Computer | thermal scene; T5 patch and T4 swap |
| Sentinel-2 L2A, 21.07 / 26.07 / 28.07.2025 | Copernicus via Planetary Computer | SWIR fire view, dNBR burned area |
| Sentinel-3 SLSTR LST catalogue records | Copernicus Data Space Ecosystem OData | provenance trail (id, checksums) |
| EMSR822 activation | Copernicus EMS Rapid Mapping API | ground truth for the fire |
| Orbits of Sentinel, Landsat, Galileo | CelesTrak TLEs | 3D globe |

Every downloaded file has a `<file>.prov.json` sidecar (service, dataset, request, retrieval time, sha256) and an
entry in the hash-chained, ed25519-signed ledger (`out/ledger/`).

## Pipeline

```text
sat/fetch_weather.py   real weather            -> out/copernicus/
sat/fetch_scenes.py    real scenes, catalogue  -> out/copernicus/, web/data/img/
mock/pv_mock.py        simulated park on real weather, 6 injected cases -> out/mock/signals.jsonl, ground_truth.json
trust/checks.py        4 trust checks          -> findings, per-record scores and reasons
trust/scene.py         scene checks (hash, physics, agreement), T5/T4 -> out/scene_report.json
trust/risk.py          A, Q, C, S (200 Monte Carlo runs), verdict table -> out/verdicts.jsonl, out/reports/
trust/ledger.py        sha256 chain + ed25519; `python trust/ledger.py verify`
eval/score.py          4 methods x 20 weeks of real weather + magnitude sweep -> out/results.json
build_dashboard.py     everything              -> web/data/dashboard_data.js
```

## The four checks

1. **Provenance**: record and file hashes, missing or duplicated timestamps, clock offset measured against the sun.
2. **Liveness**: a value that stops moving while irradiance changes.
3. **Physics**: `T = T_air + k * lowpass(G) + b` learned on day one; thermally impossible jumps; range and units;
   pyranometer against the pvlib clear-sky limit.
4. **Agreement**: a neighbour that tracks too closely is a copy; the park's met mast against ERA5 and satellite radiation.

A smooth, physically possible deviation is not distrust. It is a trusted alarm.

## Models

No trained ML. Per-sensor first-order thermal regression fitted on the first day, pvlib Ineichen clear-sky,
dNBR burned-area mapping, Monte Carlo stability over the stated measurement uncertainty.

## Demo check

`python trust/ledger.py verify` passes; change any tracked file (for example one byte of `out/verdicts.jsonl`)
and it fails naming the file.
