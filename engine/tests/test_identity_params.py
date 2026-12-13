import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def part(designator="C1", device="CD1H473KC9BER1E000", value=None, params=None):
    return A.Part(designator=designator, device=device, unique_id=None, primitive_id=None,
                  value=value, params=params or {})


def snap(p):
    return A.Snapshot(parts=[p], nets={}, pcb=None)


def lock(expect, strength="hard"):
    return Lock(
        id="L-1", type="identity", strength=strength,
        anchor=Anchor(human_ref="C1", stable=StableIds(), fingerprint={"kind": "part", "device": "CD1H473KC9BER1E000"}),
        expect=expect,
        provenance={"how": "selection"},
    )


class IdentityParamsTest(unittest.TestCase):
    def test_value_match_passes(self):
        r = judge.evaluate(lock({"device": "CD1H473KC9BER1E000", "value": "47nF"}), snap(part(value="47nF")))
        self.assertEqual(r.status, judge.PASS)

    def test_value_drift_fails(self):
        r = judge.evaluate(lock({"device": "CD1H473KC9BER1E000", "value": "47nF"}), snap(part(value="42nF")))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("47nF", r.detail)
        self.assertIn("42nF", r.detail)

    def test_value_drift_soft_is_warn(self):
        r = judge.evaluate(lock({"device": "CD1H473KC9BER1E000", "value": "47nF"}, strength="soft"), snap(part(value="42nF")))
        self.assertEqual(r.status, judge.WARN)

    def test_param_drift_fails(self):
        r = judge.evaluate(
            lock({"device": "CD1H473KC9BER1E000", "value": "47nF", "params": {"Tolerance": "±10%"}}),
            snap(part(value="47nF", params={"Tolerance": "±5%"})),
        )
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("Tolerance", r.detail)

    def test_old_contract_without_value_warns(self):
        r = judge.evaluate(lock({"device": "CD1H473KC9BER1E000"}), snap(part(value="42nF")))
        self.assertEqual(r.status, judge.WARN)
        self.assertIn("未约定参数值", r.detail)


if __name__ == "__main__":
    unittest.main()
