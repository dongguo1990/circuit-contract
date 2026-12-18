import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lock(expect, strength="hard"):
    return Lock(
        id="L-st-1", type="stackup", strength=strength,
        anchor=Anchor(human_ref="PCB", stable=StableIds(), fingerprint={"kind": "board", "name": "PCB"}),
        expect=expect, provenance={"how": "selection"},
    )


def snap(pcb):
    return A.Snapshot(parts=[], nets={}, pcb=pcb)


PCB = {"stackup": {"copperLayers": 2, "layerCount": 6, "totalThickness": 1.6},
       "traceWidth": {"min": 0.2, "max": 0.5}, "bbox": {"width": 100, "height": 60}}


class StackupTest(unittest.TestCase):
    def test_layers_match(self):
        r = judge.evaluate(lock({"layers": 2}), snap(PCB))
        self.assertEqual(r.status, judge.PASS)
        self.assertIn("2 层铜", r.detail)

    def test_layers_mismatch_fails(self):
        r = judge.evaluate(lock({"layers": 4}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("铜层数", r.detail)

    def test_thickness_mismatch_fails(self):
        r = judge.evaluate(lock({"layers": 2, "thicknessMm": 2.0}), snap(PCB))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("板厚", r.detail)

    def test_missing_stackup_is_skip(self):
        r = judge.evaluate(lock({"layers": 2}), snap({"bbox": {"width": 1, "height": 1}}))
        self.assertEqual(r.status, judge.SKIP)


class SafetySpacingTest(unittest.TestCase):
    def _lock(self, expect):
        return Lock(
            id="L-sp-1", type="safety-spacing", strength="hard",
            anchor=Anchor(human_ref="PCB", stable=StableIds(), fingerprint={"kind": "board", "name": "PCB"}),
            expect=expect, provenance={"how": "selection"},
        )

    def test_no_violation_passes(self):
        r = judge.evaluate(self._lock({"minMm": 0.2}), snap({"drc": {"spacingViolations": []}}))
        self.assertEqual(r.status, judge.PASS)

    def test_violation_fails(self):
        r = judge.evaluate(self._lock({"minMm": 0.2}), snap({"drc": {"spacingViolations": ["pad e1-e2 0.1mm"]}}))
        self.assertEqual(r.status, judge.FAIL)

    def test_no_drc_is_skip(self):
        r = judge.evaluate(self._lock({"minMm": 0.2}), snap({"bbox": {"width": 1, "height": 1}}))
        self.assertEqual(r.status, judge.SKIP)


if __name__ == "__main__":
    unittest.main()
