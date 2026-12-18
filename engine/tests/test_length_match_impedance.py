import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lm(nets, tol=5, strength="soft"):
    return Lock(
        id="L-lm-1", type="length-match", strength=strength,
        anchor=Anchor(human_ref=nets[0], stable=StableIds(), fingerprint={"kind": "net", "name": nets[0]}),
        expect={"nets": nets, "toleranceMm": tol},
        provenance={"how": "selection"},
    )


def imp(ohm, tol=0.15):
    return Lock(
        id="L-im-1", type="impedance", strength="hard",
        anchor=Anchor(human_ref="PCB", stable=StableIds(), fingerprint={"kind": "board", "name": "PCB"}),
        expect={"ohm": ohm, "tolerance": tol},
        provenance={"how": "selection"},
    )


def snap(pcb):
    return A.Snapshot(parts=[], nets={}, pcb=pcb)


class LengthMatchTest(unittest.TestCase):
    def test_within_tolerance_passes(self):
        # 1000 mil = 25.4mm；1100 mil = 27.94mm；差 2.54mm ≤ 5mm
        pcb = {"netLengths": {"A": 1000.0, "B": 1100.0}}
        r = judge.evaluate(lm(["A", "B"], 5), snap(pcb))
        self.assertEqual(r.status, judge.PASS)
        self.assertIn("长度差", r.detail)

    def test_spread_too_large_fails(self):
        pcb = {"netLengths": {"A": 1000.0, "B": 2000.0}}  # 差 25.4mm
        r = judge.evaluate(lm(["A", "B"], 5, strength="hard"), snap(pcb))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("容差", r.detail)

    def test_missing_net_unresolved(self):
        pcb = {"netLengths": {"A": 1000.0}}
        r = judge.evaluate(lm(["A", "B"]), snap(pcb))
        self.assertEqual(r.status, judge.UNRESOLVED)

    def test_no_pcb_skip(self):
        r = judge.evaluate(lm(["A", "B"]), A.Snapshot(parts=[], nets={}, pcb=None))
        self.assertEqual(r.status, judge.SKIP)


class ImpedanceTest(unittest.TestCase):
    def test_close_passes(self):
        r = judge.evaluate(imp(50), snap({"impedance": {"ohm": 51.2, "net": "VCC"}}))
        self.assertEqual(r.status, judge.PASS)
        self.assertIn("近似微带模型", r.detail)

    def test_far_fails(self):
        r = judge.evaluate(imp(50), snap({"impedance": {"ohm": 65.0, "net": "VCC"}}))
        self.assertEqual(r.status, judge.FAIL)

    def test_missing_is_skip(self):
        r = judge.evaluate(imp(50), snap({"bbox": {"width": 1, "height": 1}}))
        self.assertEqual(r.status, judge.SKIP)


if __name__ == "__main__":
    unittest.main()
