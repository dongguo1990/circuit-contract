import unittest

from cc import nl


class NlParseTest(unittest.TestCase):
    def test_equality_plus_range(self):
        r = nl.parse("R4和R6的值应相等，且在30k-50k之间", ["R4", "R6"])
        self.assertTrue(r.ok)
        self.assertEqual(r.expr, "R4 == R6 and (R4 >= 30k and R4 <= 50k)")
        self.assertEqual(r.fields, ["value"])

    def test_equality_only(self):
        r = nl.parse("R4 与 R6 相等")
        self.assertTrue(r.ok)
        self.assertEqual(r.expr, "R4 == R6")

    def test_lower_bound(self):
        r = nl.parse("R5的值不低于 10k")
        self.assertTrue(r.ok)
        self.assertEqual(r.expr, "R5 >= 10k")

    def test_upper_bound(self):
        r = nl.parse("C1 的容值最多 100nF")
        self.assertTrue(r.ok)
        self.assertEqual(r.expr, "C1 <= 100nF")

    def test_ratio(self):
        r = nl.parse("C1 是 C2 的 2 倍")
        self.assertTrue(r.ok)
        self.assertEqual(r.expr, "C1 == 2 * C2")

    def test_unknown_text_fails_closed(self):
        r = nl.parse("这个电容要靠谱一点")
        self.assertFalse(r.ok)
        self.assertTrue(r.notes)

    def test_unit_is_not_treated_as_designator(self):
        r = nl.parse("R5的值不低于 10k", ["R5"])
        self.assertFalse(any("未选中" in n for n in r.notes))


if __name__ == "__main__":
    unittest.main()
