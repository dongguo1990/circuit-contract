import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def part(device="CD1H473KC9BER1E000", value="10nF", footprint="CAP-TH"):
    return A.Part(designator="C2", device=device, value=value, footprint=footprint)


def lock(expect):
    return Lock(
        id="L-1", type="identity", strength="hard",
        anchor=Anchor(human_ref="C2", stable=StableIds(), fingerprint={"kind": "part", "device": "CD1H473KC9BER1E000"}),
        expect=expect, provenance={"how": "selection"},
    )


def snap(p):
    return A.Snapshot(parts=[p], nets={}, pcb=None)


class IdentityDetailTest(unittest.TestCase):
    def test_value_only_detail_says_value_and_scope(self):
        r = judge.evaluate(lock({"value": "10nF", "device": "X", "constrain": ["value"]}), snap(part(value="10nF")))
        self.assertEqual(r.status, judge.PASS)
        self.assertIn("约束 value 一致", r.detail)
        self.assertIn("参数值 10nF", r.detail)
        self.assertIn("未约束 device", r.detail)

    def test_full_detail_lists_checked_fields(self):
        r = judge.evaluate(lock({"device": "CD1H473KC9BER1E000", "value": "10nF"}), snap(part(value="10nF")))
        self.assertEqual(r.status, judge.PASS)
        self.assertIn("型号 CD1H473KC9BER1E000", r.detail)
        self.assertIn("参数值 10nF", r.detail)


if __name__ == "__main__":
    unittest.main()
