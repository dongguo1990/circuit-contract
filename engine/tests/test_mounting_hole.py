import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lock(expect, strength="hard"):
    return Lock(
        id="L-mh-1", type="mounting-hole", strength=strength,
        anchor=Anchor(human_ref="PCB", stable=StableIds(), fingerprint={"kind": "board", "name": "PCB"}),
        expect=expect,
        provenance={"how": "selection"},
    )


def snap(holes):
    return A.Snapshot(parts=[], nets={}, pcb={"mountingHoles": holes})


BASE_HOLES = [
    {"x": 10.0, "y": 10.0, "d": 3.2},
    {"x": 90.0, "y": 10.0, "d": 3.2},
    {"x": 10.0, "y": 50.0, "d": 3.2},
    {"x": 90.0, "y": 50.0, "d": 3.2},
]


class MountingHoleTest(unittest.TestCase):
    def _expect(self):
        return {"count": 4, "minDiameter": 3.2, "maxDiameter": 3.2, "holes": BASE_HOLES, "tolerance": 0.5}

    def test_unchanged_passes(self):
        r = judge.evaluate(lock(self._expect()), snap({"count": 4, "diameters": [3.2] * 4, "holes": BASE_HOLES}))
        self.assertEqual(r.status, judge.PASS)

    def test_position_moved_fails(self):
        moved = [dict(h) for h in BASE_HOLES]
        moved[0]["x"] += 2.0
        r = judge.evaluate(lock(self._expect()), snap({"count": 4, "diameters": [3.2] * 4, "holes": moved}))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("孔位偏移", r.detail)

    def test_diameter_changed_fails(self):
        changed = [dict(h) for h in BASE_HOLES]
        changed[2]["d"] = 2.5
        r = judge.evaluate(lock(self._expect()), snap({"count": 4, "diameters": [3.2, 3.2, 2.5, 3.2], "holes": changed}))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("孔径", r.detail)

    def test_within_tolerance_passes(self):
        moved = [dict(h) for h in BASE_HOLES]
        moved[0]["x"] += 0.2
        r = judge.evaluate(lock(self._expect()), snap({"count": 4, "diameters": [3.2] * 4, "holes": moved}))
        self.assertEqual(r.status, judge.PASS)

    def test_count_changed_fails(self):
        more = BASE_HOLES + [{"x": 50.0, "y": 30.0, "d": 3.2}]
        r = judge.evaluate(lock(self._expect()), snap({"count": 5, "diameters": [3.2] * 5, "holes": more}))
        self.assertEqual(r.status, judge.FAIL)


if __name__ == "__main__":
    unittest.main()
