import unittest

from cc import anchors as A
from cc import judge, report
from cc.model import Anchor, Lock, StableIds


def part(designator, device, uid="u1", pid="p1", value=None, footprint=None):
    return A.Part(designator=designator, device=device, unique_id=uid,
                  primitive_id=pid, value=value, footprint=footprint)


def snap(parts=None, nets=None, pcb=None):
    return A.Snapshot(parts=parts or [], nets=nets or {}, pcb=pcb)


def lock(lid="L-1", ltype="identity", strength="hard", human="U1", fp=None, expect=None):
    return Lock(
        id=lid, type=ltype, strength=strength,
        anchor=Anchor(human_ref=human, stable=StableIds(), fingerprint=fp or {"kind": "part", "device": "NE555DR"}),
        expect=expect or {},
        provenance={"how": "dsl"},
    )


class IdentityTest(unittest.TestCase):
    def test_pass(self):
        r = judge.evaluate(lock(expect={"device": "NE555DR"}), snap([part("U1", "NE555DR")]))
        self.assertEqual(r.status, judge.PASS)

    def test_hard_fail_on_device_change(self):
        r = judge.evaluate(lock(expect={"device": "NE555DR"}), snap([part("U1", "NE555P")]))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("NE555DR", r.detail)

    def test_soft_is_warn(self):
        r = judge.evaluate(lock(strength="soft", expect={"device": "NE555DR"}), snap([part("U1", "NE555P")]))
        self.assertEqual(r.status, judge.WARN)

    def test_lcsc_suffix_is_same_part(self):
        r = judge.evaluate(lock(expect={"device": "NE555DR"}), snap([part("U1", "NE555DR_C7593")]))
        self.assertEqual(r.status, judge.PASS)

    def test_different_lcsc_code_fails(self):
        r = judge.evaluate(lock(expect={"device": "NE555DR_C7593"}), snap([part("U1", "NE555DR_C7594")]))
        self.assertEqual(r.status, judge.FAIL)

    def test_footprint_change(self):
        p = part("U1", "NE555DR", footprint="SOIC-8")
        r = judge.evaluate(lock(expect={"device": "NE555DR", "footprint": "DIP-8"}), snap([p]))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("封装", r.detail)


class PresenceTest(unittest.TestCase):
    def test_pass(self):
        r = judge.evaluate(lock(ltype="presence", expect={"must": True}), snap([part("U1", "X")]))
        self.assertEqual(r.status, judge.PASS)

    def test_missing_object_is_unresolved(self):
        r = judge.evaluate(lock(ltype="presence", expect={"must": True}), snap([part("U9", "X")]))
        self.assertEqual(r.status, judge.UNRESOLVED)


class TopologyTest(unittest.TestCase):
    FP = {"kind": "net", "endpoints": [["U1", "1"], ["C1", "1"], ["R1", "1"]]}

    def test_pass(self):
        s = snap(nets={"VCC": {"U1.1", "C1.1", "R1.1"}})
        r = judge.evaluate(lock(ltype="topology", human="VCC", fp=self.FP, expect={}), s)
        self.assertEqual(r.status, judge.PASS)

    def test_removed_pin_fails(self):
        s = snap(nets={"VCC": {"U1.1", "R1.1"}})
        r = judge.evaluate(lock(ltype="topology", human="VCC", fp=self.FP, expect={}), s)
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("C1.1", r.detail)

    def test_added_pin_allowed_by_flag(self):
        s = snap(nets={"VCC": {"U1.1", "C1.1", "R1.1", "J1.1"}})
        r = judge.evaluate(lock(ltype="topology", human="VCC", fp=self.FP,
                                expect={"allowAddedPins": True}), s)
        self.assertEqual(r.status, judge.PASS)


class MembershipTest(unittest.TestCase):
    FP = {"kind": "net", "endpoints": [["U1", "1"], ["C1", "1"]]}

    def test_pass(self):
        s = snap(nets={"VCC": {"U1.1", "C1.1"}})
        r = judge.evaluate(lock(ltype="membership", human="VCC", fp=self.FP,
                                expect={"pins": [["U1", "1"], ["C1", "1"]]}), s)
        self.assertEqual(r.status, judge.PASS)

    def test_missing_member(self):
        s = snap(nets={"VCC": {"U1.1"}})
        r = judge.evaluate(lock(ltype="membership", human="VCC", fp=self.FP,
                                expect={"pins": [["U1", "1"], ["C1", "1"]]}), s)
        self.assertEqual(r.status, judge.FAIL)

    def test_exact_flags_extra(self):
        s = snap(nets={"VCC": {"U1.1", "C1.1", "J1.1"}})
        r = judge.evaluate(lock(ltype="membership", human="VCC", fp=self.FP,
                                expect={"pins": [["U1", "1"], ["C1", "1"]], "exact": True}), s)
        self.assertEqual(r.status, judge.FAIL)


class PinAssignmentTest(unittest.TestCase):
    FP = {"kind": "part", "device": "MCU"}

    def test_pass(self):
        s = snap([part("U1", "MCU")], nets={"VCC": {"U1.1"}, "GND": {"U1.2"}})
        r = judge.evaluate(lock(ltype="pin-assignment", expect={"pins": {"1": "VCC"}}, fp=self.FP), s)
        self.assertEqual(r.status, judge.PASS)

    def test_wrong_net(self):
        s = snap([part("U1", "MCU")], nets={"VCC": {"U1.1"}})
        r = judge.evaluate(lock(ltype="pin-assignment", expect={"pins": {"1": "GND"}}, fp=self.FP), s)
        self.assertEqual(r.status, judge.FAIL)


class DecouplingTest(unittest.TestCase):
    FP = {"kind": "net", "endpoints": [["C1", "1"], ["C2", "1"], ["U1", "1"]]}

    def test_pass(self):
        s = snap(nets={"VCC": {"C1.1", "C2.1", "U1.1"}})
        r = judge.evaluate(lock(ltype="decoupling", strength="soft", human="VCC", fp=self.FP,
                                expect={"minCaps": 2}), s)
        self.assertEqual(r.status, judge.PASS)

    def test_too_few_caps(self):
        s = snap(nets={"VCC": {"C1.1", "U1.1"}})
        r = judge.evaluate(lock(ltype="decoupling", strength="soft", human="VCC", fp=self.FP,
                                expect={"minCaps": 2}), s)
        self.assertEqual(r.status, judge.WARN)  # soft by default in this fixture


class AggregateTest(unittest.TestCase):
    def test_unresolved_makes_incomplete(self):
        contract = type("C", (), {"project": {"name": "T"}, "locks": [
            lock("L-1", "identity", "hard", "U1", expect={"device": "NE555DR"}),
            lock("L-2", "presence", "hard", "U9", fp={"kind": "part", "device": "NOPE"}, expect={"must": True}),
        ]})()
        rep = judge.judge(contract, snap([part("U1", "NE555DR")]))
        self.assertEqual(rep.status, judge.UNRESOLVED)
        self.assertEqual(rep.exit_code, 2)

    def test_skip_does_not_fail(self):
        contract = type("C", (), {"project": {"name": "T"}, "locks": [
            lock("L-1", "stackup", "hard", None, fp={"kind": "board"}, expect={}),
        ]})()
        rep = judge.judge(contract, snap(pcb={"name": "PCB"}))
        self.assertEqual(rep.status, judge.PASS)
        self.assertEqual(rep.counts()[judge.SKIP], 1)

    def test_report_markdown_contains_rows(self):
        contract = type("C", (), {"project": {"name": "T"}, "locks": [
            lock("L-1", "identity", "hard", "U1", expect={"device": "NE555DR"}),
        ]})()
        rep = judge.judge(contract, snap([part("U1", "NE555DR")]))
        md = report.to_markdown(rep)
        self.assertIn("契约检查报告", md)
        self.assertIn("L-1", md)
        d = report.to_dict(rep)
        self.assertEqual(d["status"], judge.PASS)
        self.assertEqual(d["counts"][judge.PASS], 1)


if __name__ == "__main__":
    unittest.main()
