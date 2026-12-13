import unittest

from cc import anchors as A
from cc import judge
from cc.model import Anchor, Lock, StableIds


def part(designator, device, uid=None, pid=None):
    return A.Part(designator=designator, device=device, unique_id=uid, primitive_id=pid)


def snap(parts=None, nets=None):
    return A.Snapshot(parts=parts or [], nets=nets or {}, pcb=None)


def member(ref, device, fp_kind="part"):
    return {
        "ref": ref,
        "anchor": {
            "humanRef": ref,
            "fingerprint": {"kind": fp_kind, "device": device},
        },
        "expect": {"device": device},
    }


def set_lock(members, strength="hard", lid="L-set-1"):
    return Lock(
        id=lid,
        type="identity",
        strength=strength,
        anchor=Anchor(
            human_ref=members[0]["ref"],
            stable=StableIds(),
            fingerprint=members[0]["anchor"]["fingerprint"],
        ),
        expect=members[0]["expect"],
        provenance={"how": "selection"},
        subject={"kind": "set", "members": members},
    )


class SubjectSetTest(unittest.TestCase):
    def test_all_members_ok(self):
        lock = set_lock([member("U4", "NE555DR"), member("C1", "47nF")])
        r = judge.evaluate_members(lock, snap([part("U4", "NE555DR"), part("C1", "47nF")]))
        self.assertEqual(r.status, judge.PASS)
        self.assertEqual(r.target, "U4+C1")

    def test_one_member_drift_is_fail(self):
        lock = set_lock([member("U4", "NE555DR"), member("C1", "47nF")])
        r = judge.evaluate_members(lock, snap([part("U4", "NE555P"), part("C1", "47nF")]))
        self.assertEqual(r.status, judge.FAIL)
        self.assertIn("U4", r.detail)

    def test_missing_member_is_unresolved(self):
        lock = set_lock([member("U4", "NE555DR"), member("C9", "100nF")])
        r = judge.evaluate_members(lock, snap([part("U4", "NE555DR")]))
        self.assertEqual(r.status, judge.UNRESOLVED)

    def test_advisory_set_is_warn(self):
        lock = set_lock([member("U4", "NE555DR"), member("C1", "47nF")], strength="advisory")
        r = judge.evaluate_members(lock, snap([part("U4", "NE555P"), part("C1", "47nF")]))
        self.assertEqual(r.status, judge.WARN)

    def test_single_member_falls_back_to_plain_lock(self):
        lock = set_lock([member("U4", "NE555DR")])
        r = judge.evaluate_members(lock, snap([part("U4", "NE555DR")]))
        self.assertEqual(r.status, judge.PASS)


if __name__ == "__main__":
    unittest.main()
