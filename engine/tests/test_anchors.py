import unittest

from cc import anchors
from cc.model import Anchor, StableIds

FP_R = {"kind": "part", "device": "RES-0603", "value": "10k"}
FP_LDO = {"kind": "part", "device": "LDO-3V3"}


def part(designator, device, uid=None, pid=None, value=None, footprint=None):
    return anchors.Part(designator=designator, device=device, unique_id=uid,
                        primitive_id=pid, value=value, footprint=footprint)


def make_snapshot(parts=None, nets=None, pcb=None):
    return anchors.Snapshot(parts=parts or [], nets=nets or {}, pcb=pcb)


class PartResolutionTest(unittest.TestCase):
    def test_exact_by_unique_id(self) -> None:
        snap = make_snapshot([part("R2", "RES-0603", "u1", "p1", "10k")])
        a = Anchor("R2", StableIds("u1", "p1"), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.EXACT)
        self.assertFalse(res.drift)
        self.assertEqual(res.confidence, 1.0)

    def test_exact_by_primitive_id(self) -> None:
        snap = make_snapshot([part("R2", "RES-0603", "u1", "p1", "10k")])
        a = Anchor("R2", StableIds(None, "p1"), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.EXACT)
        self.assertAlmostEqual(res.confidence, 0.98)

    def test_drift_when_value_changed(self) -> None:
        snap = make_snapshot([part("R2", "RES-0603", "u1", "p1", "4.7k")])
        a = Anchor("R2", StableIds("u1", None), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.EXACT)
        self.assertTrue(res.drift, "ID 还在但值变了，应标记漂移供判定器报违约")

    def test_moved_same_designator_new_id(self) -> None:
        snap = make_snapshot([part("R2", "RES-0603", "u2", "p2", "10k")])
        a = Anchor("R2", StableIds("u1", None), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.MOVED)
        self.assertTrue(res.resolved)

    def test_no_ids_recorded_is_exact(self) -> None:
        """手写契约常不带稳定 ID；位号+指纹一致就是同一个对象。"""
        snap = make_snapshot([part("R2", "RES-0603", "u2", "p2", "10k")])
        a = Anchor("R2", StableIds(), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.EXACT)
        self.assertFalse(res.drift)

    def test_renamed_designator(self) -> None:
        snap = make_snapshot([part("R9", "RES-0603", "u9", "p9", "10k")])
        a = Anchor("R2", StableIds("u1", None), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.RENAMED)
        self.assertIsInstance(res.target, anchors.Part)
        self.assertEqual(res.target.designator, "R9")

    def test_ambiguous_identical_parts(self) -> None:
        snap = make_snapshot([
            part("R1", "RES-0603", "u1", "p1", "10k"),
            part("R2", "RES-0603", "u2", "p2", "10k"),
        ])
        a = Anchor(None, StableIds(), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.AMBIGUOUS)
        self.assertFalse(res.resolved)
        self.assertEqual(len(res.candidates), 2)

    def test_missing(self) -> None:
        snap = make_snapshot([part("R1", "RES-0805", "u1", "p1", "1k")])
        a = Anchor("R2", StableIds("nope", "nope"), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.MISSING)
        self.assertFalse(res.resolved)

    def test_value_mismatch_blocks_fingerprint_match(self) -> None:
        snap = make_snapshot([part("R9", "RES-0603", "u9", "p9", "1k")])
        a = Anchor("R2", StableIds(), FP_R)
        res = anchors.resolve(a, snap)
        self.assertEqual(res.status, anchors.MISSING)


class NetResolutionTest(unittest.TestCase):
    FP_VCC = {"kind": "net", "endpoints": [["U1", "1"], ["C1", "1"]]}

    def test_exact_by_name_and_endpoints(self) -> None:
        snap = make_snapshot(nets={"VCC": {"U1.1", "C1.1"}})
        res = anchors.resolve(Anchor("VCC", StableIds(), self.FP_VCC), snap)
        self.assertEqual(res.status, anchors.EXACT)
        self.assertEqual(res.confidence, 1.0)

    def test_renamed_net_keeps_contract(self) -> None:
        snap = make_snapshot(nets={"VCC_3V3": {"U1.1", "C1.1"}})
        res = anchors.resolve(Anchor("VCC", StableIds(), self.FP_VCC), snap)
        self.assertEqual(res.status, anchors.RENAMED)
        self.assertEqual(res.target, "VCC_3V3")

    def test_same_name_changed_endpoints_is_drift(self) -> None:
        snap = make_snapshot(nets={"VCC": {"U1.1"}})
        res = anchors.resolve(Anchor("VCC", StableIds(), self.FP_VCC), snap)
        self.assertEqual(res.status, anchors.EXACT)
        self.assertTrue(res.drift)

    def test_missing_net(self) -> None:
        snap = make_snapshot(nets={"GND": {"U1.2", "C1.2", "R1.2"}})
        res = anchors.resolve(Anchor("VCC", StableIds(), self.FP_VCC), snap)
        self.assertEqual(res.status, anchors.MISSING)

    def test_alias_is_used(self) -> None:
        fp = dict(self.FP_VCC, aliases=["$1N6954"])
        snap = make_snapshot(nets={"$1N6954": {"U1.1", "C1.1"}})
        res = anchors.resolve(Anchor("VCC", StableIds(), fp), snap)
        self.assertEqual(res.status, anchors.EXACT)
        self.assertEqual(res.target, "$1N6954")


class BoardResolutionTest(unittest.TestCase):
    def test_board(self) -> None:
        snap = make_snapshot(pcb={"name": "PCB"})
        res = anchors.resolve(Anchor(None, StableIds(), {"kind": "board"}), snap)
        self.assertEqual(res.status, anchors.EXACT)

    def test_board_missing(self) -> None:
        res = anchors.resolve(Anchor(None, StableIds(), {"kind": "board"}), make_snapshot())
        self.assertEqual(res.status, anchors.MISSING)


class SnapshotParsingTest(unittest.TestCase):
    def test_from_baseline(self) -> None:
        data = {
            "schematic": {
                "parts": [
                    {"designator": "U1", "device": "LDO-3V3", "uniqueId": "g1",
                     "footprint": {"name": "SOT-23-5"}},
                ],
                "nets": {"VCC": [["U1", "1", "VOUT"], ["C1", "1", ""]]},
            },
            "pcb": {"name": "PCB"},
        }
        snap = anchors.snapshot_from_baseline(data)
        self.assertEqual(len(snap.parts), 1)
        self.assertEqual(snap.parts[0].footprint, "SOT-23-5")
        self.assertEqual(snap.nets["VCC"], {"U1.1", "C1.1"})
        self.assertEqual(snap.pcb["name"], "PCB")


class ResolveAllTest(unittest.TestCase):
    def test_skips_disabled_lock(self) -> None:
        class L:
            def __init__(self, lid, enabled=True):
                self.id = lid
                self.enabled = enabled
                self.anchor = Anchor("R2", StableIds("u1"), FP_R)
        contract = type("C", (), {"locks": [L("L-1"), L("L-2", enabled=False)]})()
        snap = make_snapshot([part("R2", "RES-0603", "u1", "p1", "10k")])
        results = anchors.resolve_all(contract, snap)
        self.assertEqual([lid for lid, _ in results], ["L-1"])


if __name__ == "__main__":
    unittest.main()
