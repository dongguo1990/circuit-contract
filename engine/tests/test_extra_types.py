import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def lock(type_id, expect, ref="X"):
    return Lock(id="L-x-1", type=type_id, strength="hard",
                anchor=Anchor(human_ref=ref, stable=StableIds(), fingerprint={"kind": "board", "name": "PCB"}),
                expect=expect, provenance={"how": "selection"})


def snap():
    p1 = A.Part(designator="C5", device="CL05", value="10uF", supplier_id="C15525", manufacturer_id="m1")
    p2 = A.Part(designator="C4", device="CL05", value="10uF", supplier_id="C15525", manufacturer_id="m1")
    nets = {"NET_A": {"C5.2", "C4.2", "U1.1"}, "VCC": {"C5.1", "C9.2"}, "GND": {"C5.3"}, "RAIL": {"U1.9"}}
    return A.Snapshot(parts=[p1, p2], nets=nets, pcb={"counts": {}}, erc={"total": 32, "errors": 0, "warns": 32})


class ExtraTypesTest(unittest.TestCase):
    def test_interface_pass_fail(self):
        e = {"connector": "J1", "pins": {"1": "VCC"}}
        s = snap()
        self.assertEqual(judge.evaluate(lock("interface", e), s).status, judge.FAIL)
        s.nets["VCC"].add("J1.1")
        self.assertEqual(judge.evaluate(lock("interface", e), s).status, judge.PASS)

    def test_power_tree(self):
        self.assertEqual(judge.evaluate(lock("power-tree", {"rails": ["VCC", "GND"]}), snap()).status, judge.PASS)
        self.assertEqual(judge.evaluate(lock("power-tree", {"rails": ["VCC", "NOPE"]}), snap()).status, judge.FAIL)

    def test_module(self):
        self.assertEqual(judge.evaluate(lock("module", {"members": ["C5", "NET_A"]}), snap()).status, judge.PASS)
        self.assertEqual(judge.evaluate(lock("module", {"members": ["C5", "ZZ9"]}), snap()).status, judge.FAIL)

    def test_attested_claim(self):
        self.assertEqual(judge.evaluate(lock("attested", {"by": "owner"}), snap()).status, judge.PASS)
        self.assertEqual(judge.evaluate(lock("claim", {"assert": "x"}), snap()).status, judge.PASS)

    def test_bom_supplier(self):
        e = {"supplierId": {"C5": "C15525", "C4": "C15525"}}
        self.assertEqual(judge.evaluate(lock("bom", e), snap()).status, judge.PASS)
        e2 = {"supplierId": {"C5": "C999"}}
        self.assertEqual(judge.evaluate(lock("bom", e2), snap()).status, judge.FAIL)
        self.assertEqual(judge.evaluate(lock("bom", {"maxUnitPrice": 1}), snap()).status, judge.SKIP)

    def test_erc_baseline(self):
        e = {"baselineCount": 32, "maxNewViolations": 0}
        self.assertEqual(judge.evaluate(lock("erc-baseline", e), snap()).status, judge.PASS)
        s = snap()
        s.erc = {"total": 33, "errors": 0, "warns": 33}
        self.assertEqual(judge.evaluate(lock("erc-baseline", e), s).status, judge.FAIL)
        s.erc = None
        self.assertEqual(judge.evaluate(lock("erc-baseline", e), s).status, judge.SKIP)

    def test_snapshot_from_baseline_reads_erc_and_supplier(self):
        data = {"schematic": {"parts": [{"designator": "C5", "device": "CL05", "supplierId": "C15525"}], "nets": {"VCC": ["C5.1"]}},
                "pcb": {}, "erc": {"total": 3, "errors": 0, "warns": 3}}
        s = A.snapshot_from_baseline(data)
        self.assertEqual(s.parts[0].supplier_id, "C15525")
        self.assertEqual(s.erc["total"], 3)


if __name__ == "__main__":
    unittest.main()
