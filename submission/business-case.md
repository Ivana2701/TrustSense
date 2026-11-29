# TrustSense business case (one page)

**What it is.** A trust layer for the sensors of critical energy infrastructure. Before a reading is allowed to move the risk score, TrustSense checks it against physics, its neighbours and EU Space data, and returns a verdict with the next step in a signed Trust Report. A pilot service first, a subscription product next.

## Customers, in order of accessibility

| # | Customer | Why they care |
|---|---|---|
| 1 | Operators of solar parks and their O&M firms | A silent sensor fault costs yield and equipment; a truck roll for a false alarm costs money. A verdict with a next step says when to go |
| 2 | Grid operators: substations and transformers | An overload hidden by a bad or forged signal becomes an outage |
| 3 | Dam and hydro owners | Few sensors, large consequences; independent confirmation from space |
| 4 | OT security teams (SOC, SIEM users) | A new signal for them: "this feed is not an independent measurement" |
| 5 | Civil protection and municipalities | The regional twin map: flags only where independent sources agree; citizen reports validated before they raise an alarm |
| 6 | Insurers of energy assets | Signed, hash-chained evidence of what the sensors said and whether it could be trusted |

## What they buy

1. **The pilot**: one site, real sensors, 8 to 12 weeks. Result: the trust checks fitted to the site, a list of sensors that cannot be trusted, and the evaluation against the site's own incident log.
2. **The subscription**: continuous verdicts and signed Trust Reports per site, priced by installed capacity.
3. **API and on-premise**: verdicts delivered into SCADA and SIEM tools; an on-premise version for operators who cannot send telemetry outside.

## Evidence from the prototype

On 20 weeks of real 2025 weather with injected faults and manipulations (tuned on weeks 1–5, scored on weeks 6–20): fixed thresholds, a rolling z-score and fusion without verification raised 0 of 9 real faults that were hidden behind a copied feed; TrustSense raised 9 of 9. It alarmed all 26 real faults, caught 94% of 50 manipulations (precision 91%) and gave 0.8 false alarms per week, against 0.47, 20.87 and 1.8 for the baselines. Source: `out/results.json`, 29 Nov 2026. The sensor values are simulated; this is evidence that the method works, not yet evidence from a real plant.

## Proposed pricing (as on slide 8)

Our own proposal for the first customer conversations. It is not based on market data and has not been tested with any buyer.

| Tier | Price | What |
|---|---|---|
| 1 · Public demo + mobile app | Free | Replay a hidden inverter fault. Log signals from the field in the mobile app |
| 2 · Paid pilot | EUR 3,000 once | Eight weeks at one solar park |
| 3 · Site subscription | EUR 6,000 per site per year | Signed alerts for the duty team |

No market size is stated here: we have no figure that we could defend.

## 12-month targets (as on slide 8)

| When | Focus | Target outcome |
|---|---|---|
| Month 1 | Recruit a solar O&M partner | One park grants data access |
| Month 3 | Complete the eight-week pilot | Operator reviews results |
| Month 6 | Test at a second park | First annual contract |
| Month 12 | Complete three paid pilots in total | Two subscribed sites, EUR 12,000 ARR |

We are seeking one Bulgarian solar operator for the first paid pilot.

## Potential customers in Bulgaria (as on slide 9)

Our first choice for a solar pilot is Enery Bulgaria. These are companies we would approach; none has been contacted or has agreed to anything.

| Solar operator | Relevant site or team | Team to approach | Proposed pilot |
|---|---|---|---|
| Enery Bulgaria | Plovdiv monitoring centre and Karadzhalovo field crew | Operations and maintenance | Replay inverter alarms and check them against the crew's work orders |
| Sunterra RE | 9.6 MW solar park in Pleven | Solar asset management | Measure avoidable site visits at a park close in size to our 10 MW demo |
| Tenevo Solar Technologies | 242 MW solar plant at Tenevo | Plant operations | Flag frozen readings as sunlight changes; verify them in the site logs |

After the solar pilots: NEK's Dams & Cascades team monitors 46 dams. We would propose a reservoir trial to compare gauge readings with rainfall and satellite observations of flooding.

## Why now

- **More assets, fewer people on site.** Solar parks and substations are monitored remotely; the dashboard is the only view the operator has.
- **Regulation asks for it.** The NIS2 Directive lists energy among the sectors of high criticality and requires risk-management measures; the Critical Entities Resilience Directive covers the physical side. An operator needs evidence that monitoring data can be trusted.
- **The space data is free and operational.** Copernicus ERA5, CAMS, Sentinel-2 and EMS are open; Galileo OSNMA offers authenticated time and position in the open service.
- **No trained model to build first.** The checks need one day of data per sensor to start, so a pilot can show results in its first week.

## Open questions we do not hide

- **Real sensors.** Everything is shown on simulated sensors. Real telemetry has gaps, drift and maintenance events the simulator does not have.
- **Latency.** The copy check confirms a copied feed about 2 hours after it starts. A faster, causal version is needed for live operation.
- **Ground truth.** In a real plant nobody labels manipulations; the pilot will be scored against the incident log and planted test cases.
- **Access.** Operators are reluctant to send telemetry outside; the on-premise version may have to come earlier than planned.
- **Ownership.** The prototype was written at a hackathon; ownership must be settled among the team (and with any employer) before commercialisation.

## Sources and verification status

| Claim | Status | Source |
|---|---|---|
| Evaluation numbers, the swap example, the scene checks | Read from the pipeline outputs on 29 Nov 2026 | `out/results.json`, `out/reports/`, `out/scene_report.json` |
| Copernicus EMS activation EMSR822, wildfire, July 2025 | Retrieved from the EMS Rapid Mapping API by the pipeline | `out/copernicus/ems_emsr822.json` |
| NIS2 (Directive (EU) 2022/2555) lists energy as a sector of high criticality; CER is Directive (EU) 2022/2557 | **Written from memory; not re-checked against the legal text this weekend.** Check before quoting article or annex numbers | eur-lex.europa.eu |
| Galileo OSNMA provides authentication in the open service | **Written from memory; current service status not checked this weekend** | gsc-europa.eu |
| No product found that reports signal trust separately and uses satellite data as reference | Our impression, not a market search. Do not present as a fact | – |
| Pricing, 12-month targets | Our own proposal, not verified with any buyer | slide 8 |
| Facts about Enery Bulgaria, Sunterra RE, Tenevo Solar Technologies and NEK (sites, sizes, 46 dams) | **Taken from the team's slide; not checked against the companies' own sources by the person who wrote this file** | slide 9 |
