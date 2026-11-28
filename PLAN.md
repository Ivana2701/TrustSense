# TrustSense · План за изпълнение (версия от сб 28.11.2026, 21:45)

Строи се от нулата в тази папка. Продуктът (табло, landing, отчети) е на английски; планът е на български.
Краен срок: работещо демо в неделя сутринта. Всичко по-долу се пуска с `./run_all.sh` и после върви без интернет.

## 1. Решения от grill-а

| Тема | Решение |
| --- | --- |
| Код | Всичко наново; симулаторът се пише пак със същите 6 случая (T1, T6, T7, J1, F1, C1) |
| „Истински данни" | Реално време и реални сцени от безплатни API-та без акаунт (списъкът е в т. 2). Сензорите на парка остават симулирани и носят `simulated: true` и надпис „simulated sensor data" |
| Модели | Без обучение. Признати физични модели: `pvlib` (позиция на слънцето, ясно небе), линейна термична регресия, dNBR за изгоряла площ |
| ERA5 | През Open-Meteo, записано честно в `provenance.via`. Ако екипът направи акаунт в CDS/ADS, кешът се подменя |
| Landing | Three.js: глобус с реални орбити → приближаване към парка → 3D парк, оцветен от истинските вердикти. Резервна статична картинка при `prefers-reduced-motion` |
| Хостинг | localhost (`python -m http.server`), статичен сайт без билд; по-късно Vercel |
| Език | Английски за продукта |

Приети по подразбиране (кажи, ако някое не е така):
- Мястото на „симулирания парк": долината на Струма между Струмяни и Сандански, 41.585 N, 23.215 E (задача 7 на R2 не е дошла).
- Landsat се връща от „Next" в „Строим": има реална сцена LC08 от 27.07.2025 с 1 % облаци. Sentinel-3 SLSTR остава като следа в каталога на CDSE (ID и контролна сума), без сваляне, защото свалянето иска акаунт.
- Galileo: реални орбити (TLE от CelesTrak) в 3D глобуса; OSNMA за подписано време остава „Next".
- Демо седмица 20–27.07.2025, стъпка 10 мин, 15 сензора → 15 120 записа.

## 2. Източници на реални данни (всички без ключ)

| Данни | Услуга | За какво |
| --- | --- | --- |
| ERA5: въздух, вятър, облъчване, облачност | Open-Meteo Archive (`models=era5`) | време за симулатора; проверка 4 |
| CAMS Europe: PM2.5, AOD, CO, прах | Open-Meteo Air Quality (`domains=cams_europe`) | „има ли дим около парка" |
| Сателитно облъчване (EUMETSAT/MSG) | Open-Meteo Satellite Radiation | втори независим източник за пиранометъра |
| Landsat 8/9 C2 L2 Surface Temperature | Microsoft Planetary Computer STAC + COG | термална сцена; T5 кръпка +10 K; T4 подменен слой |
| Sentinel-2 L2A (B12, B8A, B04) 21.07 и 26.07 | Planetary Computer STAC + COG | SWIR кадър на пожара; dNBR и изгоряла площ |
| Sentinel-3 SLSTR LST: метаданни | CDSE OData каталог | следа: име, Id, MD5/BLAKE3 |
| EMSR822 | Copernicus EMS Rapid Mapping API | истина за пожара: дата, зони, продукти |
| TLE: Sentinel, Landsat, Galileo | CelesTrak | орбити в 3D глобуса |
| Blue Marble | NASA GIBS WMS | текстура на глобуса |

Всеки свален файл влиза в `out/copernicus/` с `provenance` (услуга, набор, заявка, час на сваляне) и sha256 в ledger-а.

## 3. Архитектура и файлове

```text
sat/fetch_weather.py   ERA5 + CAMS + сателитно облъчване → out/copernicus/*.csv, signals_*.jsonl
sat/fetch_scenes.py    Landsat ST, Sentinel-2 SWIR + dNBR, следа S3 в CDSE, EMSR822, TLE, Blue Marble
mock/pv_mock.py        симулатор: --weather --start --days --seed --inject → Signal JSON + ground_truth.json
trust/checks.py        4-те проверки (сензори + сцена) → out/verdicts.jsonl
trust/risk.py          A, Q, C, S (200 повторения), вердикт по правила → out/reports/*.json
trust/ledger.py        sha256, верига от хешове, ed25519; `verify`
eval/score.py          4 метода × 20 седмици + размах → out/results.json
build_dashboard.py     всичко → web/data/dashboard_data.js + web/data/img/*
web/index.html         landing (Three.js)
web/dashboard.html     табло
run_all.sh             всичко отначало с една команда
```

**Signal JSON:** `source, simulated, site, sensor_id, quantity, time, lat, lon, value, unit, uncertainty, sha256` (+ `provenance` за Copernicus).

**Сензори (15):** INV-01…INV-10 температура; TR-01 температура; TR-01 товар; MET-01 въздух, облъчване, вятър.

**Случаи в демо седмицата:**

| Код | Какво | Кога (UTC) | Очакван резултат |
| --- | --- | --- | --- |
| F1 | истинска повреда: INV-07 прегрява постепенно | 23.07 08:00 → 24.07 | аларма, сигналът е trusted |
| T6 | INV-07 копира INV-06 и крие F1 | 23.07 10:30 → 24.07 | untrusted; рискът остава INSPECT |
| T7 | INV-03 замръзва за 6 ч | 22.07 09:00–15:00 | untrusted (проверка 2) |
| J1 | INV-05 скок +25 K | 24.07 11:00–11:40 | untrusted (проверка 3) |
| T1 | часовникът на TR-01 е изместен с 3 ч | 25.07 цял ден | untrusted (проверка 1) |
| C1 | истинско претоварване на трансформатора | 26.07 10:00–14:00 | аларма ACT, сигналът е trusted |
| T5 | кръпка +10 K в сцената от Landsat | сцена 27.07 | хешът не съвпада + пространствена аномалия |
| T4 | подменен слой (сцената от 19.07 под името на 27.07) | сцена | хешът не съвпада |
| T3 | грешни единици (K вместо °C) | само в размаха | untrusted (обхват/единици) |

**Проверки:**
1. Произход: sha256 на запис и файл; липсващи и двойни часове; закъснение спрямо слънцето (крос-корелация на дневната крива с облъчването от ERA5/pvlib).
2. Жив ли е: ≥ 40 мин една и съща стойност (4 поредни записа), докато облъчването се мени.
3. Физика: T = T въздух + k × G(със закъснение) + b, k и b от първия ден; невъзможна скорост на промяна; обхват и единици. Плавно, физически възможно отклонение е аларма, а не недоверие.
4. Съгласие: двойка сензори с почти нулева разлика (копие; виновен е този със скока в остатъка); MET-01 срещу ERA5 и сателитното облъчване; CAMS и Sentinel-2 за дим и изгоряло.

**Риск:** A (аномалия спрямо собствената норма), Q (чистота = среден резултат от проверките), C (дял независими потвърждения), S (дял от 200 повторения с шум по `uncertainty` със същия вердикт). Недоверен сигнал не сваля риска: държи се последната доверена аномалия. Вердикт OK / WATCH / INSPECT / ACT от таблица с правила, със следваща стъпка. „Обикновеното табло" смята същото върху суровите стойности.

**Оценка:** 20 седмици (02.06–19.10.2025) реално време, случайни вкарани случаи със seed; праговете се настройват на първите 5 седмици, числата са от останалите 15. Методи: B0 (фиксиран праг), B1 (z-score), сливане без проверка, TrustSense. Размах по големина за T1, T3, T4, T5, T6, T7.

## 4. Договор за данните на уеб частта

`web/data/dashboard_data.js` задава `window.TS_DATA`:

```text
meta      {site{name,lat,lon,label}, start, end, step_min, generated_at, sources[{name,service,dataset,via,retrieved_at,sha256}]}
times     [ISO UTC] × 1008
weather   {t_air[], ghi[], wind[], pm25[], aod[], sat_ghi[]}
sensors   [{id, kind: inverter|transformer|met, quantity, unit, x, y, values[], expected[],
            trust[] (0 trusted, 1 suspect, 2 untrusted), risk[], naive_risk[],
            verdict[] (0 OK, 1 WATCH, 2 INSPECT, 3 ACT), naive_verdict[]}]
events    [{id, type: tamper|fault, sensor, start, end, title, detected, first_detected, check, reason}]
alarms    [{time, sensor, verdict, trust, title, reason, next_step}]
reports   {"<sensor>@<time>": {A,Q,C,S,risk,verdict,naive_verdict,next_step,checks[{name,score,reason}],signature,ledger_hash}}
scene     {landsat{id,datetime,png,tampered_png,sha256,tampered_sha256,bounds,min_c,max_c,check{}},
           s2{fire_png,pre_png,dnbr_png,burned_ha,ids[]}, s3{name,id,checksum}, ems{code,name,activationTime,url}}
results   {weeks, methods[{id,name,tamper_recall,tamper_precision,fault_recall,false_alarms_per_week,hidden_faults_caught}],
           sweep[{case,unit,smallest_detected,points[{mag,rate}]}]}
ledger    {entries, head, public_key, verified}
orbits    [{name, group, tle1, tle2}]
```

Допълнения към договора след сглобяването: идентификаторите са по един на канал (`TR-01-LOAD`, `MET-01-AIR`, `MET-01-GHI`, `MET-01-WIND`); `alarms` и `reports` носят вердикта и доверието като текст; всеки сензор има и масиви `A`, `Q`, `C`, `S`; има `findings`, `moments`, `next_steps`, `ledger.tail`; `scene` следва `out/scene_report.json` (по четири проверки на сцена в `checks_genuine`, `checks_t5`, `checks_t4`); `results` следва `out/results.json`.

## 5. Уеб: landing и табло

- Една дизайн система: IBM Carbon v11 (тема Gray 100), CSS променливи по токените на Carbon, шрифтове IBM Plex Sans и Plex Mono (вградени локално), икони от `@carbon/icons`, 2x мрежа с 16 колони, контраст по WCAG AA, управление от клавиатура, `prefers-reduced-motion`.
- **Landing (`index.html`)**: герой с 3D глобус (Blue Marble, атмосфера, реални орбити на Sentinel/Landsat/Galileo от TLE) → при скрол камерата слиза към Югозападна България → 3D парк с инвертори, оцветени по вердикт от `TS_DATA` → секции Problem, 4 checks, Results (числа от `results`), EU Space, бутон към таблото. Постоянен надпис „simulated sensor data".
- **Табло (`dashboard.html`)**: карта на парка, списък с аларми, Trust Report, графика сигнал срещу очаквано, плъзгач по време с пускане, превключвател „Plain dashboard", панел за сцената от Landsat (оригинал срещу подправена), `ledger verify`, клавиши за трите момента на демото (подмяната, замръзването, скокът).
- Three.js е вграден в `web/vendor/`, без CDN.

## 6. Паралелни потоци и контролни точки

Работата е разделена така, че потоците да не пипат едни и същи файлове; срещат се само през договорите (Signal JSON, `out/scene_report.json`, API-то на ledger-а, `TS_DATA`).

| Поток | Агент | Файлове (само негови) | Зависи от | Изход |
| --- | --- | --- | --- | --- |
| A · Данни | главен | `sat/` | — | `out/copernicus/` (готово) |
| B · Сензорна верига | главен | `mock/`, `trust/checks.py`, `trust/risk.py` | A | `out/signals.jsonl`, `out/verdicts.jsonl`, `out/reports/` |
| C · Оценка | агент, след като API-то на B е готово | `eval/` | B | `out/results.json` |
| D · Сцена | агент | `trust/scene.py`, `out/scene/` | A | `out/scene_report.json`, картинки на Landsat и Sentinel-2 |
| E · Ledger | агент | `trust/ledger.py`, `tests/test_ledger.py` | — | верига от хешове, ed25519, `verify` |
| F · Уеб | агент | `web/` без `web/data/dashboard_data.js` | договора `TS_DATA` (с примерни данни) | landing и табло |
| G · Сглобяване | главен | `build_dashboard.py`, `run_all.sh`, README | B, C, D, E, F | демо с една команда |

Контролни точки:

| # | Готово, когато |
| --- | --- |
| 1 | кешът е в `out/copernicus/` и се чете без интернет (готово) |
| 2 | 15 120 записа и `ground_truth.json` с 6-те случая |
| 3 | T1, T6, T7, J1 са хванати; F1 и C1 са trusted аларми; сцената T5 пада |
| 4 | INV-07 на 23.07 е INSPECT, а обикновеното табло показва OK; `ledger verify` минава и пада след промяна |
| 5 | `out/results.json` с числа за 4 метода и размаха |
| 6 | `dashboard_data.js` по договора; 70-секундното демо върви на localhost без интернет |
| 7 | чист старт с `./run_all.sh` |

Ако изоставаме, режем в този ред: размаха за T3/T4 → 20 седмици стават 5 → превъртането става три застинали момента → секциите на landing под 3D сцената. Никога не режем 4-те проверки, оценката срещу ground truth и надписа „simulated".

## 7. За тестето (намерено при пробите)

- **Sentinel-2 показва 14 ха изгоряло на 26.07 в 09:20 UTC и 594 ха на 28.07** в прозореца 24 × 24 км; Landsat 8 от 27.07 показва активния фронт (до 83 °C). Пожарът започва около 25–26.07, не на 23.07.
- **EMSR822 е активиран на 26.07.2025 20:04 и описва пожари, съобщени на 26 юли** край Струмяни. Датата „23 юли" на слайда Report трябва да се свери; в демото 23.07 е денят на подмяната на INV-07, не на пожара.
- Чипът за ERA5 трябва да казва „ERA5 via Open-Meteo", докато няма акаунт в CDS.
- „Sentinel-3 SLSTR" е само следа в каталога; термалната сцена в демото е Landsat 8.
