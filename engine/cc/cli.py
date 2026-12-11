"""cc 命令行：validate / resolve / types。"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import anchors, model, registry

EXIT_OK = 0
EXIT_INVALID = 1
EXIT_UNRESOLVED = 2


def _print_types(only_mvp: bool) -> int:
    types = registry.mvp_types() if only_mvp else registry.all_types()
    print(f"{'type':<16}{'cid':<7}{'family':<8}{'subject':<9}{'pred':<6}{'G':<4}{'default':<10}mvp  name")
    for t in types:
        print(f"{t.id:<16}{t.cid:<7}{t.family:<8}{t.subject:<9}{t.predicate:<6}"
              f"{t.granularity:<4}{t.default_strength:<10}{'Y' if t.mvp else '-':<4}{t.name}")
    print(f"\n合计 {len(types)} 型（MVP {len(registry.mvp_types())}）")
    return EXIT_OK


def _cmd_validate(args: argparse.Namespace) -> int:
    contract, issues = model.load(args.contract)
    if issues:
        print(f"[FAIL] {args.contract} 校验失败（{len(issues)} 项）")
        for issue in issues:
            print(f"  - {issue}")
        return EXIT_INVALID
    assert contract is not None
    print(f"[OK] 校验通过：{len(contract.locks)} 条契约，工程 {contract.project.get('uuid')}")
    mvp = sum(1 for l in contract.locks if l.type_def.mvp)
    print(f"  其中 MVP 类型 {mvp} 条，路线图类型 {len(contract.locks) - mvp} 条")
    return EXIT_OK


def _cmd_types(args: argparse.Namespace) -> int:
    return _print_types(args.mvp)


def _cmd_resolve(args: argparse.Namespace) -> int:
    contract, issues = model.load(args.contract)
    if issues:
        for issue in issues:
            print(f"  - {issue}")
        print("[FAIL] 契约无效，未解析")
        return EXIT_INVALID
    assert contract is not None

    snap_data = json.loads(Path(args.snapshot).read_text(encoding="utf-8-sig"))
    snapshot = anchors.snapshot_from_baseline(snap_data)

    results = anchors.resolve_all(contract, snapshot)
    unresolved = 0
    for lock_id, res in results:
        mark = "OK  " if res.resolved and not res.drift else ("WARN" if res.drift else "FAIL")
        target = getattr(res.target, "designator", res.target)
        print(f"{mark} {lock_id:<8}{res.status:<10}conf={res.confidence:.2f}  "
              f"target={target!r}  {res.reason}")
        if not res.resolved:
            unresolved += 1
            for cand in res.candidates[:5]:
                name = getattr(cand, "designator", cand)
                print(f"    candidate: {name}")

    print(f"\n已解析 {len(results) - unresolved}/{len(results)}，未解析 {unresolved}")
    if unresolved:
        print("-> 未解析必须记入 unresolved 并判 INCOMPLETE（fail-closed），不得当作 PASS")
        return EXIT_UNRESOLVED
    return EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="cc", description="CircuitContract 引擎")
    sub = p.add_subparsers(dest="command", required=True)

    v = sub.add_parser("validate", help="校验契约文件（结构 + 类型 + expect）")
    v.add_argument("contract")
    v.set_defaults(func=_cmd_validate)

    r = sub.add_parser("resolve", help="把契约锚点解析到 baseline 快照")
    r.add_argument("contract")
    r.add_argument("snapshot")
    r.set_defaults(func=_cmd_resolve)

    t = sub.add_parser("types", help="列出已注册的契约类型")
    t.add_argument("--mvp", action="store_true", help="只看 MVP 12 型")
    t.set_defaults(func=_cmd_types)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
