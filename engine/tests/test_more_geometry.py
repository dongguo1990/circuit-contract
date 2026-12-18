import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lock(type_id, expect, ref=None):
    return Lock(
        id="L-x-1", type=type_id, strength="hard",
        anchor=Anchor(human_ref=ref, stable=StableIds(), fingerprint={"kind": "board", "name": "PCB"}),
        expect=expect, provenance={"how": "selection"},
    )


def snap(pcb):
    return A.Snapshot(parts=[], nets={}, pcb=pcb)


PCB = {
    "netLengths": {"DDR_DQ0": 1000.0, "DDR_DQ1": 1020.0, "GND": 5000.0},
    "counts": {"vias": 120},
    "drc": {"totalCount": 2},
}


class MoreGeometryTest(unittest.TestCase):
    def test_diff_pair_pass(self):
        r = judge.evaluate(lock("diff-pair", {"members": ["DDR_DQ0", "DDR_DQ1"], "maxSkewMil": 50}), snap(PCB))
        self.assertEqual(r.status, judge.PASS)

    def test_diff_pair_fail(self):
        r = judge.evaluate(lock("diff-pair", {"members": ["DDR_DQ0", "GND"], "maxSkewMil": 50}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)

    def test_geometry_budget_pass(self):
        r = judge.evaluate(lock("geometry-budget", {"maxViaCount": 200, "maxLengthMil": 6000}), snap(PCB))
        self.assertEqual(r.status, judge.PASS)

    def test_geometry_budget_fail(self):
        r = judge.evaluate(lock("geometry-budget", {"maxViaCount": 100}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)

    def test_drc_baseline_pass(self):
        r = judge.evaluate(lock("drc-baseline", {"maxNewViolations": 2}), snap(PCB))
        self.assertEqual(r.status, judge.PASS)

    def test_drc_baseline_fail(self):
        r = judge.evaluate(lock("drc-baseline", {"maxNewViolations": 0}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)

    def test_drc_baseline_skip_without_drc(self):
        r = judge.evaluate(lock("drc-baseline", {"maxNewViolations": 0}), snap({"netLengths": {}}))
        self.assertEqual(r.status, judge.SKIP)


if __name__ == "__main__":
    unittest.main()
