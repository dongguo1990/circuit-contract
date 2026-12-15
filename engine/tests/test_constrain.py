import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def part(device="CD1H473KC9BER1E000", value="47nF", footprint="CAP-TH", raw=None):
    return A.Part(designator="C1", device=device, value=value, footprint=footprint, raw=raw or {"supplierId": "C263197"})


def lock(expect, strength="hard"):
    return Lock(
        id="L-1", type="identity", strength=strength,
        anchor=Anchor(human_ref="C1", stable=StableIds(), fingerprint={"kind": "part", "device": "CD1H473KC9BER1E000"}),
        expect=expect,
        provenance={"how": "selection"},
    )


def snap(p):
    return A.Snapshot(parts=[p], nets={}, pcb=None)


class ConstrainTest(unittest.TestCase):
    def test_value_only_ignores_device_change(self):
        r = judge.evaluate(
            lock({"value": "47nF", "device": "CD1H473KC9BER1E000", "constrain": ["value"]}),
            snap(part(device="OTHER-PART", value="47nF")),
        )
        self.assertEqual(r.status, judge.PASS)
        self.assertIn("约束 value 一致", r.detail)

    def test_value_only_still_catches_value_change(self):
        r = judge.evaluate(
            lock({"value": "47nF", "constrain": ["value"]}),
            snap(part(value="42nF")),
        )
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("47nF", r.detail)

    def test_no_constrain_keeps_full_comparison(self):
        r = judge.evaluate(
            lock({"device": "CD1H473KC9BER1E000", "value": "47nF"}),
            snap(part(device="OTHER-PART", value="47nF")),
        )
        self.assertEqual(r.status, judge.FAIL)

    def test_supplier_only(self):
        r = judge.evaluate(
            lock({"supplierId": "C263197", "constrain": ["supplierId"]}),
            snap(part(value="42nF", raw={"supplierId": "C999999"})),
        )
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("料号", r.detail)


if __name__ == "__main__":
    unittest.main()
