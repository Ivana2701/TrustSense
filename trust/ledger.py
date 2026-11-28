"""Append-only, hash-chained, ed25519-signed ledger for files, scenes and Trust Reports.

    python trust/ledger.py verify        # PASS/FAIL, exit code 0/1
    python trust/ledger.py show -n 10
"""
import argparse
import json
import os
import pathlib
import sys

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "sat"))
from common import OUT, ROOT, canonical, now_iso, sha256_bytes, sha256_file  # noqa: E402

GENESIS = "0" * 64
KINDS = ("file", "report", "scene", "note")
UNSIGNED_REPORT_KEYS = ("signature", "ledger_hash")


def _entry_hash(entry: dict) -> str:
    return sha256_bytes(canonical({k: v for k, v in entry.items() if k not in ("entry_hash", "signature")}))


class Ledger:
    def __init__(self, dir=OUT / "ledger"):
        self.dir = pathlib.Path(dir)
        self.path = self.dir / "ledger.jsonl"
        self.private_path = self.dir / "ed25519_private.pem"
        self.public_path = self.dir / "ed25519_public.pem"
        self._key = None

    # ---- keys -------------------------------------------------------------
    def _private(self) -> Ed25519PrivateKey:
        if self._key is None:
            self.dir.mkdir(parents=True, exist_ok=True)
            if self.private_path.exists():
                self._key = serialization.load_pem_private_key(self.private_path.read_bytes(), password=None)
            else:
                self._key = Ed25519PrivateKey.generate()
                fd = os.open(self.private_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                with os.fdopen(fd, "wb") as f:
                    f.write(self._key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                    serialization.NoEncryption()))
                os.chmod(self.private_path, 0o600)
                self.public_path.write_bytes(self._key.public_key().public_bytes(
                    serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
        return self._key

    def _public(self) -> Ed25519PublicKey:
        """Verification uses only the public key file; it never creates keys."""
        if self.public_path.exists():
            return serialization.load_pem_public_key(self.public_path.read_bytes())
        return self._private().public_key()

    @property
    def public_key(self) -> str:
        return self._public().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw).hex()

    def _sign(self, hex_digest: str) -> str:
        return self._private().sign(bytes.fromhex(hex_digest)).hex()

    def _valid(self, hex_digest: str, signature: str) -> bool:
        try:
            self._public().verify(bytes.fromhex(signature), bytes.fromhex(hex_digest))
            return True
        except (InvalidSignature, ValueError, TypeError):
            return False

    # ---- writing ----------------------------------------------------------
    def entries(self) -> list:
        if not self.path.exists():
            return []
        return [json.loads(line) for line in self.path.read_text().splitlines() if line.strip()]

    def reset(self):
        """Start a new empty chain. Keys are kept so the public key stays stable."""
        self.dir.mkdir(parents=True, exist_ok=True)
        self.path.write_text("")

    def _append(self, kind, name, sha256, meta) -> dict:
        if kind not in KINDS:
            raise ValueError(f"unknown ledger kind {kind!r}; expected one of {KINDS}")
        self.dir.mkdir(parents=True, exist_ok=True)
        last = self._last()
        entry = {"seq": last["seq"] + 1 if last else 0, "time": now_iso(), "kind": kind, "name": name, "sha256": sha256,
                 "meta": meta or {}, "prev": last["entry_hash"] if last else GENESIS}
        entry["entry_hash"] = _entry_hash(entry)
        entry["signature"] = self._sign(entry["entry_hash"])
        with open(self.path, "a") as f:
            f.write(json.dumps(entry, sort_keys=True) + "\n")
        return entry

    def _last(self):
        if not self.path.exists():
            return None
        lines = [l for l in self.path.read_text().splitlines() if l.strip()]
        return json.loads(lines[-1]) if lines else None

    def add_file(self, path, kind="file", meta=None) -> dict:
        """Record a file's content hash. Its on-disk hash is re-checked by verify()."""
        p = pathlib.Path(path).resolve()
        try:
            name = p.relative_to(ROOT).as_posix()
        except ValueError:
            name = p.as_posix()
        return self._append(kind, name, sha256_file(p), dict(meta or {}, tracked_file=True))

    def add_record(self, kind, name, payload_dict, meta=None) -> dict:
        return self._append(kind, name, sha256_bytes(canonical(payload_dict)), meta)

    # ---- reports ----------------------------------------------------------
    @staticmethod
    def _report_digest(report: dict) -> str:
        return sha256_bytes(canonical({k: v for k, v in report.items() if k not in UNSIGNED_REPORT_KEYS}))

    def sign_report(self, report: dict) -> dict:
        """Return a copy with public_key, signature (over everything except signature/ledger_hash) and ledger_hash."""
        out = {k: v for k, v in report.items() if k not in UNSIGNED_REPORT_KEYS}
        out["public_key"] = self.public_key if self.public_path.exists() else self._pub_after_create()
        digest = self._report_digest(out)
        out["signature"] = self._sign(digest)
        name = str(out.get("id") or out.get("name") or f"{out.get('sensor', 'report')}@{out.get('time', '')}")
        entry = self._append("report", name, digest, {"signature": out["signature"]})
        out["ledger_hash"] = entry["entry_hash"]
        return out

    def _pub_after_create(self) -> str:
        self._private()
        return self.public_key

    def verify_report(self, report: dict) -> bool:
        if not isinstance(report, dict) or "signature" not in report:
            return False
        if report.get("public_key") != self.public_key:
            return False
        return self._valid(self._report_digest(report), report["signature"])

    # ---- verification -----------------------------------------------------
    def verify(self, check_files=True) -> dict:
        errors, prev, n, head = [], GENESIS, 0, GENESIS
        if not self.path.exists():
            return {"ok": False, "entries": 0, "head": GENESIS, "public_key": None, "errors": [f"ledger not found: {self.path}"]}
        if not self.public_path.exists():
            return {"ok": False, "entries": 0, "head": GENESIS, "public_key": None, "errors": [f"public key not found: {self.public_path}"]}
        for lineno, line in enumerate(self.path.read_text().splitlines(), 1):
            if not line.strip():
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError as ex:
                errors.append(f"line {lineno}: not valid JSON ({ex.msg})")
                n += 1
                continue
            tag = f"entry {e.get('seq')} ({e.get('kind')} {e.get('name')})"
            if e.get("seq") != n:
                errors.append(f"{tag}: sequence gap, expected seq {n} (an entry was removed or reordered)")
            if e.get("prev") != prev:
                errors.append(f"{tag}: chain broken, prev does not match the previous entry hash")
            if _entry_hash(e) != e.get("entry_hash"):
                errors.append(f"{tag}: entry was modified, content does not match entry_hash")
            if not self._valid(str(e.get("entry_hash")), str(e.get("signature"))):
                errors.append(f"{tag}: invalid ed25519 signature")
            if check_files and (e.get("meta") or {}).get("tracked_file"):
                p = pathlib.Path(e["name"])
                p = p if p.is_absolute() else ROOT / p
                if not p.exists():
                    errors.append(f"{tag}: file is missing: {e['name']}")
                elif sha256_file(p) != e.get("sha256"):
                    errors.append(f"{tag}: file changed since it was recorded: {e['name']}")
            prev = head = e.get("entry_hash") or prev
            n += 1
        return {"ok": not errors, "entries": n, "head": head, "public_key": self.public_key, "errors": errors}

    def summary(self) -> dict:
        v = self.verify()
        return {"entries": v["entries"], "head": v["head"], "public_key": v["public_key"], "verified": v["ok"]}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="TrustSense ledger")
    ap.add_argument("--dir", default=str(OUT / "ledger"))
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("verify", help="check chain, signatures and tracked files")
    v.add_argument("--no-files", action="store_true", help="skip re-hashing tracked files")
    s = sub.add_parser("show", help="print the last entries")
    s.add_argument("-n", type=int, default=10)
    args = ap.parse_args(argv)
    led = Ledger(args.dir)
    if args.cmd == "show":
        for e in led.entries()[-args.n:]:
            print(f"{e['seq']:>5}  {e['time']}  {e['kind']:<6} {e['sha256'][:16]}…  {e['name']}")
        return 0
    res = led.verify(check_files=not args.no_files)
    print(f"ledger     {led.path}")
    print(f"entries    {res['entries']}")
    print(f"head       {res['head']}")
    print(f"public key {res['public_key']}")
    for err in res["errors"]:
        print(f"  ✗ {err}")
    print("PASS: chain, signatures and file hashes are intact" if res["ok"] else f"FAIL: {len(res['errors'])} problem(s)")
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
