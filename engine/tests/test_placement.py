import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lock(expect, ref="U48", strength="hard"):
    return Lock(
        id="L-pl-1", type="placement", strength=strength,
        anchor=Anchor(human_ref=ref, stable=StableIds(), fingerprint={"kind": "part", "device": "ESD5341N-ES"}),
        expect=expect,
        provenance={"how": "selection"},
    )


def snap(positions):
    return A.Snapshot(parts=[], nets={}, pcb={"positions": positions})


class PlacementTest(unittest.TestCase):
    def test_same_position_passes(self):
        r = judge.evaluate(lock({"x": 10.0, "y": 20.0, "tolMm": 0.5}), snap({"U48": {"x": 10.2, "y": 20.1, "rot": 0}}))
        self.assertEqual(r.status, judge.PASS)

    def test_moved_fails(self):
        r = judge.evaluate(lock({"x": 10.0, "y": 20.0, "tolMm": 0.5}), snap({"U48": {"x": 12.0, "y": 20.0, "rot": 0}}))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("X", r.detail)

    def test_rotation_fails(self):
        r = judge.evaluate(lock({"x": 10.0, "y": 20.0, "rotation": 0, "tolMm": 0.5}), snap({"U48": {"x": 10.0, "y": 20.0, "rot": 90}}))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("旋转", r.detail)

    def test_missing_component_unresolved(self):
        r = judge.evaluate(lock({"x": 10.0, "y": 20.0}), snap({"C1": {"x": 1.0, "y": 1.0, "rot": 0}}))
        self.assertEqual(r.status, judge.UNRESOLVED)


if __name__ == "__main__":
    unittest.main()
