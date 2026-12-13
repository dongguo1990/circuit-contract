import unittest

from cc import registry


class RegistryTest(unittest.TestCase):
    def test_counts(self) -> None:
        self.assertEqual(len(registry.all_types()), 27)
        self.assertEqual(len(registry.mvp_types()), 13)

    def test_all_ids_unique(self) -> None:
        ids = [t.id for t in registry.all_types()]
        self.assertEqual(len(ids), len(set(ids)))

    def test_mvp_matches_doc(self) -> None:
        expected = {
            "identity", "presence", "module",
            "topology", "membership", "pin-assignment",
            "power-tree", "decoupling",
            "placement", "envelope", "stackup",
            "drc-baseline",
            "relation",
        }
        self.assertEqual({t.id for t in registry.mvp_types()}, expected)

    def test_get_unknown(self) -> None:
        with self.assertRaises(KeyError):
            registry.get("nope")

    def test_duplicate_register(self) -> None:
        existing = registry.get("identity")
        with self.assertRaises(ValueError):
            registry.register(existing)

    def test_expect_validation(self) -> None:
        dec = registry.get("decoupling")
        self.assertEqual(dec.validate_expect({"minCaps": 2}), [])
        errors = dec.validate_expect({"minCaps": 2, "bogus": 1})
        self.assertTrue(any("未知字段" in e for e in errors))

    def test_expect_required_field(self) -> None:
        dec = registry.get("decoupling")
        errors = dec.validate_expect({})
        self.assertTrue(any("minCaps" in e for e in errors))

    def test_unknown_type_error_message_lists_registered(self) -> None:
        with self.assertRaises(KeyError) as ctx:
            registry.get("unknown-type")
        self.assertIn("已注册", str(ctx.exception))

    def test_default_strengths_are_valid(self) -> None:
        for t in registry.all_types():
            self.assertIn(t.default_strength, registry.STRENGTHS, t.id)


if __name__ == "__main__":
    unittest.main()
