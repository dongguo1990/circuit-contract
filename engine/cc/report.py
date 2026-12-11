"""判定结果输出：JSON 与 Markdown。"""
from __future__ import annotations

from typing import Any

from .judge import Report

ICON = {"PASS": "✅", "WARN": "⚠️", "FAIL": "❌", "SKIP": "⏭️", "UNRESOLVED": "❓"}


def to_dict(report: Report) -> dict[str, Any]:
    return {
        "project": report.project,
        "status": report.status,
        "exitCode": report.exit_code,
        "counts": report.counts(),
        "results": [
            {
                "lock": r.lock_id,
                "type": r.type,
                "strength": r.strength,
                "status": r.status,
                "detail": r.detail,
                "target": r.target,
                "evidence": r.evidence,
            }
            for r in report.results
        ],
    }


def to_markdown(report: Report) -> str:
    c = report.counts()
    lines = [
        f"# 契约检查报告 · {report.project or '(未命名工程)'}",
        "",
        f"**总体结论：{report.status}** ｜ PASS {c['PASS']} · WARN {c['WARN']} · "
        f"FAIL {c['FAIL']} · SKIP {c['SKIP']} · 未解析 {c['UNRESOLVED']}",
        "",
        "| 状态 | 契约 | 类型 | 强度 | 目标 | 说明 |",
        "|---|---|---|---|---|---|",
    ]
    for r in report.results:
        lines.append(
            f"| {ICON.get(r.status, r.status)} {r.status} | `{r.lock_id}` | {r.type} | "
            f"{r.strength} | {r.target or ''} | {r.detail.replace('|', '/')} |"
        )
    if c["UNRESOLVED"]:
        lines += ["", "> 未解析的契约按 fail-closed 处理：本次结论为 INCOMPLETE，不得视为通过。"]
    if c["SKIP"]:
        lines += ["", "> SKIP 表示该类型尚未实现求值（需要 PCB 几何 / 基线差分），不计入通过。"]
    return "\n".join(lines) + "\n"
