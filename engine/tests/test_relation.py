import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def part(designator, value, device="X"):
    return A.Part(designator=designator, device=device, value=value)


def snap(parts):
    return A.Snapshot(parts=parts, nets={}, pcb=None)


def rel_lock(expr, strength="hard"):
    return Lock(
        id="L-rel-1", type="relation", strength=strength,
        anchor=Anchor(human_ref="R5", stable=StableIds(), fingerprint={"kind": "part", "device": "X"}),
        expect={"expr": expr, "desc": "测试"},
        provenance={"how": "selection"},
    )


class RelationTest(unittest.TestCase):
    def test_parse_values(self):
        self.assertAlmostEqual(judge.parse_value("47nF"), 47e-9)
        self.assertAlmostEqual(judge.parse_value("10k"), 1e4)
        self.assertAlmostEqual(judge.parse_value("4.7M"), 4.7e6)
        self.assertAlmostEqual(judge.parse_value("100"), 100.0)
        self.assertIsNone(judge.parse_value("abc"))

    def test_simple_relation_pass(self):
        r = judge.evaluate(rel_lock("R5 + R8 == 20k"), snap([part("R5", "10k"), part("R8", "10k")]))
        self.assertEqual(r.status, judge.PASS)

    def test_simple_relation_fail(self):
        r = judge.evaluate(rel_lock("R5 + R8 == 20k"), snap([part("R5", "10k"), part("R8", "22k")]))
        self.assertEqual(r.status, judge.FAIL)

    def test_formula_with_capacitor(self):
        # f ≈ 1.44 / ((R5 + 2*R8) * C1) ≥ 900Hz
        expr = "1.44 / ((R5 + 2*R8) * C1) >= 900"
        ok = snap([part("R5", "10k"), part("R8", "10k"), part("C1", "47nF")])
        bad = snap([part("R5", "10k"), part("R8", "10k"), part("C1", "100nF")])
        self.assertEqual(judge.evaluate(rel_lock(expr), ok).status, judge.PASS)
        self.assertEqual(judge.evaluate(rel_lock(expr), bad).status, judge.FAIL)

    def test_missing_object_is_unresolved(self):
        r = judge.evaluate(rel_lock("R5 + R9 == 20k"), snap([part("R5", "10k")]))
        self.assertEqual(r.status, judge.UNRESOLVED)
        self.assertIn("R9", r.detail)

    def test_unparsable_value_is_unresolved(self):
        r = judge.evaluate(rel_lock("R5 + R8 == 20k"), snap([part("R5", "10k"), part("R8", "1%")]))
        self.assertEqual(r.status, judge.UNRESOLVED)

    def test_forbidden_syntax_rejected(self):
        r = judge.evaluate(rel_lock("__import__('os').system('x')"), snap([part("R5", "10k")]))
        self.assertEqual(r.status, judge.FAIL)


if __name__ == "__main__":
    unittest.main()
