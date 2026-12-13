"""contract@0.3 数据模型与结构校验。

设计取舍：JSON Schema（schemas/contract-0.3.schema.json）负责编辑器/CI 的
结构提示；这里负责"可执行的结构校验"，并额外做 schema 表达不了的三件事：
  1. type 必须在注册表里；
  2. expect 的必填字段按类型校验（registry）；
  3. lock.id 唯一、waiver 必须指向已存在的 lock。
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import registry

SCHEMA_ID = "circuit-contract/contract@0.3"
TOP_KEYS = {"schema", "version", "project", "baseline", "locks", "waivers", "meta", "updatedAt"}
LOCK_KEYS = {
    "id", "type", "title", "strength", "scope", "enabled",
    "anchor", "expect", "provenance", "subject",
}
ANCHOR_KEYS = {"humanRef", "stable", "fingerprint"}
STABLE_KEYS = {"uniqueId", "primitiveId"}
FP_KEYS = {
    "part": {"kind", "device", "value", "footprint", "pins"},
    "net": {"kind", "aliases", "endpoints"},
    "board": {"kind", "name"},
}
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


@dataclass
class Issue:
    path: str
    message: str

    def __str__(self) -> str:
        return f"{self.path}: {self.message}"


@dataclass
class StableIds:
    unique_id: str | None = None
    primitive_id: str | None = None


@dataclass
class Anchor:
    human_ref: str | None
    stable: StableIds
    fingerprint: dict[str, Any]


@dataclass
class Lock:
    id: str
    type: str
    strength: str
    anchor: Anchor
    expect: dict[str, Any]
    provenance: dict[str, Any]
    title: str | None = None
    scope: str | None = None
    enabled: bool = True
    # 契约主体：多对象时 members 长度 > 1；单对象时可为空（退回 anchor）
    subject: dict[str, Any] | None = None

    @property
    def type_def(self) -> registry.ContractType:
        return registry.get(self.type)


@dataclass
class Contract:
    project: dict[str, Any]
    locks: list[Lock]
    waivers: list[dict[str, Any]] = field(default_factory=list)
    baseline: dict[str, Any] | None = None
    version: str | None = None
    meta: dict[str, Any] = field(default_factory=dict)

    def lock(self, lock_id: str) -> Lock:
        for item in self.locks:
            if item.id == lock_id:
                return item
        raise KeyError(lock_id)


# --------------------------------------------------------------------------
# 解析（容错，尽量多收集错误）
# --------------------------------------------------------------------------
def _issues(data: Any) -> list[Issue]:
    out: list[Issue] = []
    if not isinstance(data, dict):
        return [Issue("$", "契约根必须是对象")]

    for key in data:
        if key not in TOP_KEYS:
            out.append(Issue(f"$.{key}", f"未知顶层字段（允许：{sorted(TOP_KEYS)}）"))

    if data.get("schema") != SCHEMA_ID:
        out.append(Issue("$.schema", f"必须为 {SCHEMA_ID!r}，实际 {data.get('schema')!r}"))

    project = data.get("project")
    if not isinstance(project, dict) or not project.get("uuid"):
        out.append(Issue("$.project.uuid", "必填，且工程 uuid 不能为空"))

    locks = data.get("locks")
    if not isinstance(locks, list):
        out.append(Issue("$.locks", "必须是数组"))
        return out

    seen: set[str] = set()
    for i, lock in enumerate(locks):
        p = f"$.locks[{i}]"
        if not isinstance(lock, dict):
            out.append(Issue(p, "必须是对象"))
            continue
        for key in lock:
            if key not in LOCK_KEYS:
                out.append(Issue(f"{p}.{key}", f"未知字段（允许：{sorted(LOCK_KEYS)}）"))

        lid = lock.get("id")
        if not isinstance(lid, str) or not ID_RE.match(lid):
            out.append(Issue(f"{p}.id", "必填，且需匹配 ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"))
        elif lid in seen:
            out.append(Issue(f"{p}.id", f"id 重复：{lid}"))
        else:
            seen.add(lid)

        tname = lock.get("type")
        tdef = None
        if not isinstance(tname, str):
            out.append(Issue(f"{p}.type", "必填，且必须是字符串"))
        else:
            try:
                tdef = registry.get(tname)
            except KeyError as exc:
                out.append(Issue(f"{p}.type", str(exc)))

        strength = lock.get("strength")
        if strength not in registry.STRENGTHS:
            out.append(Issue(f"{p}.strength", f"必须是 {registry.STRENGTHS} 之一"))
        scope = lock.get("scope")
        if scope is not None and scope not in registry.SCOPES:
            out.append(Issue(f"{p}.scope", f"必须是 {registry.SCOPES} 之一"))

        out.extend(_anchor_issues(lock.get("anchor"), f"{p}.anchor"))

        prov = lock.get("provenance")
        if not isinstance(prov, dict) or prov.get("how") not in registry.PROVENANCE_HOWS:
            out.append(Issue(f"{p}.provenance.how",
                             f"必填，且必须是 {registry.PROVENANCE_HOWS} 之一"))

        expect = lock.get("expect")
        if not isinstance(expect, dict):
            out.append(Issue(f"{p}.expect", "必须是对象"))
        elif tdef is not None:
            for msg in tdef.validate_expect(expect):
                out.append(Issue(f"{p}.expect", msg))

    lock_ids = {l.get("id") for l in locks if isinstance(l, dict)}
    for i, w in enumerate(data.get("waivers") or []):
        p = f"$.waivers[{i}]"
        if not isinstance(w, dict):
            out.append(Issue(p, "必须是对象"))
            continue
        if w.get("lock") not in lock_ids:
            out.append(Issue(f"{p}.lock", f"指向不存在的 lock：{w.get('lock')!r}"))
        if not w.get("reason"):
            out.append(Issue(f"{p}.reason", "豁免必须写理由"))
        if not w.get("by"):
            out.append(Issue(f"{p}.by", "豁免必须记录批准人"))
    return out


def _anchor_issues(anchor: Any, path: str) -> list[Issue]:
    out: list[Issue] = []
    if not isinstance(anchor, dict):
        return [Issue(path, "必填，且必须是对象")]
    for key in anchor:
        if key not in ANCHOR_KEYS:
            out.append(Issue(f"{path}.{key}", f"未知字段（允许：{sorted(ANCHOR_KEYS)}）"))
    stable = anchor.get("stable")
    if stable is not None:
        if not isinstance(stable, dict):
            out.append(Issue(f"{path}.stable", "必须是对象"))
        else:
            for key in stable:
                if key not in STABLE_KEYS:
                    out.append(Issue(f"{path}.stable.{key}", "未知字段"))
    fp = anchor.get("fingerprint")
    if not isinstance(fp, dict):
        out.append(Issue(f"{path}.fingerprint", "必填，且必须是对象"))
        return out
    kind = fp.get("kind")
    if kind not in FP_KEYS:
        out.append(Issue(f"{path}.fingerprint.kind", f"必须是 {sorted(FP_KEYS)} 之一"))
        return out
    for key in fp:
        if key not in FP_KEYS[kind]:
            out.append(Issue(f"{path}.fingerprint.{key}", f"{kind} 指纹不允许该字段"))
    if kind == "part":
        if not fp.get("device"):
            out.append(Issue(f"{path}.fingerprint.device", "part 指纹必须给出 device"))
    elif kind == "net":
        eps = fp.get("endpoints")
        if not isinstance(eps, list) or len(eps) < 2:
            out.append(Issue(f"{path}.fingerprint.endpoints",
                             "net 指纹至少需要 2 个端点 [[位号, 引脚号], ...]"))
    return out


def validate(data: Any) -> list[Issue]:
    return _issues(data)


# --------------------------------------------------------------------------
# 载入
# --------------------------------------------------------------------------
def load(path: str | Path) -> tuple[Contract | None, list[Issue]]:
    p = Path(path)
    text = p.read_text(encoding="utf-8-sig")
    if p.suffix.lower() in (".yaml", ".yml"):
        import yaml  # 局部导入：不装 PyYAML 时 JSON 仍然可用
        data = yaml.safe_load(text)
    else:
        data = json.loads(text)

    issues = validate(data)
    if issues:
        return None, issues

    locks = []
    for raw in data["locks"]:
        anchor_raw = raw["anchor"]
        stable_raw = anchor_raw.get("stable") or {}
        locks.append(Lock(
            id=raw["id"],
            type=raw["type"],
            strength=raw["strength"],
            anchor=Anchor(
                human_ref=anchor_raw.get("humanRef"),
                stable=StableIds(
                    unique_id=stable_raw.get("uniqueId"),
                    primitive_id=stable_raw.get("primitiveId"),
                ),
                fingerprint=anchor_raw["fingerprint"],
            ),
            expect=raw["expect"],
            provenance=raw["provenance"],
            title=raw.get("title"),
            scope=raw.get("scope"),
            enabled=raw.get("enabled", True),
            subject=raw.get("subject"),
        ))
    return Contract(
        project=data["project"],
        locks=locks,
        waivers=data.get("waivers") or [],
        baseline=data.get("baseline"),
        version=data.get("version"),
        meta=data.get("meta") or {},
    ), []
