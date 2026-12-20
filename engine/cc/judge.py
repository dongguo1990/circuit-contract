"""谓词求值与判定汇总。

设计原则：
1. 只有 EXACT / RENAMED / MOVED 参与求值；AMBIGUOUS / MISSING 直接进 UNRESOLVED，
   整体判 INCOMPLETE（fail-closed）；
2. 违反 hard → FAIL，违反 soft → WARN，advisory 不阻断；
3. 未实现的类型（需要 PCB 几何 / 基线差分）返回 SKIP 并写明原因，不假装通过。
"""
from __future__ import annotations

import re

from dataclasses import dataclass, field, replace
from typing import Any

from . import anchors as A
from .model import Lock

PASS = "PASS"
FAIL = "FAIL"
WARN = "WARN"
SKIP = "SKIP"
UNRESOLVED = "UNRESOLVED"

SEVERITY_RANK = {PASS: 0, SKIP: 0, WARN: 1, FAIL: 2, UNRESOLVED: 3}
EXIT_CODES = {PASS: 0, SKIP: 0, WARN: 3, FAIL: 1, UNRESOLVED: 2}


@dataclass
class EvalResult:
    lock_id: str
    type: str
    strength: str
    status: str
    detail: str = ""
    target: str | None = None
    evidence: dict[str, Any] = field(default_factory=dict)

    @property
    def blocking(self) -> bool:
        return self.status == FAIL


@dataclass
class Report:
    project: str
    results: list[EvalResult]

    @property
    def status(self) -> str:
        worst = PASS
        for r in self.results:
            if SEVERITY_RANK[r.status] > SEVERITY_RANK[worst]:
                worst = r.status
        return worst

    def counts(self) -> dict[str, int]:
        out = {PASS: 0, WARN: 0, FAIL: 0, SKIP: 0, UNRESOLVED: 0}
        for r in self.results:
            out[r.status] = out.get(r.status, 0) + 1
        return out

    @property
    def exit_code(self) -> int:
        return EXIT_CODES[self.status]


def _net_of_pin(nets: dict[str, set[str]], designator: str, pin: str) -> str | None:
    needle = f"{designator}.{pin}"
    for name, eps in nets.items():
        if needle in eps:
            return name
    return None


def _fail_or_warn(lock: Lock, detail: str, evidence: dict[str, Any]) -> EvalResult:
    status = FAIL if lock.strength == "hard" else WARN
    return EvalResult(lock.id, lock.type, lock.strength, status, detail, evidence=evidence)




def _eval_extra(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    """与扩展面板同步的 7 类：interface / power-tree / module / attested / claim / bom / erc-baseline。"""
    t = lock.type
    exp = lock.expect or {}
    if t == "interface":
        conn = str(exp.get("connector") or lock.anchor.human_ref or "")
        pins = exp.get("pins") or {}
        if not conn or not pins:
            return EvalResult(lock.id, t, lock.strength, SKIP, "接口契约需要 connector 与 pins")
        bad = []
        for pin in pins:
            got = _net_of_pin(snapshot.nets, conn, str(pin)) or "(未连接)"
            if str(got) != str(pins[pin]):
                bad.append(f"{pin}: {pins[pin]} → {got}")
        if bad:
            return EvalResult(lock.id, t, lock.strength, FAIL if lock.strength != "advisory" else WARN,
                              f"{conn} 接口定义变化：{'，'.join(bad)}")
        return EvalResult(lock.id, t, lock.strength, PASS, f"{conn} 的 {len(pins)} 个引脚定义一致")

    if t == "power-tree":
        rails = exp.get("rails") or []
        if not rails:
            return EvalResult(lock.id, t, lock.strength, SKIP, "未声明 rails（电源轨列表）")
        missing = [r for r in rails if r not in snapshot.nets]
        if missing:
            return EvalResult(lock.id, t, lock.strength, FAIL if lock.strength != "advisory" else WARN,
                              f"缺少电源轨：{', '.join(missing)}")
        return EvalResult(lock.id, t, lock.strength, PASS, f"电源轨 {len(rails)} 条均存在（域间直连未校验）")

    if t == "module":
        mem = exp.get("members") or []
        if not mem:
            return EvalResult(lock.id, t, lock.strength, SKIP, "expect.members 为空")
        refs = {p.designator for p in snapshot.parts}
        nets = set(snapshot.nets or {})
        missing = [m for m in mem if m not in refs and m not in nets]
        if missing:
            return EvalResult(lock.id, t, lock.strength, FAIL if lock.strength != "advisory" else WARN,
                              f"模块成员缺失：{', '.join(missing)}")
        return EvalResult(lock.id, t, lock.strength, PASS,
                          f"模块成员存在 {len(mem)}/{len(mem)}" + ("（allowNew 未校验）" if exp.get("allowNew") is False else ""))

    if t == "attested":
        return EvalResult(lock.id, t, lock.strength, PASS,
                          f"已验证戳：{exp.get('by', '')}" + (f"（{exp.get('note')}）" if exp.get("note") else ""))

    if t == "claim":
        return EvalResult(lock.id, t, lock.strength, PASS, f"知识断言：{str(exp.get('assert', ''))[:80]}")

    if t == "bom":
        if exp.get("maxUnitPrice") is not None or exp.get("minStock") is not None:
            return EvalResult(lock.id, t, lock.strength, SKIP,
                              "需要价格/库存数据（API 未提供）；当前只支持 supplierId（关键料号）校验")
        m = exp.get("supplierId")
        if isinstance(m, str) and lock.anchor.human_ref:
            m = {lock.anchor.human_ref: m}
        if not isinstance(m, dict) or not m:
            return EvalResult(lock.id, t, lock.strength, SKIP, "expect.supplierId 为空（需 {位号: 料号} 映射）")
        by_des = {p.designator: p for p in snapshot.parts}
        bad = []
        for ref, want in m.items():
            hit = by_des.get(ref)
            if not hit:
                bad.append(f"{ref} 不存在")
                continue
            if str(hit.supplier_id or "") != str(want):
                bad.append(f"{ref}: {want} → {hit.supplier_id or '(空)'}")
        if bad:
            return EvalResult(lock.id, t, lock.strength, FAIL if lock.strength != "advisory" else WARN,
                              f"关键料号变化：{'，'.join(bad)}")
        return EvalResult(lock.id, t, lock.strength, PASS,
                          f"{len(m)} 个关键料的料号一致（{', '.join(m)}）；未校验价格/库存")

    if t == "erc-baseline":
        erc = getattr(snapshot, "erc", None)
        if not erc:
            return EvalResult(lock.id, t, lock.strength, SKIP, "没有 ERC 结果（sch_Drc.check 不可用或返回非数组）")
        if exp.get("baselineCount") is None:
            return EvalResult(lock.id, t, lock.strength, SKIP, "未设置 baselineCount（请重新创建或审批基线）")
        base = int(exp.get("baselineCount"))
        allow = int(exp.get("maxNewViolations") or 0)
        total = int(erc.get("total", 0) or 0)
        if total - base > allow:
            return EvalResult(lock.id, t, lock.strength, FAIL if lock.strength != "advisory" else WARN,
                              f"ERC 违规 {total} > 基线 {base} + 允许 {allow}（新增 {total - base}；error {erc.get('errors', 0)} / warn {erc.get('warns', 0)}）")
        return EvalResult(lock.id, t, lock.strength, PASS,
                          f"ERC 违规 {total} ≤ 基线 {base} + 允许 {allow}（error {erc.get('errors', 0)} / warn {erc.get('warns', 0)}；整工程）")

    return EvalResult(lock.id, t, lock.strength, SKIP, f"未知类型 {t}")


def evaluate(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    if lock.type == "relation":
        return _eval_relation(lock, snapshot)
    if lock.type == "length-budget":
        return _eval_length_budget(lock, snapshot)
    if lock.type == "length-match":
        return _eval_length_match(lock, snapshot)
    if lock.type == "impedance":
        return _eval_impedance(lock, snapshot)
    if lock.type in ("envelope", "mounting-hole", "trace-width", "stackup", "safety-spacing", "placement", "diff-pair", "geometry-budget", "drc-baseline"):
        return _eval_geometry(lock, snapshot)
    if lock.type in ("interface", "power-tree", "module", "attested", "claim", "bom", "erc-baseline"):
        return _eval_extra(lock, snapshot)

    res = A.resolve(lock.anchor, snapshot)
    if not res.resolved:
        return EvalResult(
            lock.id, lock.type, lock.strength, UNRESOLVED,
            f"锚点未解析（{res.status}）：{res.reason}",
        )

    kind = lock.anchor.fingerprint.get("kind")
    handler = {
        "part": _eval_part,
        "net": _eval_net,
        "board": _eval_board,
    }.get(kind)
    if handler is None:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, f"未知锚点类型 {kind}")
    return handler(lock, snapshot, res)


# --------------------------------------------------------------------------
# part 类
# --------------------------------------------------------------------------
def _eval_part(lock: Lock, snapshot: A.Snapshot, res: A.Resolution) -> EvalResult:
    part: A.Part = res.target
    target = part.designator or "(无位号)"

    if lock.type == "identity":
        exp = lock.expect or {}
        constrain = exp.get("constrain")

        def want(field: str) -> bool:
            return (not constrain) or (field in constrain)

        diffs: list[str] = []
        if want("device") and exp.get("device") and not A.device_equivalent(exp["device"], part.device):
            diffs.append(f"型号 {exp['device']} → {part.device}")
        if want("footprint") and exp.get("footprint") and part.footprint:
            if A.normalize_footprint(exp["footprint"]) != A.normalize_footprint(part.footprint):
                diffs.append(f"封装 {exp['footprint']} → {part.footprint}")
        if want("supplierId") and exp.get("supplierId") and part.raw.get("supplierId"):
            if str(exp["supplierId"]) != str(part.raw.get("supplierId")):
                diffs.append(f"料号 {exp['supplierId']} → {part.raw.get('supplierId')}")

        has_value_spec = bool(exp.get("value"))
        if want("value") and has_value_spec and part.value:
            if str(exp["value"]).strip() != str(part.value).strip():
                diffs.append(f"参数值 {exp['value']} → {part.value}")

        cur_params = getattr(part, "params", None) or {}
        if want("params"):
            for key, want_value in (exp.get("params") or {}).items():
                got = cur_params.get(key)
                if got is not None and str(got) != str(want_value):
                    diffs.append(f"{key} {want_value} → {got}")

        if diffs:
            return _fail_or_warn(lock, "；".join(diffs), {"designator": target})

        if want("value") and not has_value_spec and part.value:
            return EvalResult(lock.id, lock.type, lock.strength, WARN,
                              "契约未约定参数值（旧契约），建议重新锁定", target)

        checked: list[str] = []
        if want("device") and exp.get("device"):
            checked.append(f"型号 {exp['device']}")
        if want("footprint") and exp.get("footprint"):
            checked.append(f"封装 {exp['footprint']}")
        if want("supplierId") and exp.get("supplierId"):
            checked.append(f"料号 {exp['supplierId']}")
        if want("value") and exp.get("value"):
            checked.append(f"参数值 {exp['value']}")
        if want("params") and exp.get("params"):
            checked.append("参数 " + "/".join(f"{k}={v}" for k, v in exp["params"].items()))

        if constrain:
            skipped = [f for f in ("device", "footprint", "supplierId", "value", "params") if not want(f)]
            detail = f"约束 {','.join(constrain)} 一致" + (f"（{'，'.join(checked)}）" if checked else "")
            if skipped:
                detail += f"；未约束 {','.join(skipped)}"
        else:
            detail = "型号/封装/参数一致" + (f"（{'，'.join(checked)}）" if checked else "")

        return EvalResult(lock.id, lock.type, lock.strength, PASS, detail, target)

    if lock.type == "presence":
        must = bool((lock.expect or {}).get("must", True))
        # 能解析到对象说明"存在"；must=False 的情况会在 resolve 之外单独处理
        if must:
            return EvalResult(lock.id, lock.type, lock.strength, PASS, "对象存在", target)
        return _fail_or_warn(lock, "该对象应被删除但仍存在", {"designator": target})

    if lock.type == "pin-assignment":
        pins = (lock.expect or {}).get("pins") or {}
        if not pins:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "expect.pins 为空", target)
        bad = []
        for pin, want_net in pins.items():
            got = _net_of_pin(snapshot.nets, part.designator, str(pin))
            if (got or "") != str(want_net):
                bad.append(f"{pin}: {want_net} → {got or '(未连接)'}")
        if bad:
            return _fail_or_warn(lock, "；".join(bad), {"designator": target})
        return EvalResult(lock.id, lock.type, lock.strength, PASS, "引脚归属一致", target)

    if lock.type == "note":
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          (lock.expect or {}).get("text", "")[:80], target)

    if lock.type in ("placement", "envelope", "keepout"):
        return EvalResult(lock.id, lock.type, lock.strength, SKIP,
                          "需要 PCB 坐标/包围盒，抽取值待补（W3）", target)

    return EvalResult(lock.id, lock.type, lock.strength, SKIP, f"{lock.type} 的求值尚未实现", target)


# --------------------------------------------------------------------------
# net 类
# --------------------------------------------------------------------------
def _eval_net(lock: Lock, snapshot: A.Snapshot, res: A.Resolution) -> EvalResult:
    net = str(res.target)
    have = snapshot.nets.get(net, set())
    fp = lock.anchor.fingerprint or {}
    want = {f"{d}.{p}" for d, p in (fp.get("endpoints") or [])}
    target = net

    if lock.type == "topology":
        exp = lock.expect or {}
        allow_add = bool(exp.get("allowAddedPins", False))
        allow_del = bool(exp.get("allowRemovedPins", False))
        added = have - want
        removed = want - have
        problems = []
        if added and not allow_add:
            problems.append(f"新增端点 {sorted(added)}")
        if removed and not allow_del:
            problems.append(f"缺失端点 {sorted(removed)}")
        if problems:
            return _fail_or_warn(lock, "；".join(problems), {"net": net})
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"{len(have)} 个端点与基线一致", target)

    if lock.type == "membership":
        exp = lock.expect or {}
        pins = {f"{d}.{p}" for d, p in (exp.get("pins") or [])}
        if not pins:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "expect.pins 为空")
        missing = pins - have
        extra = have - pins if exp.get("exact") else set()
        problems = []
        if missing:
            problems.append(f"缺少 {sorted(missing)}")
        if extra:
            problems.append(f"多出 {sorted(extra)}")
        if problems:
            return _fail_or_warn(lock, "；".join(problems), {"net": net})
        return EvalResult(lock.id, lock.type, lock.strength, PASS, "网络成员一致", target)

    if lock.type == "pin-assignment":
        exp = lock.expect or {}
        pins = exp.get("pins") or {}
        if not pins or not lock.anchor.human_ref:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "缺 expect.pins 或位号")
        bad = []
        for pin, want_net in pins.items():
            got = _net_of_pin(snapshot.nets, lock.anchor.human_ref, str(pin))
            if (got or "") != str(want_net):
                bad.append(f"{pin}: {want_net} → {got}")
        if bad:
            return _fail_or_warn(lock, "；".join(bad), {"designator": lock.anchor.human_ref})
        return EvalResult(lock.id, lock.type, lock.strength, PASS, "引脚归属一致", target)

    if lock.type == "decoupling":
        need = int((lock.expect or {}).get("minCaps", 0) or 0)
        caps = sorted({ep.split(".")[0] for ep in have if ep.upper().startswith("C")})
        if len(caps) < need:
            return _fail_or_warn(lock, f"去耦电容 {len(caps)} < 要求 {need}（{caps}）", {"net": net})
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"去耦电容 {len(caps)} ≥ {need}（{caps}）", target)

    if lock.type in ("diff-pair", "length-budget"):
        return EvalResult(lock.id, lock.type, lock.strength, SKIP,
                          "需要 PCB 走线长度/差分对数据（W3）", target)

    return EvalResult(lock.id, lock.type, lock.strength, SKIP, f"{lock.type} 的求值尚未实现", target)


# --------------------------------------------------------------------------
# board 类
# --------------------------------------------------------------------------
def _eval_board(lock: Lock, snapshot: A.Snapshot, res: A.Resolution) -> EvalResult:
    if lock.type == "drc-baseline":
        return EvalResult(lock.id, lock.type, lock.strength, SKIP,
                          "需要 vs 基线做差（W3 接 baseline 参数）", "PCB")
    if lock.type == "stackup":
        return EvalResult(lock.id, lock.type, lock.strength, SKIP,
                          "需要板框/叠层数据（W3）", "PCB")
    return EvalResult(lock.id, lock.type, lock.strength, SKIP, f"{lock.type} 的求值尚未实现", "PCB")


def _subject_members(lock: Lock) -> list[dict[str, Any]]:
    subj = lock.subject or {}
    members = subj.get("members") or []
    return members if isinstance(members, list) else []


def _member_lock(lock: Lock, member: dict[str, Any]) -> Lock:
    """把 subject 的一个成员展开成临时 Lock，复用单对象求值。"""
    from .model import Anchor, StableIds

    anchor_raw = member.get("anchor") or {}
    stable_raw = anchor_raw.get("stable") or {}
    return replace(
        lock,
        anchor=Anchor(
            human_ref=anchor_raw.get("humanRef") or member.get("ref"),
            stable=StableIds(
                unique_id=stable_raw.get("uniqueId"),
                primitive_id=stable_raw.get("primitiveId"),
            ),
            fingerprint=anchor_raw.get("fingerprint") or {},
        ),
        expect=member.get("expect") or lock.expect,
    )


def evaluate_members(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    """多对象契约：逐个成员判定，整体取最差状态。"""
    members = _subject_members(lock)
    if len(members) <= 1:
        return evaluate(lock, snapshot)

    rows = [evaluate(_member_lock(lock, m), snapshot) for m in members]

    worst = PASS
    for row in rows:
        if SEVERITY_RANK[row.status] > SEVERITY_RANK[worst]:
            worst = row.status

    target = "+".join(str(m.get("ref") or "") for m in members)
    detail = "；".join(f"{m.get('ref')}: {r.detail}" for m, r in zip(members, rows))
    return EvalResult(lock.id, lock.type, lock.strength, worst, detail, target=target)


# --------------------------------------------------------------------------
# 关联性约束：多对象数值表达式
# --------------------------------------------------------------------------
_VALUE_RE = re.compile(r"^\s*([0-9]*\.?[0-9]+)\s*([pnuµmkKMGT]?)\s*([A-Za-zΩ]*)\s*$")
_MULT = {
    "p": 1e-12, "n": 1e-9, "u": 1e-6, "µ": 1e-6, "m": 1e-3,
    "": 1.0, "k": 1e3, "K": 1e3, "M": 1e6, "G": 1e9, "T": 1e12,
}


def parse_value(text: str | None) -> float | None:
    """把 '47nF' / '10k' / '4.7M' / '100' 解析成 SI 数值。"""
    if text is None:
        return None
    m = _VALUE_RE.match(str(text))
    if not m:
        return None
    num, prefix, _unit = m.groups()
    mult = _MULT.get(prefix)
    if mult is None:
        return None
    return float(num) * mult


_ALLOWED_NODES = (
    "Expression", "BinOp", "UnaryOp", "Compare", "BoolOp", "Call", "Constant",
    "Name", "Add", "Sub", "Mult", "Div", "Pow", "Mod", "UAdd", "USub",
    "Eq", "NotEq", "Lt", "LtE", "Gt", "GtE", "And", "Or", "Load",
)
_ALLOWED_FUNCS = {"abs": abs, "min": min, "max": max, "round": round}


def eval_expression(expr: str, variables: dict[str, float]) -> float | bool:
    """受限表达式求值：只允许算术、比较、布尔与 4 个函数。"""
    import ast

    tree = ast.parse(expr, mode="eval")
    for node in ast.walk(tree):
        if type(node).__name__ not in _ALLOWED_NODES:
            raise ValueError(f"表达式包含不允许的语法：{type(node).__name__}")
        if isinstance(node, ast.Name) and node.id not in variables and node.id not in _ALLOWED_FUNCS:
            raise ValueError(f"表达式引用了未知对象：{node.id}")

    def _ev(n):
        if isinstance(n, ast.Expression):
            return _ev(n.body)
        if isinstance(n, ast.Constant):
            return n.value
        if isinstance(n, ast.Name):
            if n.id in variables:
                return variables[n.id]
            if n.id in _ALLOWED_FUNCS:
                return _ALLOWED_FUNCS[n.id]
            raise ValueError(f"未知标识符 {n.id}")
        if isinstance(n, ast.UnaryOp):
            v = _ev(n.operand)
            return +v if isinstance(n.op, ast.UAdd) else -v
        if isinstance(n, ast.BinOp):
            a, b = _ev(n.left), _ev(n.right)
            return {
                ast.Add: lambda: a + b, ast.Sub: lambda: a - b,
                ast.Mult: lambda: a * b, ast.Div: lambda: a / b,
                ast.Pow: lambda: a ** b, ast.Mod: lambda: a % b,
            }[type(n.op)]()
        if isinstance(n, ast.BoolOp):
            vals = [_ev(v) for v in n.values]
            return all(vals) if isinstance(n.op, ast.And) else any(vals)
        if isinstance(n, ast.Compare):
            left = _ev(n.left)
            for op, comparator in zip(n.ops, n.comparators):
                right = _ev(comparator)
                ok = {
                    ast.Eq: left == right, ast.NotEq: left != right,
                    ast.Lt: left < right, ast.LtE: left <= right,
                    ast.Gt: left > right, ast.GtE: left >= right,
                }[type(op)]
                if not ok:
                    return False
                left = right
            return True
        if isinstance(n, ast.Call):
            fn = _ev(n.func)
            return fn(*[_ev(a) for a in n.args])
        raise ValueError(f"不支持的节点 {type(n).__name__}")

    return _ev(tree)


_IDENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


_NUM_WITH_PREFIX = re.compile(r"(?<![A-Za-z0-9_])([0-9]+(?:\.[0-9]+)?)([pnuµmkKMGT])([A-Za-zΩ]*)")


def _normalize_numbers(expr: str) -> str:
    """把表达式里的 20k / 4.7M / 47nF 这类写法换成纯数值，便于安全求值。"""
    def repl(m):
        num, prefix, _unit = m.groups()
        mult = _MULT.get(prefix)
        if mult is None:
            return m.group(0)
        return repr(float(num) * mult)

    return _NUM_WITH_PREFIX.sub(repl, expr)


def _eval_relation(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    exp = lock.expect or {}
    expr = str(exp.get("expr") or "").strip()
    desc = str(exp.get("desc") or "")
    if not expr:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, "expect.expr 为空")

    norm_expr = _normalize_numbers(expr)
    call_names = set(re.findall(r"([A-Za-z_][A-Za-z0-9_]*)\s*\(", norm_expr))
    bare = re.sub(r"\.[A-Za-z_][A-Za-z0-9_]*", "", norm_expr)  # 去掉属性访问，避免把 os 当对象
    bare = re.sub(r"'[^']*'|\"[^\"]*\"", "", bare)  # 去掉字符串字面量
    names = [
        n for n in _IDENT_RE.findall(bare)
        if n not in _ALLOWED_FUNCS and n not in call_names
    ]
    variables: dict[str, float] = {}
    missing: list[str] = []
    unparsed: list[str] = []

    for name in dict.fromkeys(names):
        matches = [p for p in snapshot.parts if (p.designator or "") == name]
        if not matches:
            missing.append(name)
            continue
        value = parse_value(matches[0].value)
        if value is None:
            unparsed.append(f"{name}={matches[0].value!r}")
            continue
        variables[name] = value

    if missing or unparsed:
        parts = []
        if missing:
            parts.append("找不到对象：" + ", ".join(missing))
        if unparsed:
            parts.append("参数值无法解析：" + ", ".join(unparsed))
        return EvalResult(lock.id, lock.type, lock.strength, UNRESOLVED, "；".join(parts))

    try:
        result = eval_expression(norm_expr, variables)
    except Exception as exc:  # noqa: BLE001
        return EvalResult(lock.id, lock.type, lock.strength, FAIL, f"表达式求值失败：{exc}")

    shown = ", ".join(f"{k}={v:g}" for k, v in variables.items())
    detail = (desc + "；" if desc else "") + f"{expr} → {'成立' if result else '不成立'}（{shown}）"
    if bool(result):
        return EvalResult(lock.id, lock.type, lock.strength, PASS, detail)
    return _fail_or_warn(lock, detail, {"expr": expr, "variables": variables})


def _eval_geometry(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    """板级几何：外包络 / 安装孔 / 走线宽度。数据缺失时 SKIP（不假装通过）。"""
    pcb = snapshot.pcb or {}
    if not pcb:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, "没有 PCB 几何数据（需先读取 PCB）")

    exp = lock.expect or {}

    if lock.type == "placement":
        pos_map = pcb.get("positions") or {}
        ref = lock.anchor.human_ref or ""
        pos = pos_map.get(ref)
        if not pos:
            return EvalResult(lock.id, lock.type, lock.strength, UNRESOLVED, f"PCB 上找不到 {ref}")
        tol = float(exp.get("tolMm", exp.get("toleranceMm", 0.5)) or 0.5)
        bad: list[str] = []
        if exp.get("x") is not None and abs(float(pos.get("x", 0)) - float(exp["x"])) > tol:
            bad.append(f"X {exp['x']} → {pos.get('x')} mm")
        if exp.get("y") is not None and abs(float(pos.get("y", 0)) - float(exp["y"])) > tol:
            bad.append(f"Y {exp['y']} → {pos.get('y')} mm")
        if exp.get("rotation") is not None and pos.get("rot") is not None:
            d = abs((float(pos.get("rot", 0)) - float(exp["rotation"]) + 360) % 360)
            if min(d, 360 - d) > 1.0:
                bad.append(f"旋转 {exp['rotation']} → {pos.get('rot')}")
        if bad:
            return _fail_or_warn(lock, "；".join(bad), {"position": pos})
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"{ref} 位置 ({pos.get('x')}, {pos.get('y')}) mm 未移动（容差 {tol}mm）", ref)

    if lock.type == "envelope":
        bbox = pcb.get("bbox") or {}
        if not bbox:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "PCB 缺少外包络")
        tol = float(exp.get("tolerance", 0.05) or 0.05)
        bad = []
        for key, label in (("width", "宽"), ("height", "高")):
            want = exp.get(key)
            got = bbox.get(key)
            if want is None or got is None:
                continue
            if abs(float(got) - float(want)) > abs(float(want)) * tol + 1e-6:
                bad.append(f"{label} {want} → {got}")
        if bad:
            return _fail_or_warn(lock, "；".join(bad), {"bbox": bbox})
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"外包络 {bbox.get('width')}×{bbox.get('height')} mm 在容差内", "PCB")

    if lock.type == "mounting-hole":
        holes = pcb.get("mountingHoles") or {}
        if not holes:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "未识别到安装孔数据")
        want_count = int(exp.get("count", 0) or 0)
        got_count = int(holes.get("count", 0) or 0)
        if got_count != want_count:
            return _fail_or_warn(lock, f"安装孔数量 {want_count} → {got_count}", holes)
        min_d = exp.get("minDiameter")
        max_d = exp.get("maxDiameter")
        diams = holes.get("diameters") or []
        if min_d is not None and diams and min(diams) < float(min_d) - 1e-6:
            return _fail_or_warn(lock, f"孔径 {min(diams):.2f} < 下限 {min_d}", holes)
        if max_d is not None and diams and max(diams) > float(max_d) + 1e-6:
            return _fail_or_warn(lock, f"孔径 {max(diams):.2f} > 上限 {max_d}", holes)

        # 位置：约定孔位与当前孔位逐个比较（允许 tolerance，默认 0.5mm）
        want_holes = exp.get("holes") or []
        got_holes = holes.get("holes") or []
        if want_holes and got_holes:
            tol = float(exp.get("tolerance", 0.5) or 0.5)
            problems: list[str] = []
            if len(want_holes) != len(got_holes):
                problems.append(f"安装孔数量 {len(want_holes)} → {len(got_holes)}")
            else:
                for w, g in zip(want_holes, got_holes):
                    dist = ((float(g.get("x", 0)) - float(w.get("x", 0))) ** 2
                            + (float(g.get("y", 0)) - float(w.get("y", 0))) ** 2) ** 0.5
                    if dist > tol + 1e-6:
                        problems.append(f"孔位偏移 {dist:.2f} mm（容差 {tol}mm）")
                    if w.get("d") is not None and g.get("d") is not None and abs(float(g["d"]) - float(w["d"])) > 1e-6:
                        problems.append(f"孔径 {w['d']} → {g['d']}")
            if problems:
                return _fail_or_warn(lock, "；".join(problems), holes)

        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"安装孔 {got_count} 个（孔径 {diams}，孔位一致）", "PCB")

    if lock.type == "diff-pair":
        lens = pcb.get("netLengths") or {}
        members = exp.get("members") or []
        if len(members) < 2:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "expect.members 需要 2 个网络")
        missing = [n for n in members if n not in lens]
        if missing:
            return EvalResult(lock.id, lock.type, lock.strength, UNRESOLVED, f"网络没有走线长度：{', '.join(missing)}")
        skew = abs(float(lens[members[0]]) - float(lens[members[1]]))
        max_skew = float(exp.get("maxSkewMil", 50) or 50)
        if skew > max_skew + 1e-6:
            return _fail_or_warn(lock, f"{members[0]} vs {members[1]} 偏斜 {skew:.1f} mil > {max_skew} mil", {"skewMil": skew})
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"差分对偏斜 {skew:.1f} mil ≤ {max_skew} mil", "+".join(members))

    if lock.type == "geometry-budget":
        bad: list[str] = []
        via_count = int((pcb.get("counts") or {}).get("vias", 0) or 0)
        if exp.get("maxViaCount") is not None and via_count > int(exp["maxViaCount"]):
            bad.append(f"过孔 {via_count} > 上限 {exp['maxViaCount']}")
        lens = pcb.get("netLengths") or {}
        max_len = max([float(v) for v in lens.values()] or [0.0])
        if exp.get("maxLengthMil") is not None and max_len > float(exp["maxLengthMil"]) + 1e-6:
            bad.append(f"最长网络 {max_len:.0f} mil > 上限 {exp['maxLengthMil']}")
        if bad:
            return _fail_or_warn(lock, "；".join(bad), pcb.get("counts") or {})
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"过孔 {via_count} 个，最长网络 {max_len:.0f} mil（在预算内）", "PCB")

    if lock.type == "drc-baseline":
        drc = pcb.get("drc") or {}
        if not drc:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "没有 DRC 结果")
        total = int(drc.get("totalCount", 0) or 0)
        max_new = int(exp.get("maxNewViolations", 0) or 0)
        if total > max_new:
            return _fail_or_warn(lock, f"DRC 违规 {total} 条 > 允许新增 {max_new}", drc)
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"DRC 违规 {total} 条 ≤ 允许 {max_new}", "PCB")

    if lock.type == "stackup":
        st = pcb.get("stackup") or {}
        if not st:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "PCB 缺少叠层数据")
        bad: list[str] = []
        want_layers = exp.get("layers", exp.get("copperLayers"))
        if want_layers is not None and int(st.get("copperLayers", 0)) != int(want_layers):
            bad.append(f"铜层数 {want_layers} → {st.get('copperLayers')}")
        if exp.get("thicknessMm") is not None and st.get("totalThickness") is not None:
            if abs(float(st["totalThickness"]) - float(exp["thicknessMm"])) > 0.05:
                bad.append(f"板厚 {exp['thicknessMm']} → {st['totalThickness']} mm")
        if exp.get("widthMm") is not None and bbox.get("width") is not None:
            if abs(float(bbox["width"]) - float(exp["widthMm"])) > 0.05:
                bad.append(f"板宽 {exp['widthMm']} → {bbox['width']}")
        if exp.get("heightMm") is not None and bbox.get("height") is not None:
            if abs(float(bbox["height"]) - float(exp["heightMm"])) > 0.05:
                bad.append(f"板高 {exp['heightMm']} → {bbox['height']}")
        if bad:
            return _fail_or_warn(lock, "；".join(bad), st)
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"叠层 {st.get('copperLayers')} 层铜（总 {st.get('layerCount')} 层，板厚 {st.get('totalThickness')} mm）", "PCB")

    if lock.type == "safety-spacing":
        drc = pcb.get("drc") or {}
        if not drc:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "没有 DRC 结果")
        violations = drc.get("spacingViolations") or []
        if violations:
            return _fail_or_warn(lock, f"DRC 间距违规 {len(violations)} 条：{violations[0]}", drc)
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          "DRC 未报告间距/间距类违规", "PCB")

    if lock.type == "trace-width":
        tw = pcb.get("traceWidth") or {}
        if not tw:
            return EvalResult(lock.id, lock.type, lock.strength, SKIP, "PCB 缺少线段宽度数据")
        lo = exp.get("min")
        hi = exp.get("max")
        got_min = tw.get("min")
        got_max = tw.get("max")
        bad = []
        if lo is not None and got_min is not None and float(got_min) < float(lo) - 1e-6:
            bad.append(f"最小线宽 {got_min} < 下限 {lo}")
        if hi is not None and got_max is not None and float(got_max) > float(hi) + 1e-6:
            bad.append(f"最大线宽 {got_max} > 上限 {hi}")
        if bad:
            return _fail_or_warn(lock, "；".join(bad), tw)
        return EvalResult(lock.id, lock.type, lock.strength, PASS,
                          f"线宽区间 {got_min}~{got_max} mm", "PCB")

    return EvalResult(lock.id, lock.type, lock.strength, SKIP, f"{lock.type} 的几何判定未实现")


def _eval_length_budget(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    pcb = snapshot.pcb or {}
    lens = pcb.get("netLengths") or {}
    if not lens:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, "没有 PCB 网络长度数据")

    net = (lock.anchor.fingerprint or {}).get("name") or lock.anchor.human_ref or ""
    if not net:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, "契约未指定网络名")

    got = lens.get(net)
    if got is None:
        return EvalResult(lock.id, lock.type, lock.strength, UNRESOLVED, f"网络 {net} 没有走线长度")

    exp = lock.expect or {}
    problems: list[str] = []
    if exp.get("maxMil") is not None and got > float(exp["maxMil"]) + 1e-6:
        problems.append(f"长度 {got:.1f} mil > 上限 {exp['maxMil']} mil")
    if exp.get("minMil") is not None and got < float(exp["minMil"]) - 1e-6:
        problems.append(f"长度 {got:.1f} mil < 下限 {exp['minMil']} mil")
    if problems:
        return _fail_or_warn(lock, "；".join(problems), {"net": net, "lengthMil": got})
    return EvalResult(lock.id, lock.type, lock.strength, PASS,
                      f"网络 {net} 长度 {got:.1f} mil 在预算内", net)


def _eval_length_match(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    pcb = snapshot.pcb or {}
    lens = pcb.get("netLengths") or {}
    if not lens:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, "没有 PCB 网络长度数据")

    exp = lock.expect or {}
    nets = exp.get("nets") or []
    if len(nets) < 2:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, "等长组至少需要 2 个网络")

    missing = [n for n in nets if n not in lens]
    if missing:
        return EvalResult(lock.id, lock.type, lock.strength, UNRESOLVED, f"网络没有走线长度：{', '.join(missing)}")

    mm = {n: float(lens[n]) * 0.0254 for n in nets}
    spread = max(mm.values()) - min(mm.values())
    tol = float(exp.get("toleranceMm", 5) or 5)
    detail = "，".join(f"{n}={mm[n]:.1f}mm" for n in nets)
    if spread > tol + 1e-6:
        return _fail_or_warn(lock, f"长度差 {spread:.1f}mm > 容差 {tol}mm（{detail}）", {"nets": mm, "spread": spread})
    return EvalResult(lock.id, lock.type, lock.strength, PASS,
                      f"长度差 {spread:.1f}mm ≤ 容差 {tol}mm（{detail}）", "+".join(nets))


def _eval_impedance(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
    pcb = snapshot.pcb or {}
    imp = pcb.get("impedance") or {}
    if not imp or imp.get("ohm") is None:
        return EvalResult(lock.id, lock.type, lock.strength, SKIP, "缺少叠层/线宽，无法估算阻抗")

    exp = lock.expect or {}
    want = float(exp.get("ohm", 50))
    got = float(imp["ohm"])
    tol = float(exp.get("tolerance", 0.15) or 0.15)
    if abs(got - want) > want * tol + 1e-6:
        return _fail_or_warn(lock, f"估算阻抗 {got:.1f}Ω 与约定 {want}Ω 偏差 {(got - want) / want * 100:.1f}%（近似微带模型）", imp)
    return EvalResult(lock.id, lock.type, lock.strength, PASS,
                      f"估算阻抗 {got:.1f}Ω（约定 {want}Ω，近似微带模型）", imp.get("net") or "PCB")


def judge(contract: Any, snapshot: A.Snapshot) -> Report:
    results: list[EvalResult] = []
    for lock in contract.locks:
        if getattr(lock, "enabled", True) is False:
            continue
        results.append(evaluate_members(lock, snapshot))
    project = contract.project.get("name") or contract.project.get("uuid") or ""
    return Report(project=str(project), results=results)
