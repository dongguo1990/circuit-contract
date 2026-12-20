"""三键锚点解析。

为什么需要它：实测工程 16 个网络里 10 个是 `$1Nxxxx` 自动名，位号也会被重排，
所以"契约靠名字/ID 认对象"必然在改版后失效。这里用
  人读名（humanRef）+ 稳定 ID（uniqueId/primitiveId）+ 语义指纹（fingerprint）
三键回找，并把结果分成 EXACT / RENAMED / MOVED / AMBIGUOUS / MISSING。
只有前三者参与判定；后两者必须进 unresolved 并判 INCOMPLETE。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from .model import Anchor

EXACT = "EXACT"
RENAMED = "RENAMED"
MOVED = "MOVED"
AMBIGUOUS = "AMBIGUOUS"
MISSING = "MISSING"

RESOLVED = (EXACT, RENAMED, MOVED)

# 网络端点集合的相似度阈值：>= 0.8 视为"同一个网络换了名字"
NET_JACCARD_MIN = 0.8


def _norm(value: Any) -> str:
    return str(value or "").strip().casefold()


@dataclass
class Part:
    designator: str
    device: str
    unique_id: str | None = None
    primitive_id: str | None = None
    value: str | None = None
    footprint: str | None = None
    params: dict[str, str] = field(default_factory=dict)
    raw: dict[str, Any] = field(default_factory=dict)
    supplier_id: str | None = None
    manufacturer_id: str | None = None


@dataclass
class Snapshot:
    parts: list[Part] = field(default_factory=list)
    nets: dict[str, set[str]] = field(default_factory=dict)
    pcb: dict[str, Any] | None = None
    erc: dict[str, Any] | None = None

    def part_by_unique_id(self, uid: str) -> list[Part]:
        return [p for p in self.parts if p.unique_id == uid]

    def part_by_primitive_id(self, pid: str) -> list[Part]:
        return [p for p in self.parts if p.primitive_id == pid]

    def parts_by_designator(self, designator: str) -> list[Part]:
        return [p for p in self.parts if p.designator == designator]


@dataclass
class Resolution:
    status: str
    target: Any = None
    confidence: float = 0.0
    drift: bool = False
    candidates: list[Any] = field(default_factory=list)
    reason: str = ""

    @property
    def resolved(self) -> bool:
        return self.status in RESOLVED


def normalize_device(value: Any) -> str:
    return str(value or "").strip().lower()


def normalize_footprint(value: Any) -> str:
    return str(value or "").strip().lower().replace(" ", "")


def device_equivalent(a: Any, b: Any) -> bool:
    """型号等价：只允许"一侧带 LCSC 后缀、另一侧不带"。

    NE555DR == NE555DR_C7593    （换库同名料）
    NE555DR_C7593 != NE555DR_C7594（不同料号必须报漂移）
    """
    x, y = normalize_device(a), normalize_device(b)
    if x == y:
        return True
    strip = lambda s: re.sub(r"_c\d+$", "", s)
    return strip(x) == strip(y) and (x == strip(x) or y == strip(y))


def _endpoint_set(items: Any) -> set[str]:
    out: set[str] = set()
    for item in items or []:
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            out.add(f"{item[0]}.{item[1]}")
        elif isinstance(item, str):
            out.add(item)
    return out


def snapshot_from_baseline(data: dict[str, Any]) -> Snapshot:
    """把 baseline@0.2 抽取结果转成解析用快照。"""
    sch = data.get("schematic") or {}
    parts: list[Part] = []
    for raw in sch.get("parts") or []:
        parts.append(Part(
            designator=raw.get("designator") or "",
            device=raw.get("device") or raw.get("deviceName") or "",
            unique_id=raw.get("uniqueId") or raw.get("unique_id"),
            primitive_id=raw.get("primitiveId") or raw.get("primitive_id"),
            value=raw.get("value"),
            params=raw.get("params") or {},
            footprint=(raw.get("footprint") or {}).get("name")
            if isinstance(raw.get("footprint"), dict) else raw.get("footprint"),
            raw=raw,
            supplier_id=raw.get("supplierId") or raw.get("supplier_id"),
            manufacturer_id=raw.get("manufacturerId") or raw.get("manufacturer_id"),
        ))
    nets: dict[str, set[str]] = {}
    for name, eps in (sch.get("nets") or {}).items():
        nets[name] = _endpoint_set(eps)
    return Snapshot(parts=parts, nets=nets, pcb=data.get("pcb"), erc=data.get("erc"))


# --------------------------------------------------------------------------
# 指纹匹配
# --------------------------------------------------------------------------
def part_fingerprint_match(fp: dict[str, Any], part: Part) -> tuple[bool, float, list[str]]:
    """返回 (是否匹配, 置信度, 差异说明)。"""
    diffs: list[str] = []
    if not device_equivalent(fp.get("device"), part.device):
        return False, 0.0, [f"device 不同：{fp.get('device')!r} vs {part.device!r}"]

    score = 1.0
    if fp.get("value"):
        if part.value:
            if _norm(fp["value"]) != _norm(part.value):
                return False, 0.0, [f"value 不同：{fp.get('value')!r} vs {part.value!r}"]
        else:
            score -= 0.2
            diffs.append("快照缺少 value，无法比对")
    if fp.get("footprint"):
        if part.footprint:
            if _norm(fp["footprint"]) != _norm(part.footprint):
                return False, 0.0, [f"footprint 不同：{fp.get('footprint')!r} vs {part.footprint!r}"]
        else:
            score -= 0.1
            diffs.append("快照缺少 footprint，无法比对")
    return True, max(score, 0.0), diffs


def net_fingerprint_match(fp: dict[str, Any], endpoints: set[str]) -> tuple[bool, float]:
    want = _endpoint_set(fp.get("endpoints"))
    if not want:
        return False, 0.0
    inter = len(want & endpoints)
    union = len(want | endpoints)
    jac = inter / union if union else 0.0
    return jac >= NET_JACCARD_MIN, jac


# --------------------------------------------------------------------------
# 解析主流程
# --------------------------------------------------------------------------
def resolve(anchor: Anchor, snapshot: Snapshot) -> Resolution:
    fp = anchor.fingerprint
    kind = fp.get("kind")
    if kind == "part":
        return _resolve_part(anchor, snapshot)
    if kind == "net":
        return _resolve_net(anchor, snapshot)
    if kind == "board":
        if snapshot.pcb is None:
            return Resolution(MISSING, reason="工程内没有 PCB")
        return Resolution(EXACT, snapshot.pcb, 1.0)
    return Resolution(MISSING, reason=f"未知指纹类型 {kind!r}")


def _resolve_part(anchor: Anchor, snapshot: Snapshot) -> Resolution:
    fp = anchor.fingerprint
    human = anchor.human_ref

    if anchor.stable.unique_id:
        hits = snapshot.part_by_unique_id(anchor.stable.unique_id)
        if len(hits) == 1:
            ok, score, diffs = part_fingerprint_match(fp, hits[0])
            return Resolution(EXACT, hits[0], 1.0, drift=not ok,
                              reason="; ".join(diffs) if diffs else "uniqueId 命中")

    if anchor.stable.primitive_id:
        hits = snapshot.part_by_primitive_id(anchor.stable.primitive_id)
        if len(hits) == 1:
            ok, score, diffs = part_fingerprint_match(fp, hits[0])
            return Resolution(EXACT, hits[0], 0.98, drift=not ok,
                              reason="; ".join(diffs) if diffs else "primitiveId 命中")

    if human:
        hits = snapshot.parts_by_designator(human)
        if len(hits) == 1:
            ok, score, diffs = part_fingerprint_match(fp, hits[0])
            if ok:
                has_ids = bool(anchor.stable.unique_id or anchor.stable.primitive_id)
                same_ids = (anchor.stable.unique_id and hits[0].unique_id == anchor.stable.unique_id) \
                    or (anchor.stable.primitive_id and hits[0].primitive_id == anchor.stable.primitive_id)
                if not has_ids:
                    # 手写/知识包产出的契约常常只有位号+指纹，没有稳定 ID：
                    # 位号与指纹都对得上就是同一个对象，不应误报 MOVED。
                    return Resolution(EXACT, hits[0], 0.95 * score,
                                      reason="位号与指纹一致（未记录稳定 ID）")
                status = EXACT if same_ids else MOVED
                return Resolution(status, hits[0], 0.95 * score,
                                  reason="位号命中且指纹一致" if same_ids else "位号未变但对象被重建")
            return Resolution(EXACT, hits[0], 0.6, drift=True,
                              reason="位号命中但指纹漂移：" + "; ".join(diffs))
        if len(hits) > 1:
            return Resolution(AMBIGUOUS, candidates=hits,
                              reason=f"位号 {human!r} 命中多个对象")

    scored = []
    for part in snapshot.parts:
        ok, score, diffs = part_fingerprint_match(fp, part)
        if ok:
            scored.append((score, part, diffs))
    if len(scored) == 1:
        score, part, diffs = scored[0]
        status = RENAMED if part.designator != (human or "") else MOVED
        return Resolution(status, part, 0.8 * score,
                          reason="靠语义指纹找回（位号/ID 均已变化）" if status == RENAMED
                          else "靠语义指纹找回（同一位置号被重建）")
    if len(scored) > 1:
        scored.sort(key=lambda x: -x[0])
        return Resolution(AMBIGUOUS, candidates=[p for _, p, _ in scored],
                          reason=f"指纹命中 {len(scored)} 个候选，无法唯一确定")
    return Resolution(MISSING, reason="位号、ID、指纹均未命中")


def _resolve_net(anchor: Anchor, snapshot: Snapshot) -> Resolution:
    fp = anchor.fingerprint
    human = anchor.human_ref
    alias = set()
    if human:
        alias.add(human)
    for name in fp.get("aliases") or []:
        alias.add(name)

    for name in alias:
        if name in snapshot.nets:
            ok, jac = net_fingerprint_match(fp, snapshot.nets[name])
            if ok:
                return Resolution(EXACT, name, 1.0, reason="网络名命中且端点一致")
            # 同名但端点漂移：对象还在，交给判定器报违约
            return Resolution(EXACT, name, 0.7, drift=True,
                              reason=f"网络名命中但端点相似度仅 {jac:.2f}")

    want = _endpoint_set(fp.get("endpoints"))
    if not want:
        return Resolution(MISSING, reason="网络指纹缺少 endpoints")

    scored = []
    for name, eps in snapshot.nets.items():
        ok, jac = net_fingerprint_match(fp, eps)
        if ok:
            scored.append((jac, name))

    if len(scored) == 1:
        jac, name = scored[0]
        return Resolution(RENAMED, name, 0.8 * jac, reason="网络被改名，靠端点集合找回")
    if len(scored) > 1:
        return Resolution(AMBIGUOUS, candidates=[n for _, n in scored],
                          reason="多个网络的端点集合相近，无法唯一确定")
    return Resolution(MISSING, reason="没有任何网络的端点集合达到相似度阈值")


def resolve_all(contract: Any, snapshot: Snapshot) -> list[tuple[str, Resolution]]:
    """对每条启用的 lock 给出 (lock.id, Resolution)。"""
    out: list[tuple[str, Resolution]] = []
    for lock in contract.locks:
        if getattr(lock, "enabled", True) is False:
            continue
        out.append((lock.id, resolve(lock.anchor, snapshot)))
    return out
