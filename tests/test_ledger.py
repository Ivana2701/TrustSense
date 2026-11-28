"""Ledger tests. Run: .venv/bin/python tests/test_ledger.py  (temp dirs only)."""
import json
import pathlib
import stat
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from trust.ledger import GENESIS, Ledger, main  # noqa: E402


def make(tmp):
    tmp = pathlib.Path(tmp)
    files = []
    for i in range(3):
        p = tmp / f"data_{i}.csv"
        p.write_text(f"time,value\n2025-07-23T10:00:00Z,{40 + i}\n")
        files.append(p)
    led = Ledger(tmp / "ledger")
    led.reset()
    for p in files:
        led.add_file(p)
    led.add_record("note", "run", {"seed": 7})
    led.add_file(files[0], kind="scene", meta={"product": "LC08"})
    return led, files


def lines(led):
    return led.path.read_text().splitlines()


def test_chain_verifies():
    with tempfile.TemporaryDirectory() as tmp:
        led, _ = make(tmp)
        res = led.verify()
        assert res["ok"] and res["errors"] == [], res
        assert res["entries"] == 5
        es = led.entries()
        assert es[0]["prev"] == GENESIS and [e["seq"] for e in es] == [0, 1, 2, 3, 4]
        assert all(es[i]["prev"] == es[i - 1]["entry_hash"] for i in range(1, 5))
        assert res["head"] == es[-1]["entry_hash"] and len(res["public_key"]) == 64
        assert stat.S_IMODE(led.private_path.stat().st_mode) == 0o600
        assert led.summary() == {"entries": 5, "head": res["head"], "public_key": res["public_key"], "verified": True}
        assert main(["--dir", str(led.dir), "verify"]) == 0
        # a second instance reuses the same key
        assert Ledger(led.dir).public_key == res["public_key"]


def test_edited_file_fails_and_is_named():
    with tempfile.TemporaryDirectory() as tmp:
        led, files = make(tmp)
        files[1].write_text(files[1].read_text().replace("41", "14"))
        res = led.verify()
        assert not res["ok"]
        assert len(res["errors"]) == 1 and "data_1.csv" in res["errors"][0] and "changed" in res["errors"][0], res
        assert led.verify(check_files=False)["ok"]
        assert main(["--dir", str(led.dir), "verify"]) == 1
        files[2].unlink()
        assert any("missing" in e and "data_2.csv" in e for e in led.verify()["errors"])


def test_edited_ledger_line_fails():
    with tempfile.TemporaryDirectory() as tmp:
        led, _ = make(tmp)
        ls = lines(led)
        e = json.loads(ls[1])
        e["sha256"] = "f" * 64
        ls[1] = json.dumps(e, sort_keys=True)
        led.path.write_text("\n".join(ls) + "\n")
        res = led.verify(check_files=False)
        assert not res["ok"] and any("modified" in x for x in res["errors"]), res


def test_recomputed_hash_without_key_fails():
    """An attacker who rewrites an entry and recomputes its hash still cannot sign it."""
    from trust.ledger import _entry_hash
    with tempfile.TemporaryDirectory() as tmp:
        led, _ = make(tmp)
        ls = lines(led)
        e = json.loads(ls[4])  # last entry, so no later prev link exposes it
        e["sha256"] = "a" * 64
        e["entry_hash"] = _entry_hash(e)
        ls[4] = json.dumps(e, sort_keys=True)
        led.path.write_text("\n".join(ls) + "\n")
        res = led.verify(check_files=False)
        assert not res["ok"] and any("signature" in x for x in res["errors"]), res


def test_deleted_middle_entry_fails():
    with tempfile.TemporaryDirectory() as tmp:
        led, _ = make(tmp)
        ls = lines(led)
        del ls[2]
        led.path.write_text("\n".join(ls) + "\n")
        res = led.verify(check_files=False)
        assert not res["ok"] and any("chain broken" in x for x in res["errors"]), res


def test_forged_signature_fails():
    with tempfile.TemporaryDirectory() as tmp:
        led, _ = make(tmp)
        other = Ledger(pathlib.Path(tmp) / "attacker")
        ls = lines(led)
        e = json.loads(ls[3])
        e["signature"] = other._sign(e["entry_hash"])  # valid signature, wrong key
        ls[3] = json.dumps(e, sort_keys=True)
        led.path.write_text("\n".join(ls) + "\n")
        res = led.verify(check_files=False)
        assert not res["ok"] and len(res["errors"]) == 1 and "signature" in res["errors"][0], res


def test_report_round_trip():
    with tempfile.TemporaryDirectory() as tmp:
        led, _ = make(tmp)
        report = {"sensor": "INV-07", "time": "2025-07-23T12:00:00Z", "verdict": "INSPECT", "A": 0.82, "Q": 0.4, "C": 0.33, "S": 0.97}
        signed = led.sign_report(report)
        assert "signature" not in report  # input is not mutated
        assert signed["public_key"] == led.public_key and len(signed["signature"]) == 128
        last = led.entries()[-1]
        assert last["kind"] == "report" and signed["ledger_hash"] == last["entry_hash"] and last["name"] == "INV-07@2025-07-23T12:00:00Z"
        assert led.verify_report(signed)
        assert led.verify()["ok"]
        assert led.verify_report(json.loads(json.dumps(signed)))  # survives a JSON round trip
        assert not led.verify_report(dict(signed, verdict="OK"))
        assert not led.verify_report(dict(signed, A=0.1))
        assert not led.verify_report(report)
        other = Ledger(pathlib.Path(tmp) / "attacker")
        assert not led.verify_report(other.sign_report(dict(report, verdict="OK")))
        # re-signing an already signed report gives a verifiable report again
        assert led.verify_report(led.sign_report(signed))


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
        print("ok  ", t.__name__)
    print(f"{len(tests)} tests passed")
