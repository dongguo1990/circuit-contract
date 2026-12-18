"""契约类型注册表。

新增一种契约类型 = 定义一个 ContractType 并 register()，引擎与 GUI 的
类型下拉都从注册表读取，不需要改判定管线。这是"23/24 型可扩展"的落点。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

STRENGTHS = ("hard", "soft", "advisory", "attested")
SCOPES = ("project", "board", "module", "page", "object")
PROVENANCE_HOWS = ("selection", "nl", "dsl", "patch", "knowledge-pack", "annotation")


@dataclass(frozen=True)
class ContractType:
    id: str                       # 机器名，schema 里 type 字段
    cid: str                      # 文档编号 C-01 ...
    name: str                     # 中文名
    family: str                   # F1..F6
    subject: str                  # S0..S6
    predicate: str                # P1..P8
    granularity: str              # G0..G6
    default_strength: str
    mvp: bool
    required_expect: tuple[str, ...] = ()
    optional_expect: tuple[str, ...] = ()
    doc: str = ""

    def validate_expect(self, expect: dict[str, Any]) -> list[str]:
        errs: list[str] = []
        for key in self.required_expect:
            if key not in expect:
                errs.append(f"expect 缺少必填字段 {key!r}（{self.id}）")
        allowed = set(self.required_expect) | set(self.optional_expect)
        for key in expect:
            if allowed and key not in allowed:
                errs.append(f"expect 含未知字段 {key!r}（{self.id} 允许：{sorted(allowed)}）")
        return errs


_REGISTRY: dict[str, ContractType] = {}


def register(t: ContractType) -> ContractType:
    if t.id in _REGISTRY:
        raise ValueError(f"契约类型重复注册：{t.id}")
    _REGISTRY[t.id] = t
    return t


def get(type_id: str) -> ContractType:
    try:
        return _REGISTRY[type_id]
    except KeyError:
        raise KeyError(f"未注册的契约类型 {type_id!r}；已注册：{sorted(_REGISTRY)}") from None


def all_types() -> list[ContractType]:
    return sorted(_REGISTRY.values(), key=lambda t: (t.family, t.cid))


def mvp_types() -> list[ContractType]:
    return [t for t in all_types() if t.mvp]


# --------------------------------------------------------------------------
# F1 身份与存在
# --------------------------------------------------------------------------
register(ContractType(
    "identity", "C-01", "器件同一性", "F1", "S4", "P2", "G4", "hard", True,
    required_expect=(), optional_expect=("device", "value", "footprint", "supplierId", "manufacturerId", "params", "constrain"),
    doc="型号/封装/参数/供应商不得变更；expect 至少给出一项比对字段。",
))
register(ContractType(
    "presence", "C-02", "器件存在性", "F1", "S4", "P1", "G4", "hard", True,
    required_expect=("must",), optional_expect=(),
    doc="expect.must=True 表示必须存在；False 表示必须不存在（如禁止测试点）。",
))
register(ContractType(
    "module", "C-03", "模块完整性", "F1", "S2", "P1", "G2", "hard", True,
    required_expect=("members",), optional_expect=("allowNew",),
    doc="members 为模块内部对象（位号或网络）集合；allowNew=False 时不许新增成员。",
))
register(ContractType(
    "attested", "C-23", "已验证戳", "F1", "S2", "P8", "G2", "attested", False,
    required_expect=("by",), optional_expect=("note",),
    doc="只记录人工确认（谁、何时、依据），不参与自动判定。",
))

# --------------------------------------------------------------------------
# F7 关联与约束
# --------------------------------------------------------------------------
register(ContractType(
    "mounting-hole", "C-26", "安装孔", "F4", "S2", "P3", "G3", "hard", False,
    required_expect=("count",), optional_expect=("minDiameter", "maxDiameter", "holes", "tolerance"),
    doc="安装孔数量与孔径（mm）；由 PCB 几何读取，缺失时 SKIP。",
))
register(ContractType(
    "trace-width", "C-27", "走线宽度", "F4", "S2", "P3", "G3", "hard", False,
    required_expect=("min",), optional_expect=("max",),
    doc="走线宽度下限/上限（mm）；由 PCB 线段读取，缺失时 SKIP。",
))

register(ContractType(
    "length-match", "C-28", "等长组", "F2", "S3", "P4", "G3", "soft", False,
    required_expect=("nets",), optional_expect=("toleranceMm",),
    doc="多个网络的总长度差需在容差内（mm）；长度从 PCB 走线累计。",
))
register(ContractType(
    "impedance", "C-29", "特征阻抗", "F4", "S2", "P4", "G2", "soft", False,
    required_expect=("ohm",), optional_expect=("tolerance", "note"),
    doc="按微带线近似模型估算特征阻抗并与约定比较（近似值，仅作提示）。",
))

register(ContractType(
    "relation", "C-25", "关联性约束", "F7", "S3", "P3", "G3", "hard", True,
    required_expect=("expr",), optional_expect=("desc", "unit"),
    doc="用表达式表达多个对象之间的数值关系，例如 1.44 / ((R5 + 2*R8) * C1) >= 900。",
))

# --------------------------------------------------------------------------
# F2 连接与接口
# --------------------------------------------------------------------------
register(ContractType(
    "topology", "C-04", "网络拓扑", "F2", "S3", "P3", "G3", "hard", True,
    required_expect=(), optional_expect=("allowAddedPins", "allowRemovedPins"),
    doc="网络端点集合不变；默认既不许新增也不许删除端点。",
))
register(ContractType(
    "membership", "C-05", "网络成员", "F2", "S3", "P3", "G3", "soft", True,
    required_expect=("pins",), optional_expect=("exact",),
    doc="pins 为 [[位号, 引脚号], ...]；exact=True 时要求完全一致。",
))
register(ContractType(
    "pin-assignment", "C-06", "引脚归属", "F2", "S5", "P3", "G5", "hard", True,
    required_expect=("pins",), optional_expect=(),
    doc="pins 为 {引脚号: 网络名}；主控/连接器引脚复用不得变。",
))
register(ContractType(
    "interface", "C-07", "接口定义", "F2", "S2", "P3", "G2", "hard", False,
    required_expect=("connector",), optional_expect=("pins", "rotation"),
    doc="对外连接器的针脚定义与朝向。",
))
register(ContractType(
    "diff-pair", "C-08", "差分对", "F2", "S3", "P3", "G3", "hard", False,
    required_expect=("members",), optional_expect=("maxSkewMil",),
    doc="差分对的成员网络与偏斜预算。",
))
register(ContractType(
    "length-budget", "C-09", "等长预算", "F2", "S3", "P4", "G3", "soft", False,
    required_expect=("maxMil",), optional_expect=("minMil",),
    doc="xNet/网络长度预算。",
))

# --------------------------------------------------------------------------
# F3 电源与顺序
# --------------------------------------------------------------------------
register(ContractType(
    "power-tree", "C-10", "电源树", "F3", "S2", "P3", "G2", "hard", True,
    required_expect=(), optional_expect=("noCrossDomain", "rails"),
    doc="电源域之间不得新增直连；rails 可声明必须保留的电源轨。",
))
register(ContractType(
    "decoupling", "C-11", "去耦", "F3", "S3", "P7", "G3", "soft", True,
    required_expect=("minCaps",), optional_expect=("maxDistanceMm",),
    doc="某个电源网络上的去耦电容数量下限与就近距离。",
))
register(ContractType(
    "sequencing", "C-12", "上电时序", "F3", "S2", "P6", "G2", "soft", False,
    required_expect=("order",), optional_expect=(),
    doc="order 为电源网名序列，前序必须先于后序上电。",
))

# --------------------------------------------------------------------------
# F4 空间与结构
# --------------------------------------------------------------------------
register(ContractType(
    "placement", "C-13", "空间锚定", "F4", "S4", "P5", "G4", "hard", True,
    required_expect=("x", "y"), optional_expect=("tolMm", "layer", "rotation"),
    doc="器件坐标（mm）与层/朝向；结构件定位用。",
))
register(ContractType(
    "envelope", "C-14", "结构包络", "F4", "S2", "P5", "G2", "hard", True,
    required_expect=(), optional_expect=("maxHeightMm", "region", "keepout"),
    doc="限高/避让/开孔区域约束。",
))
register(ContractType(
    "stackup", "C-15", "板框叠层", "F4", "S0", "P2", "G1", "hard", True,
    required_expect=(), optional_expect=("layers", "copperLayers", "widthMm", "heightMm", "thicknessMm"),
    doc="层数、板框尺寸、板厚。",
))
register(ContractType(
    "keepout", "C-16", "禁布区", "F4", "S2", "P5", "G2", "hard", False,
    required_expect=("region",), optional_expect=("allowVias",),
    doc="禁止布线/铺铜的区域（天线净空、高压隔离带）。",
))
register(ContractType(
    "safety-spacing", "C-21", "安规间距", "F4", "S2", "P4", "G2", "hard", False,
    required_expect=("minMm",), optional_expect=("between",),
    doc="爬电距离/电气间隙下限。",
))

# --------------------------------------------------------------------------
# F5 制造与成本
# --------------------------------------------------------------------------
register(ContractType(
    "drc-baseline", "C-19", "DRC 基线", "F5", "S0", "P3", "G0", "hard", True,
    required_expect=(), optional_expect=("maxNewViolations", "waivers"),
    doc="差分契约：只拦新增违规，存量可豁免。",
))
register(ContractType(
    "bom", "C-18", "BOM/成本", "F5", "S4", "P2", "G4", "soft", False,
    required_expect=(), optional_expect=("maxUnitPrice", "supplierId", "minStock"),
    doc="关键料替代、单价与库存边界。",
))
register(ContractType(
    "geometry-budget", "C-17", "几何预算", "F5", "S3", "P4", "G3", "soft", False,
    required_expect=(), optional_expect=("maxViaCount", "maxLengthMil", "maxCopperAreaMm2"),
    doc="过孔数/线长/铜面积预算。",
))
register(ContractType(
    "erc-baseline", "C-20", "ERC 基线", "F5", "S0", "P3", "G0", "soft", False,
    required_expect=(), optional_expect=("maxNewViolations", "waivers"),
    doc="原理图 DRC/ERC 的差分基线。",
))

# --------------------------------------------------------------------------
# F6 知识与人
# --------------------------------------------------------------------------
register(ContractType(
    "note", "C-22", "设计注记", "F6", "S4", "P8", "G4", "advisory", False,
    required_expect=("text",), optional_expect=("tags",),
    doc="不可机判的经验/提醒，供人与 LLM 阅读。",
))
register(ContractType(
    "claim", "C-24", "知识断言", "F6", "S4", "P3", "G4", "advisory", False,
    required_expect=("assert",), optional_expect=("source", "confidence", "applies"),
    doc="知识包产出的可执行断言；source/confidence 必填由知识包治理层保证。",
))


# --------------------------------------------------------------------------
# 标签体系：每个类型挂两个正交维度，便于筛选与组织
#   domain    : electrical | mechanical | layout | manufacturing | process
#   appliesTo : sch | net | pcb | bbox | bom | any
# --------------------------------------------------------------------------
TYPE_META: dict[str, tuple[str, str]] = {
    "identity": ("electrical", "sch"),
    "presence": ("electrical", "sch"),
    "module": ("electrical", "sch"),
    "attested": ("process", "any"),
    "topology": ("electrical", "net"),
    "membership": ("electrical", "net"),
    "pin-assignment": ("electrical", "net"),
    "interface": ("electrical", "net"),
    "diff-pair": ("layout", "pcb"),
    "length-budget": ("layout", "pcb"),
    "power-tree": ("electrical", "sch"),
    "decoupling": ("electrical", "net"),
    "sequencing": ("electrical", "sch"),
    "placement": ("layout", "pcb"),
    "envelope": ("mechanical", "bbox"),
    "mounting-hole": ("mechanical", "pcb"),
    "trace-width": ("layout", "pcb"),
    "length-match": ("layout", "pcb"),
    "impedance": ("layout", "pcb"),
    "stackup": ("manufacturing", "pcb"),
    "keepout": ("layout", "pcb"),
    "safety-spacing": ("layout", "pcb"),
    "geometry-budget": ("mechanical", "bbox"),
    "bom": ("manufacturing", "bom"),
    "drc-baseline": ("manufacturing", "pcb"),
    "erc-baseline": ("electrical", "sch"),
    "note": ("process", "any"),
    "claim": ("process", "any"),
    "relation": ("electrical", "sch"),
}


def meta(type_id: str) -> dict[str, str]:
    domain, applies_to = TYPE_META.get(type_id, ("process", "any"))
    try:
        family = get(type_id).family
    except KeyError:
        family = "F?"
    return {"family": family, "domain": domain, "appliesTo": applies_to}
