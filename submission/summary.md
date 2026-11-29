# TrustSense

**Trust the sensor before you trust the alarm.** A trust layer for the sensors of critical energy infrastructure, cross-examined against EU Space data.
12th CASSINI Hackathon, Bulgarian hub · Challenge #1: Cybersecurity for space-based strategic enablers

*Data honesty: the park's sensor values, the citizen reports and the Galileo OSNMA authentication are simulated and labelled so on every record and every screen. The weather, the satellite scenes, the catalogue records, the Copernicus EMS activation and the orbits are real.*

## The problem

SCADA and monitoring dashboards of solar parks, substations and dams take every sensor reading as the truth and compute risk directly on it. A frozen value, a shifted clock, wrong units or a feed replaced by a copy of a neighbouring sensor all look like a healthy asset: the alarm that should fire stays silent. The cause can be a broken sensor, or an attacker who controls the sensor network and hides a real fault or sabotage. The usual methods (fixed thresholds, z-scores, sensor fusion) have no notion of trust: to them a forged feed is a normal signal.

## The solution

TrustSense puts a trust layer between the sensors and the risk. Every reading is questioned four ways before it may move the risk score:

| # | Check | What it asks | Catches |
|---|---|---|---|
| 1 | Provenance | Hash and ed25519 signature of every record and file; gaps and duplicates; is the sensor's clock in phase with the sun? | shifted clock, swapped or patched satellite scene |
| 2 | Liveness | Does the value still move while irradiance changes? | frozen sensor |
| 3 | Physics | First-order thermal model learned on day one; impossible jumps; range and units; pyranometer against the pvlib clear-sky limit | injected jump, wrong units |
| 4 | Agreement | A neighbour that tracks too closely is a copy; the met mast against ERA5 and satellite radiation | copied feed |

Risk is then computed from four parts: Anomaly, Quality, Confirmation by independent sources, and Stability over 200 Monte Carlo runs. The output is a verdict, OK / WATCH / INSPECT / ACT, always with the next step for the operator, in a signed Trust Report written to a hash-chained ledger.

**The rule: an untrusted signal cannot lower the risk.** The last trusted anomaly is held until someone inspects on site. A smooth, physically possible deviation is not distrust: it is a trusted alarm. No trained ML is used, only physical models that can be explained.

## What we showed this weekend

The demo week is 20–27 July 2025 in the Struma valley, when the wildfire mapped by Copernicus EMS (activation EMSR822) burned 9 km from our simulated 10 MW park. On 23 July inverter INV-07 starts to overheat (82 °C). At 10:30 UTC its feed is replaced by a copy of INV-06. A plain dashboard goes back to OK with risk 0.00. TrustSense catches the copy (it tracks INV-06 within 0.06 K step to step; normal for this pair is 0.45 K), marks the feed untrusted and holds the verdict at INSPECT with risk 0.80: "inspect on site, do not rely on this sensor".

Scored against ground truth on 20 weeks of real 2025 weather with randomly injected faults and manipulations. Thresholds were tuned on weeks 1–5; the numbers are from weeks 6–20:

| Method | Real faults alarmed | Hidden faults still raised | False alarms / week | Manipulations caught |
|---|---|---|---|---|
| Fixed thresholds | 35% (9 of 26) | 0 of 9 | 0.47 | – |
| Rolling z-score | 73% (19 of 26) | 0 of 9 | 20.87 | – |
| Fusion without verification | 89% (23 of 26) | 0 of 9 | 1.8 | – |
| **TrustSense** | **100% (26 of 26)** | **9 of 9** | **0.8** | **94% of 50** (precision 91%) |

Smallest manipulation caught, from a sweep of 600 trials: a clock shift of 60 minutes, a copied feed with up to 0.1 K of added noise, an injected jump of 5 K, a 6-hour freeze, a 1 K patch in a thermal scene. The satellite data is checked too: a Landsat 8 surface-temperature scene with a +10 K patch of 600 × 600 m over the park fails its hash and shows a rectangular step; the scene of 19 July presented under the name of 27 July fails its hash, does not fit ERA5 and lacks the fire that Sentinel-2 shows.

Limits we state: the checks were revised once after a first look at weeks 6–20, so the test is not fully blind; 3 of 50 manipulations were missed; live, a copied feed would be confirmed about 2 hours after it starts; nothing is yet proven on real sensors.

## Link with the theme and challenge #1

The challenge asks for services that use European space data "to validate signals, identify anomalies using Earth observation data, and help improve cybersecurity across Europe". TrustSense validates the signals of critical infrastructure with space data. Satellites are witnesses outside the plant's network: an attacker who owns the sensors cannot edit what Sentinel and Landsat saw. And the space data itself is validated before it is used. The regional twin map and the citizen reports also serve challenge #2 (crisis response and civil resilience): fire and flood flags around Gabrovo are raised only where independent sources agree.

## Use of EU space data

Copernicus is the independent witness, in five roles. **Physics reference:** C3S ERA5 (air temperature, wind, radiation, cloud, rain) drives the simulator and is the reference of the physics and agreement checks, with EUMETSAT LSA SAF radiation as a second source. **Smoke:** CAMS PM2.5, CO and aerosol optical depth at the park. **Fire, drought, water:** Sentinel-2 L2A gives active fire in SWIR, burned area by dNBR (540 ha) and NDMI, NDVI, ΔNDWI for the Gabrovo twin map, on Copernicus DEM relief. **Ground truth:** Copernicus EMS activation EMSR822 and GloFAS river discharge. **Provenance trail:** Sentinel-3 SLSTR catalogue records and checksums from the Copernicus Data Space Ecosystem (the products were not downloaded). **Galileo OSNMA** authenticated time and position is the planned root of the provenance check; in the prototype it is simulated.

Stated plainly: ERA5, CAMS and GloFAS were read through Open-Meteo and Sentinel-2 through public mirrors (Planetary Computer, Earth Search), without accounts or keys; the thermal scene is Landsat 8/9 (USGS/NASA), not an EU mission. Every downloaded file has a provenance record and a ledger entry.

## Innovation

- **Trust is a separate axis from risk.** The verdict (OK to ACT) and the trust state (trusted, suspect, untrusted) are computed and shown separately.
- **An untrusted signal cannot lower the risk.** This is what keeps a hidden fault visible: 9 of 9 against 0 of 9 for the three baselines.
- **It does not silence real alarms.** A physically plausible rise is a trusted alarm; all 26 real faults were alarmed.
- **Explainable and auditable.** No trained ML; every Trust Report gives its reason in words and is signed; changing one byte of a tracked file fails `ledger.py verify`. Satellite scenes pass the same checks.

## Customers, business model, plan

Buyers, in order of accessibility: operators of solar parks and their O&M firms; grid operators (substations); dam and hydro owners; OT security teams; civil protection and municipalities; insurers. They buy **a pilot** on one site with real sensors, then **a subscription** per site priced by installed capacity, then **an API and an on-premise version** for SCADA vendors and SIEM. Prices are hypotheses to be tested in the first pilot (see `business-case.md`).

Plan: year 1, a pilot with real sensors, Galileo OSNMA time and a REST API; years 2–3, SCADA and SIEM integration, first paying sites, substations and dams (EGMS InSAR, piezometers); years 4–5, the regional twin map for civil protection, integrators and insurers across the EU.

## Team

[TBD: Name Surname, Technical lead] · [TBD: Name Surname, Business lead] · [TBD: Name Surname, EO / domain lead]

*Contains modified Copernicus Sentinel data 2025–2026 and Copernicus Climate Change, Atmosphere Monitoring and Emergency Management Service information. All code was written during the hackathon. Tools: Python (numpy, pandas, scipy, pvlib, rasterio, cryptography), three.js, satellite.js.*
