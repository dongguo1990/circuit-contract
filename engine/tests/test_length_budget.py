import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lock(expect, net="VCC", strength="hard"):
    return Lock(
        id="L-lb-1", type="length-budget", strength=strength,
        anchor=Anchor(human_ref=net, stable=StableIds(), fingerprint={"kind": "net", "name": net}),
        expect=expect,
        provenance={"how": "selection"},
    )


def snap(net_lengths):
    return A.Snapshot(parts=[], nets={}, pcb={"netLengths": net_lengths})


class LengthBudgetTest(unittest.TestCase):
    def test_within_budget_passes(self):
        r = judge.evaluate(lock({"maxMil": 500}), snap({"VCC": 300.0}))
        self.assertEqual(r.status, judge.PASS)
        self.assertIn("300.0 mil", r.detail)

    def test_over_budget_fails(self):
        r = judge.evaluate(lock({"maxMil": 500}), snap({"VCC": 900.0}))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("上限", r.detail)

    def test_under_min_fails(self):
        r = judge.evaluate(lock({"minMil": 100, "maxMil": 500}), snap({"VCC": 50.0}))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("下限", r.detail)

    def test_missing_net_is_unresolved(self):
        r = judge.evaluate(lock({"maxMil": 500}), snap({"GND": 100.0}))
        self.assertEqual(r.status, judge.UNRESOLVED)

    def test_no_pcb_is_skip(self):
        r = judge.evaluate(lock({"maxMil": 500}), A.Snapshot(parts=[], nets={}, pcb=None))
        self.assertEqual(r.status, judge.SKIP)


if __name__ == "__main__":
    unittest.main()
