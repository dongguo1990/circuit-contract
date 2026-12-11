"""cc 命令行：validate / resolve / types。"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import json as _json
from pathlib import Path as _Path

from . import anchors, judge, model, registry, report as report_mod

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


def _cmd_check(args: argparse.Namespace) -> int:
    contract, issues = model.load(args.contract)
    if issues:
        for issue in issues:
            print(f"  - {issue}")
        print("[FAIL] 契约无效，未检查")
        return EXIT_INVALID
    assert contract is not None

    snap_data = _json.loads(_Path(args.snapshot).read_text(encoding="utf-8-sig"))
    snapshot = anchors.snapshot_from_baseline(snap_data)

    rep = judge.judge(contract, snapshot)
    c = rep.counts()
    print(f"总体：{rep.status}   PASS {c['PASS']} / WARN {c['WARN']} / FAIL {c['FAIL']} / "
          f"SKIP {c['SKIP']} / 未解析 {c['UNRESOLVED']}")
    for r in rep.results:
        target = f" [{r.target}]" if r.target else ""
        print(f"  {r.status:<10} {r.lock_id:<10} {r.type:<14} {r.detail}{target}")

    if c["UNRESOLVED"]:
        print("\n-> 存在未解析契约：结论按 INCOMPLETE 处理，不得当作通过（fail-closed）")
    if c["SKIP"]:
        print("-> SKIP 类型尚未实现求值（需 PCB 几何 / 基线差分），不计入通过")

    if args.json:
        _Path(args.json).write_text(
            _json.dumps(report_mod.to_dict(rep), ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"已写出 JSON：{args.json}")
    if args.md:
        _Path(args.md).write_text(report_mod.to_markdown(rep), encoding="utf-8")
        print(f"已写出 Markdown：{args.md}")

    return rep.exit_code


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

    c = sub.add_parser("check", help="判定契约（锚点解析 + 谓词求值 + 报告）")
    c.add_argument("contract")
    c.add_argument("snapshot")
    c.add_argument("--json", help="把结果写成 JSON")
    c.add_argument("--md", help="把结果写成 Markdown 报告")
    c.set_defaults(func=_cmd_check)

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
