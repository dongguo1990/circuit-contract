"""把自然语言的理由/约束解析成关联性表达式（规则版）。

设计：规则优先，覆盖高频写法；解析不出时明确返回失败，绝不猜。
后续可替换为 LLM 适配器，接口不变：parse(text, designators) -> Result。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

NUM = r"[0-9]+(?:\.[0-9]+)?(?:[pnuµmkKMGT][A-Za-zΩ]*)?"
IDENT = r"[A-Za-z][A-Za-z0-9_]*"

EQUAL_WORDS = r"(?:相等|相同|一致|一样)"
RANGE_WORDS = r"(?:在|介于)"
BETWEEN_WORDS = r"(?:之间|范围内|区间内)"


@dataclass
class ParseResult:
    ok: bool
    expr: str = ""
    clauses: list[str] = field(default_factory=list)
    fields: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


def _fields_from(text: str) -> list[str]:
    """根据文本里提到的属性，推断需要约束哪些字段。"""
    fields: list[str] = []
    if re.search(r"(值|阻值|容值|参数值|容差|耐压)", text):
        fields.append("value")
    if re.search(r"(型号|器件|料号|物料)", text):
        fields.append("device")
    if re.search(r"(封装|footprint)", text):
        fields.append("footprint")
    return fields or ["value"]


def parse(text: str, designators: list[str] | None = None) -> ParseResult:
    raw = (text or "").strip()
    if not raw:
        return ParseResult(False, notes=["输入为空"])

    clauses: list[str] = []
    notes: list[str] = []
    subject: str | None = None

    # 1) X 和 Y 的值应相等  →  X == Y
    for m in re.finditer(
        rf"({IDENT})\s*(?:和|与|、|及|,|，)\s*({IDENT})\s*(?:的)?(?:值|阻值|容值|参数值)?\s*(?:应|要|必须|需)?\s*{EQUAL_WORDS}",
        raw,
    ):
        a, b = m.group(1), m.group(2)
        clauses.append(f"{a} == {b}")
        notes.append(f"{a} 与 {b} 相等")
        subject = subject or a

    # 2) X 在 A-B 之间  →  X >= A and X <= B
    for m in re.finditer(
        rf"(?:(?:且|，|,)?\s*({IDENT})\s*(?:的)?(?:值|阻值|容值|参数值)?\s*(?:应|要|必须|需)?\s*)?"
        rf"{RANGE_WORDS}\s*({NUM})\s*(?:-|~|到|至|—)\s*({NUM})\s*{BETWEEN_WORDS}",
        raw,
    ):
        a = m.group(1) or subject
        lo, hi = m.group(2), m.group(3)
        if not a:
            continue
        subject = subject or a
        clauses.append(f"({a} >= {lo} and {a} <= {hi})")
        notes.append(f"{a} 在 {lo}~{hi}")

    # 3) X 不低于/至少 A  →  X >= A
    for m in re.finditer(
        rf"(?:(?:且|，|,)?\s*({IDENT})\s*(?:的)?(?:值|阻值|容值|参数值)?\s*(?:应|要|必须|需)?\s*)?"
        rf"(?:不低于|不小于|至少|大于等于|>=)\s*({NUM})",
        raw,
    ):
        a = m.group(1) or subject
        lo = m.group(2)
        if not a:
            continue
        clauses.append(f"{a} >= {lo}")
        notes.append(f"{a} ≥ {lo}")

    # 4) X 不高于/最多 A  →  X <= A
    for m in re.finditer(
        rf"(?:(?:且|，|,)?\s*({IDENT})\s*(?:的)?(?:值|阻值|容值|参数值)?\s*(?:应|要|必须|需)?\s*)?"
        rf"(?:不高于|不大于|最多|小于等于|<=)\s*({NUM})",
        raw,
    ):
        a = m.group(1) or subject
        hi = m.group(2)
        if not a:
            continue
        clauses.append(f"{a} <= {hi}")
        notes.append(f"{a} ≤ {hi}")

    # 5) X 等于/是 A  →  X == A
    for m in re.finditer(
        rf"({IDENT})\s*(?:的)?(?:值|阻值|容值|参数值)?\s*(?:应|要|必须|需)?\s*(?:等于|=|为)\s*({NUM})",
        raw,
    ):
        a, val = m.group(1), m.group(2)
        clauses.append(f"{a} == {val}")
        notes.append(f"{a} = {val}")

    # 6) X 是 Y 的 N 倍  →  X == N*Y
    for m in re.finditer(rf"({IDENT})\s*(?:是|为)\s*({IDENT})\s*的\s*({NUM})\s*倍", raw):
        a, b, n = m.group(1), m.group(2), m.group(3)
        clauses.append(f"{a} == {n} * {b}")
        notes.append(f"{a} = {n} × {b}")

    # 未知位号提示（不阻断，仅提醒）
    if designators:
        known = set(designators)
        # 先去掉 10k / 47nF 这类数值，避免把单位当位号
        stripped = re.sub(rf"(?<![A-Za-z]){NUM}", " ", raw)
        for name in set(re.findall(IDENT, stripped)):
            if name not in known and name.lower() not in {"and", "or", "abs", "min", "max"}:
                notes.append(f"表达式引用了未选中的对象：{name}")

    if not clauses:
        return ParseResult(False, notes=["没有识别出可用的约束（支持：相等 / 区间 / 上下限 / 倍数）"])

    return ParseResult(True, expr=" and ".join(clauses), clauses=clauses, fields=_fields_from(raw), notes=notes)
