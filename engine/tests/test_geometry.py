import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lock(type_id, expect, strength="hard"):
    return Lock(
        id="L-g-1", type=type_id, strength=strength,
        anchor=Anchor(human_ref=None, stable=StableIds(), fingerprint={"kind": "board", "name": "PCB"}),
        expect=expect,
        provenance={"how": "selection"},
    )


def snap(pcb):
    return A.Snapshot(parts=[], nets={}, pcb=pcb)


PCB = {
    "bbox": {"width": 100.0, "height": 60.0},
    "mountingHoles": {"count": 4, "diameters": [3.2, 3.2, 3.2, 3.2]},
    "traceWidth": {"min": 0.254, "max": 0.5},
}


class GeometryTest(unittest.TestCase):
    def test_envelope_pass(self):
        r = judge.evaluate(lock("envelope", {"width": 100, "height": 60}), snap(PCB))
        self.assertEqual(r.status, judge.PASS)

    def test_envelope_fail(self):
        r = judge.evaluate(lock("envelope", {"width": 100, "height": 50}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("高", r.detail)

    def test_mounting_hole_pass(self):
        r = judge.evaluate(lock("mounting-hole", {"count": 4, "minDiameter": 3.0}), snap(PCB))
        self.assertEqual(r.status, judge.PASS)

    def test_mounting_hole_count_fail(self):
        r = judge.evaluate(lock("mounting-hole", {"count": 6}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)

    def test_trace_width_pass(self):
        r = judge.evaluate(lock("trace-width", {"min": 0.2, "max": 0.6}), snap(PCB))
        self.assertEqual(r.status, judge.PASS)

    def test_trace_width_fail(self):
        r = judge.evaluate(lock("trace-width", {"min": 0.3}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)

    def test_missing_pcb_is_skip(self):
        r = judge.evaluate(lock("envelope", {"width": 100}), snap(None))
        self.assertEqual(r.status, judge.SKIP)


if __name__ == "__main__":
    unittest.main()
