"""谓词求值与判定汇总。

设计原则：
1. 只有 EXACT / RENAMED / MOVED 参与求值；AMBIGUOUS / MISSING 直接进 UNRESOLVED，
   整体判 INCOMPLETE（fail-closed）；
2. 违反 hard → FAIL，违反 soft → WARN，advisory 不阻断；
3. 未实现的类型（需要 PCB 几何 / 基线差分）返回 SKIP 并写明原因，不假装通过。
"""
from __future__ import annotations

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


def evaluate(lock: Lock, snapshot: A.Snapshot) -> EvalResult:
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
        diffs: list[str] = []
        if exp.get("device") and not A.device_equivalent(exp["device"], part.device):
            diffs.append(f"型号 {exp['device']} → {part.device}")
        if exp.get("footprint") and part.footprint:
            if A.normalize_footprint(exp["footprint"]) != A.normalize_footprint(part.footprint):
                diffs.append(f"封装 {exp['footprint']} → {part.footprint}")
        # 参数值（元件 Value，如 47nF / 10k）
        has_value_spec = bool(exp.get("value"))
        if has_value_spec and part.value:
            if str(exp["value"]).strip() != str(part.value).strip():
                diffs.append(f"参数值 {exp['value']} → {part.value}")

        # 关键参数（容差 / 耐压 / 温度系数…）：只比较契约里明确写了的键
        cur_params = getattr(part, "params", None) or {}
        for key, want in (exp.get("params") or {}).items():
            got = cur_params.get(key)
            if got is not None and str(got) != str(want):
                diffs.append(f"{key} {want} → {got}")

        if diffs:
            return _fail_or_warn(lock, "；".join(diffs), {"designator": target})

        if not has_value_spec and part.value:
            return EvalResult(lock.id, lock.type, lock.strength, WARN,
                              "契约未约定参数值（旧契约），建议重新锁定", target)

        return EvalResult(lock.id, lock.type, lock.strength, PASS, "型号/封装/参数一致", target)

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


def judge(contract: Any, snapshot: A.Snapshot) -> Report:
    results: list[EvalResult] = []
    for lock in contract.locks:
        if getattr(lock, "enabled", True) is False:
            continue
        results.append(evaluate_members(lock, snapshot))
    project = contract.project.get("name") or contract.project.get("uuid") or ""
    return Report(project=str(project), results=results)
