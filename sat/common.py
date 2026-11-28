"""Shared helpers: site definition, paths, hashing, cached HTTP."""
import hashlib
import json
import pathlib
import time
from datetime import datetime, timezone

import requests

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
COP = OUT / "copernicus"
WEB_IMG = ROOT / "web" / "data" / "img"

SITE = {
    "name": "Struma Valley PV (simulated park)",
    "label": "simulated park",
    "lat": 41.585,
    "lon": 23.215,
    "capacity_mw": 10,
}
DEMO_START = "2025-07-20"
DEMO_DAYS = 7
STEP_MIN = 10
EVAL_START = "2025-06-02"
EVAL_WEEKS = 20
UA = {"User-Agent": "TrustSense-hackathon/0.1"}


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def record_hash(rec: dict) -> str:
    """sha256 over every field of a Signal JSON record except the hash itself."""
    return sha256_bytes(canonical({k: v for k, v in rec.items() if k != "sha256"}))


def get(url, params=None, tries=4, timeout=90, **kw):
    last = None
    for i in range(tries):
        try:
            r = requests.get(url, params=params, timeout=timeout, headers=UA, **kw)
            if r.status_code == 200:
                return r
            last = RuntimeError(f"HTTP {r.status_code} for {r.url[:200]}: {r.text[:200]}")
        except requests.RequestException as e:  # network hiccup: retry
            last = e
        time.sleep(2 + 3 * i)
    raise last


def write_provenance(path: pathlib.Path, prov: dict):
    """Sidecar <file>.prov.json with source trail and file hash."""
    prov = dict(prov, file=path.name, sha256=sha256_file(path), retrieved_at=prov.get("retrieved_at") or now_iso())
    path.with_suffix(path.suffix + ".prov.json").write_text(json.dumps(prov, indent=2))
    return prov
