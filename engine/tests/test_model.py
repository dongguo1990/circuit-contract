import json
import tempfile
import unittest
from pathlib import Path

from cc import model

PROJECT = {"uuid": "3aa5bbb2-test", "name": "demo"}


def minimal(**lock_overrides):
    lock = {
        "id": "L-001",
        "type": "identity",
        "strength": "hard",
        "anchor": {
            "humanRef": "U1",
            "fingerprint": {"kind": "part", "device": "LDO-3V3"},
        },
        "expect": {"supplierId": "C111567"},
        "provenance": {"how": "selection", "by": "user"},
    }
    lock.update(lock_overrides)
    return {"schema": model.SCHEMA_ID, "project": PROJECT, "locks": [lock]}


class ModelTest(unittest.TestCase):
    def test_valid(self) -> None:
        self.assertEqual(model.validate(minimal()), [])

    def test_bad_schema(self) -> None:
        data = minimal()
        data["schema"] = "circuit-contract/contract@0.2"
        issues = model.validate(data)
        self.assertTrue(any("schema" in i.path for i in issues))

    def test_unknown_top_level(self) -> None:
        data = minimal()
        data["extra"] = 1
        issues = model.validate(data)
        self.assertTrue(any("$.extra" in i.path for i in issues))

    def test_duplicate_ids(self) -> None:
        data = minimal()
        data["locks"].append(json.loads(json.dumps(data["locks"][0])))
        issues = model.validate(data)
        self.assertTrue(any("重复" in i.message for i in issues))

    def test_unknown_type(self) -> None:
        issues = model.validate(minimal(type="no-such-type"))
        self.assertTrue(any("未注册" in i.message for i in issues))

    def test_missing_expect_field(self) -> None:
        data = minimal(type="decoupling", expect={"maxDistanceMm": 3})
        issues = model.validate(data)
        self.assertTrue(any("minCaps" in i.message for i in issues))

    def test_bad_provenance(self) -> None:
        issues = model.validate(minimal(provenance={"how": "telepathy"}))
        self.assertTrue(any("provenance" in i.path for i in issues))

    def test_waiver_must_reference_lock(self) -> None:
        data = minimal()
        data["waivers"] = [{"lock": "L-999", "reason": "临时", "by": "u", "at": "2026-12-06T00:00:00Z"}]
        issues = model.validate(data)
        self.assertTrue(any("不存在的 lock" in i.message for i in issues))

    def test_net_fingerprint_needs_two_endpoints(self) -> None:
        data = minimal(anchor={
            "humanRef": "VCC",
            "fingerprint": {"kind": "net", "endpoints": [["U1", "1"]]},
        })
        issues = model.validate(data)
        self.assertTrue(any("endpoints" in i.path for i in issues))

    def test_unknown_anchor_field(self) -> None:
        data = minimal(anchor={
            "humanRef": "U1",
            "style": "x",
            "fingerprint": {"kind": "part", "device": "LDO-3V3"},
        })
        issues = model.validate(data)
        self.assertTrue(any("style" in i.path for i in issues))

    def test_load_yaml_roundtrip(self) -> None:
        text = """
schema: circuit-contract/contract@0.3
project:
  uuid: 3aa5bbb2-test
locks:
  - id: L-001
    type: presence
    strength: hard
    anchor:
      humanRef: C5
      fingerprint: {kind: part, device: CAP-0603, value: 100nF}
    expect: {must: true}
    provenance: {how: selection, by: tester}
"""
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "c.yaml"
            path.write_text(text, encoding="utf-8")
            contract, issues = model.load(path)
        self.assertEqual(issues, [])
        self.assertIsNotNone(contract)
        assert contract is not None
        self.assertEqual(len(contract.locks), 1)
        self.assertEqual(contract.locks[0].anchor.human_ref, "C5")
        self.assertEqual(contract.locks[0].anchor.fingerprint["value"], "100nF")


if __name__ == "__main__":
    unittest.main()
