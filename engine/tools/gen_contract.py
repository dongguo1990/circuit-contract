"""从 baseline 快照生成一份起始契约（`cc lock` 的雏形）。

用法：
    python tools/gen_contract.py --baseline ../poc/baseline/v04_run1.json \
        --out ../contracts/demo.contract.yaml
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import yaml  # noqa: E402

from cc import anchors  # noqa: E402

SCHEMA = "circuit-contract/contract@0.3"


def endpoints_of(nets: dict[str, set[str]], name: str) -> list[list[str]]:
    out = []
    for ep in sorted(nets.get(name, set())):
        designator, _, pin = ep.rpartition(".")
        out.append([designator, pin])
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--part", default="DC1", help="用于 identity 锁的位号")
    ap.add_argument("--presence", default="C5", help="用于 presence 锁的位号")
    ap.add_argument("--net", default="VCC", help="用于 topology 锁的网络")
    ap.add_argument("--note-part", default="R2")
    args = ap.parse_args()

    data = json.loads(Path(args.baseline).read_text(encoding="utf-8-sig"))
    snap = anchors.snapshot_from_baseline(data)

    by_des = {p.designator: p for p in snap.parts}
    part = by_des.get(args.part)
    if part is None:
        print(f"找不到位号 {args.part}", file=sys.stderr)
        return 1
    if args.net not in snap.nets:
        print(f"找不到网络 {args.net}", file=sys.stderr)
        return 1

    project = data.get("project") or {}
    locks = [
        {
            "id": "L-001", "type": "identity", "title": f"{args.part} 型号与封装锁定",
            "strength": "hard",
            "anchor": {
                "humanRef": part.designator,
                "stable": {"uniqueId": part.unique_id} if part.unique_id else {},
                "fingerprint": {"kind": "part", "device": part.device,
                                **({"footprint": part.footprint} if part.footprint else {})},
            },
            "expect": {"device": part.device, **({"footprint": part.footprint} if part.footprint else {})},
            "provenance": {"how": "dsl", "by": "gen_contract.py"},
        },
        {
            "id": "L-002", "type": "presence", "title": f"{args.presence} 必须存在",
            "strength": "hard",
            "anchor": {
                "humanRef": args.presence,
                "fingerprint": {"kind": "part", "device": by_des[args.presence].device}
                if args.presence in by_des else {"kind": "part", "device": "unknown"},
            },
            "expect": {"must": True},
            "provenance": {"how": "dsl", "by": "gen_contract.py"},
        },
        {
            "id": "L-003", "type": "topology", "title": f"{args.net} 网络拓扑锁定",
            "strength": "hard",
            "anchor": {
                "humanRef": args.net,
                "fingerprint": {"kind": "net", "aliases": [args.net],
                                "endpoints": endpoints_of(snap.nets, args.net)},
            },
            "expect": {"allowAddedPins": False, "allowRemovedPins": False},
            "provenance": {"how": "dsl", "by": "gen_contract.py"},
        },
        {
            "id": "L-004", "type": "note", "title": f"{args.note_part} 人工复核提醒",
            "strength": "advisory",
            "anchor": {
                "humanRef": args.note_part,
                "fingerprint": {"kind": "part", "device": by_des[args.note_part].device}
                if args.note_part in by_des else {"kind": "part", "device": "unknown"},
            },
            "expect": {"text": "由 gen_contract.py 生成的占位注记，请替换为真实工程经验"},
            "provenance": {"how": "dsl", "by": "gen_contract.py"},
        },
        {
            "id": "L-005", "type": "drc-baseline", "title": "不允许新增 DRC 违规",
            "strength": "hard", "scope": "project",
            "anchor": {"fingerprint": {"kind": "board"}},
            "expect": {"maxNewViolations": 0, "waivers": ["Import Changes"]},
            "provenance": {"how": "dsl", "by": "gen_contract.py"},
        },
    ]

    contract = {
        "schema": SCHEMA,
        "version": "0.3",
        "project": {"uuid": project.get("uuid") or "unknown", "name": project.get("name") or ""},
        "locks": locks,
        "waivers": [],
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(yaml.safe_dump(contract, allow_unicode=True, sort_keys=False), encoding="utf-8")
    print(f"已生成 {out}（{len(locks)} 条契约）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
