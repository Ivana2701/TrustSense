#!/usr/bin/env bash
# TrustSense: rebuild the whole demo from the caches with one command.
#   ./run_all.sh            offline, from out/copernicus/
#   ./run_all.sh --fetch    re-download the real data first (needs internet)
#   ./run_all.sh --serve    also start the web app on http://localhost:8000
set -euo pipefail
cd "$(dirname "$0")"
PY=.venv/bin/python
if [ ! -x "$PY" ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi
for arg in "$@"; do
  if [ "$arg" = "--fetch" ]; then
    echo "== 1/6 real data: ERA5, CAMS, satellite radiation, Landsat, Sentinel-2, CDSE, EMS, TLE"
    $PY sat/fetch_weather.py
    $PY sat/fetch_scenes.py
  fi
done
if [ ! -f out/copernicus/weather_hourly.csv ]; then
  echo "No cache in out/copernicus/. Run once online: ./run_all.sh --fetch" >&2
  exit 1
fi
echo "== 2/6 simulator on real weather";            $PY mock/pv_mock.py --start 2025-07-20
echo "== 3/6 satellite scene checks (T5, T4)";      $PY trust/scene.py
echo "== 4/6 evaluation: 4 methods x 20 weeks";     $PY eval/score.py
echo "== 5/6 checks, risk, signed reports, export"; $PY build_dashboard.py
echo "== 6/6 ledger";                               $PY trust/ledger.py verify
echo
echo "Done. Open the app:  cd web && python3 -m http.server 8000   ->  http://localhost:8000"
for arg in "$@"; do
  if [ "$arg" = "--serve" ]; then cd web && exec python3 -m http.server 8000; fi
done
