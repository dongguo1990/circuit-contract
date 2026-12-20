# CircuitContract · 电路契约

> 参赛项目 · 嘉立创EDA「AI 驱动硬件开发工具生态热身赛」
> 参赛话题：`#嘉立创EDA AI生态热身赛` / `#嘉立创EDA CLI API AI硬件开发工具生态热身赛`

> 给 AI 与人类的每一次改板，装一个**刹车 + 行车记录仪**。
> 把"这块板哪些东西不能动"变成**可执行、可版本化、可审批**的契约；改动之后自动回答：**有没有改坏、坏在哪、怎么修**。

[![engine-tests](https://github.com/dongguo1990/circuit-contract/actions/workflows/ci.yml/badge.svg)](https://github.com/dongguo1990/circuit-contract/actions/workflows/ci.yml) [![status](https://img.shields.io/badge/status-v0.31.1-blue)]() [![unit](https://img.shields.io/badge/unit%20tests-138%20passed-green)]() [![cli](https://img.shields.io/badge/cli%20e2e-12%20passed-green)]() [![schema](https://img.shields.io/badge/contract-0.3-orange)]()

**参赛**：嘉立创EDA「AI 驱动硬件开发工具生态热身赛」· **工具生态赛道** ｜ **许可证**：Apache-2.0

▶ **演示视频**（v0.31.1 · 6:46 · 20 页）：[CircuitContract-demo-v0.31.1.mp4](docs/video/CircuitContract-demo-v0.31.1.mp4) · [字幕](docs/video/CircuitContract-demo-v0.31.1.srt)

📘 **项目完整说明（v0.31.1）**：[docs/项目完整说明-v0.31.1.md](docs/项目完整说明-v0.31.1.md) — 背景调研 · 契约模型 · 全量实测 · 视频对照 · 复现命令

---

## 目录

1. [问题：AI 让"改坏板"也变便宜了](#1-问题ai-让改坏板也变便宜了)
2. [应用场景（9 个）](#2-应用场景9-个)
3. [核心概念：一条契约长什么样](#3-核心概念一条契约长什么样)
4. [契约类型：7 族 29 型（MVP 13）](#4-契约类型6-族-24-型mvp-12)
5. [颗粒度与锚点：改版后怎么把对象认回来](#5-颗粒度与锚点改版后怎么把对象认回来)
6. [需求怎么输入：四条通道 + GUI](#6-需求怎么输入四条通道--gui)
7. [判定：三态 + 变更集级检查点](#7-判定三态--变更集级检查点)
8. [GUI：为什么做，且为什么不是"换壳"](#8-gui为什么做且为什么不是换壳)
9. [内置知识：可审计的知识包](#9-内置知识可审计的知识包)
10. [架构与仓库结构](#10-架构与仓库结构)
11. [现在能跑什么（W1 已实现）](#11-现在能跑什么w1-已实现)
12. [路线图与验收](#12-路线图与验收)
13. [与"自带锁定 / DRC / AI 改版"的区别](#13-与自带锁定--drc--ai-改版的区别)
14. [限制与风险](#14-限制与风险)

---

## 1. 问题：AI 让"改坏板"也变便宜了

工程上真正贵的不是从零画一块板，而是**改版**。风险不在改的那一处，而在**没被意识到被牵连的地方**：去耦少一颗、反馈分压比变了、差分对换了参考层、原理图改了但 PCB 没导入变更。

我们在真实工程（立创EDA 专业版 4.1.126）上实测到的三个证据：

| 证据 | 实测 |
|---|---|
| 自带 DRC 报出跨域不一致 | `Import Changes / Netlist Error — PCB 与原理图网表不一致`（1 条） |
| ERC 报出属性告警 | `ATTRMATCHCODE`，**牵连 19 个器件** |
| 刻意悬空的引脚 | 3 个（U3 的 IN2+/IN2-/OUT2）——官方文档明确：这类引脚会让 ERC 门禁返回 false |

**"故意的"和"忘了的"，在工具眼里没有区别。** 自带**锁定**也解决不了：它锁"对象不能动"，管不了"值变了 / 删了 / 拓扑变了 / 跨域没同步"，且解锁之后没有任何记录。

---

## 2. 应用场景（9 个）

| # | 场景 | 谁 | 痛点 | 主要契约类型 |
|---|---|---|---|---|
| 1 | **改版保护**：已验证的电源/时钟/接口前端不许被改 | 工程师 | 改一处、牵连一片 | identity / presence / module / topology |
| 2 | **设计边界**：结构件定位、连接器朝向、限高、开孔、板边距 | 结构 + 硬件 | 结构件动 0.1mm 就装不进 | placement / envelope / stackup / keepout |
| 3 | **经验固化**：DRC 管不到的工程经验（去耦、复位、晶振、ESD） | 资深工程师 | 经验只在人脑里 | decoupling / note / claim |
| 4 | **多人协作与交接**：口头约定变书面契约 | 团队 | 新人不知道哪里不能碰 | 全部 + attested |
| 5 | **外包/供应链验收**：甲方给契约，交付自动核"只改了约定范围" | 甲方/采购 | 验收靠人肉看 | identity / presence / drc-baseline |
| 6 | **AI 生成结果验收**：许愿式生成后做第一道筛 | Agent 开发者 | 生成的东西不敢用 | presence / topology / power-tree |
| 7 | **换料/换主控迁移**：哪些必须保持等价 | 工程师 | 换型后隐性失效 | identity / pin-assignment / interface |
| 8 | **安规/认证前置**：爬电距离、隔离带、高压区标识 | 合规 | 事后整改成本最高 | safety-spacing / keepout |
| 9 | **事故复盘沉淀**：一次烧板 → 一条契约 → 防复现 | 全员 | 同样的坑反复踩 | note / claim + 任意 |

> 第 9 条最有叙事价值：**每条契约都能追溯到一次真实事故或一次评审结论**，契约库因此成为团队资产，而不是配置负担。

---

## 3. 核心概念：一条契约长什么样

```
Contract = Anchor（锚点） + Subject（主体） + Predicate（语义） + Expectation（期望）
         + Strength（强度） + Provenance（来源）
```

```yaml
schema: circuit-contract/contract@0.3
project: { uuid: 3aa5bbb2-... }
locks:
  - id: L-002
    type: topology                 # 网络拓扑不变（C-04）
    strength: hard                 # 违反即阻断
    anchor:
      humanRef: VCC                # 人读名
      stable: { uniqueId: gge18 }  # 稳定 ID（可缺）
      fingerprint:                 # 语义指纹（必填）
        kind: net
        endpoints: [["C5","1"],["D1","1"],["U4","4"]]
    expect: { allowAddedPins: false, allowRemovedPins: false }
    provenance: { how: selection, by: user, at: "2026-12-06T17:20:00+08:00" }
```

判定输出：

```json
{
  "verdict": "FAIL",
  "durationMs": 3396,
  "violations": [{
    "lock": "L-003", "kind": "decoupling", "severity": "fatal",
    "evidence": { "net": "VCC", "before": 3, "after": 2, "removed": ["C5"] },
    "locate": { "page": "P1", "primitiveId": "e8531", "designator": "C5" },
    "suggestion": "恢复 C5，或在 VCC 就近补 100nF"
  }],
  "incomplete": []
}
```

---


### 3.1 契约主体：一次操作 = 一条契约

契约的单位不是"一个器件"，而是**一次意图操作覆盖的对象集合**：

```json
"subject": {
  "kind": "set",                     // part | set | net | board
  "members": [
    { "ref": "U4", "anchor": {...}, "expect": {...} },
    { "ref": "C1", "anchor": {...}, "expect": {...} }
  ]
}
```

| 场景 | 主体 | 说明 |
|---|---|---|
| 选中 1 个器件锁定 | `part` / 1 成员 | 与旧模型一致 |
| 选中 N 个器件一起锁定 | `set` / N 成员 | 一条契约，任一漂移即报 |
| 网络拓扑 | `net` / 端点集合 | 端点变化即漂移 |
| 整板约束 | `board` | DRC 基线、叠层 |

去重与更新都按"**类型 + 成员集合**"判断：同一批对象再锁一次 → 原地更新（id、理由不变）；
换一批对象 → 新契约。这样"同一对象出现在多条契约里"和"组合关系构成新契约"都能表达。

## 4. 契约类型：7 族 29 型（MVP 13）

| 族 | 类型（★ = MVP） |
|---|---|
| F1 身份与存在 | ★identity、★presence、★module、attested |
| F2 连接与接口 | ★topology、★membership、★pin-assignment、interface、diff-pair、length-budget |
| F3 电源与顺序 | ★power-tree、★decoupling、sequencing |
| F4 空间与结构 | ★placement、★envelope、★stackup、keepout、safety-spacing |
| F5 制造与成本 | ★drc-baseline、bom、geometry-budget、erc-baseline |
| F6 知识与人 | note、claim |

**第 7 族：关联与约束**。`relation` 用表达式表达多对象数值关系，例如
`1.44 / ((R5 + 2*R8) * C1) >= 900`；求值时按位号取参数值（支持 `47nF` / `10k` / `4.7M` 写法），
任一对象缺失或参数无法解析 → `未解析`（fail-closed）。

**可扩展是硬约束**：新增一种契约 = 在 `engine/cc/registry.py` 里 `register()` 一个 `ContractType`（带 id/主体/语义/粒度/默认强度/expect 校验），**不需要改判定管线、schema 或 GUI**——GUI 的类型下拉与知识包都从注册表读。当前注册表已登记 24 型，其中 12 型标 `mvp=True`。

```bash
python -m cc types --mvp     # 列出 12 型
python -m cc types           # 列出全部 29 型
```

---

## 5. 颗粒度与锚点：改版后怎么把对象认回来

### 5.1 粒度 G0–G6

| 粒度 | 表达 | 精确度 | 脆弱度 | 建议 |
|---|---|---|---|---|
| G0 工程 | 整板 | 低 | 极低 | 只用于冻结/交付 |
| G1 文档 | 页 / PCB | 低 | 低 | 板框、叠层 |
| G2 模块/区域 | 复用模块、区域 | 中 | 中 | **默认** |
| G3 网络 | 网络 / 差分对 | 中高 | 中 | 关键网络 |
| G4 器件 | 位号 / 实例 | 高 | 中高 | 结构件、关键料 |
| G5 引脚 | 引脚 / 焊盘 | 高 | 高 | 主控、连接器 |
| G6 图元 | 单线 / 过孔 | 极高 | 极高 | 仅天线净空、安规 |

### 5.2 三键锚点（本项目的技术核心）

实测：本工程 16 个网络里 **10 个是 `$1Nxxxx` 自动名**，位号也会被重排。所以契约不能靠"名字"或"ID"当主键，必须三键回找：

| 键 | 作用 |
|---|---|
| `humanRef` | 人读名（R2 / VCC），用于人机沟通与首选定位 |
| `stable` | `uniqueId` / `primitiveId`，工程内唯一，跨改版最可靠 |
| `fingerprint` | 语义指纹（器件型号+参数+封装；网络端点集合），对象被重建时兜底 |

解析结果五态：

| 状态 | 含义 | 是否参与判定 |
|---|---|---|
| `EXACT` | ID 命中且指纹一致 | ✅ |
| `RENAMED` | 名字变了，靠指纹找回 | ✅ |
| `MOVED` | 位号未变但对象被重建 | ✅ |
| `AMBIGUOUS` | 多个候选 | ❌ 进 `unresolved` |
| `MISSING` | 找不到 | ❌ 进 `unresolved` |

**规则**：`AMBIGUOUS` / `MISSING` 一律判 `INCOMPLETE`（fail-closed），**绝不允许当成 PASS**。

---

## 6. 需求怎么输入：四条通道 + GUI

| 通道 | 输入 | 确定性 | 说明 |
|---|---|---|---|
| **画布选择（首选）** | 选中 R2/R3 → 右键/菜单"锁定选中对象" | 高 | 对象 ID 明确，GUI 预填当前值 |
| **自然语言** | "把 U1 反馈改成 3.3V，别动板框和输入保护" | 低→中 | **只产出提案**，必须回读校验 |
| **声明式 DSL** | 直接写 `contract.yaml`，走 PR review | 最高 | 团队/CI 主流 |
| **外部 patch** | 已生成的 `.eprj3` / 网表 / BOM | 高 | 比对即可，接入其他 AI 工具 |

**NL 的准入规则**（防瞎猜）：输出 `{targets, expected, confidence, unresolved}`；`confidence < 0.8` 或存在未解析项 → **只提问不执行**；每个 target 必须回读到真实对象；同一句话两次解析取交集，差异转人工。

每条契约都记录 `provenance`（`selection / nl / dsl / patch / knowledge-pack`），这是审计与评审的证据链。

---

## 7. 判定：三态 + 变更集级检查点

**"30 秒"不是每次编辑都等**：它是**一次变更集**的全量判定预算，发生在保存提交 / PR / 下单前；编辑过程零等待。

| 场景 | 何时判 | 预算 | 阻断谁 |
|---|---|---|---|
| 人在编辑器改 | 不判（可选内联提示） | <50ms | 不阻断 |
| 保存一个变更集 | 后台增量 | ~1s | 不阻断 |
| commit / PR / 下单前 | 全板 | **3–30s** | 阻断合并/下单 |
| AI 写入正式工程 | **写入前**在副本判 | 3–30s | 阻断 AI 写入（promote 前） |

**AI 不能自己给自己发通行证**：baseline 更新必须人审批（或白名单规则）并留痕。

管线：`抽取 → 归一 → 锚点解析 → 谓词求值 → 汇总 → 报告`，任一环节 `unknown` → `INCOMPLETE`。

---

## 8. GUI：为什么做，且为什么不是"换壳"

**做**：审批、豁免、确认是不可自动化的决策，必须发生在能看到画布的地方；纯 CLI 拿不到这些决策数据。

对照红线（"只给现有功能换个界面或加几个按钮，未解决新的工程问题"）：

| 判据 | 我们的情况 |
|---|---|
| 只是换界面 | 否。被编辑的对象（契约）在原工具里**不存在** |
| 只是加按钮 | 否。核心新能力是**改版回归判定** + **语义 diff** |
| 没解决新问题 | 否。解决"改完凭什么放行" |
| 界面可省 | 不可。它产出决策数据（谁、为什么、批了什么） |

**四个视图**：V1 契约面板（树 + 强度 + 状态）｜V2 从选中创建（类型推荐 + 预填）｜V3 变更审阅台（违规 + 证据 + 点击定位）｜V4 审批时间线。

技术：EDA 扩展 + `sys_IFrame` 内联窗口 + 顶部/右键菜单注入 + 选中集 API + `zoomToSelectedPrimitives` 定位；不依赖应用商店，本地导入 `.eext` 即可演示。

---

## 9. 内置知识：可审计的知识包

形态：声明式 YAML，每条带 `source`（出处）/`confidence`/`applies`（适用条件）；默认 **advisory**，用户可逐条提升为 soft/hard 且留痕；可整包禁用。

首批 6 包：`power/ldo`、`power/dcdc`（P0），`reset/basic`、`clock/crystal`（P1），`interface/usb`、`structure/connector`（P2）。

**为什么不做黑盒**：错误的知识比没有知识更糟。知识包 = 可解释断言，不是评分模型；必须写"不适用情形"。

---

## 10. 架构与仓库结构

```
GUI(扩展) / Agent / CLI   →  contract.yaml
        ↓
Bridge(JS，编辑器命令空间)  →  抽取 baseline / 定位 / 写回
        ↓
Engine(Python)            →  锚点解析 → 谓词求值 → 三态 → 报告
        ↓
lceda-pro CLI（invoke / doc / format validate / --mcp）
```

```
circuit-contract/
├─ engine/cc/            契约模型、注册表、锚点解析、CLI
│  ├─ registry.py        29 型注册表（扩展入口）
│  ├─ model.py           结构校验 + 载入
│  ├─ anchors.py         三键锚点解析
│  └─ cli.py             cc validate / resolve / types
├─ engine/tests/         38 个单测
├─ engine/tools/         gen_contract.py（从快照生成起始契约）
├─ schemas/              contract-0.3.schema.json
├─ contracts/            demo（全绿）/ example（含漂移，演示检测）
├─ bridge/extract.js     编辑器内只读抽取器
├─ extension/            EDA 扩展（菜单 + 内联面板）
├─ fixtures/baseline/    真实工程快照
├─ knowledge/            知识包（W2 起）
└─ docs/                 立项书 / 架构设计 / 开发方案
```

---

## 11. 现在能跑什么

### 11.1 引擎

```bash
cd engine
python -m cc types --mvp
python -m cc validate ../contracts/demo.contract.yaml
python -m cc resolve  ../contracts/demo.contract.yaml ../fixtures/baseline/demo-baseline.json
python -m cc check    ../contracts/demo.contract.yaml ../fixtures/baseline/demo-baseline.json --md report.md
python -m unittest discover -s tests -t .        # 131 passed
python tools/gen_contract.py --baseline ../fixtures/baseline/demo-baseline.json \
                             --out ../contracts/demo.contract.yaml
```

实测（真实工程 `New Project_2026-12-06_16-13-21`，4.1.126）：

| 项 | 实测 |
|---|---|
| 工程规模 | 58 对象 = 34 器件 + 18 网络标识 + 5 端口 + 1 页 |
| 连接 | 82 引脚 / 16 网络 / 3 悬空脚 |
| 全量抽取 | **3.4–3.6s**（DRC 占 ~3.0s） |
| 幂等性 | topology/bom/constraints/drc/erc **五项摘要两轮完全一致** |
| 锚点解析 | demo 契约 **5/5 EXACT**（conf 0.95–1.00） |
| 单测 | **131 passed** |

`contracts/example.contract.yaml` 故意保留了几条手写错误指纹，用来演示 `WARN + drift` 的检出行为。

### 11.2 W2 已实现：「选 → 锁 → 查」闭环

| 步骤 | 操作 | 发生什么 |
|---|---|---|
| ① 选 | 在原理图里选中器件（可多选） | — |
| ② 锁 | 「一键锁定（同一性）」 | **不弹框**，直接按器件同一性落库（最稳路径） |
| ②' 锁 | 「锁定并填写理由…」 | 单个输入框写理由后落库 |
| ②'' 锁 | 「锁定并选择类型…」 | 单个选择框选类型（同一性/存在性/注记）后落库 |
| ③ 存 | 自动保存 | 写入扩展配置（按工程 uuid 隔离），`provenance` 记录 `selection + user + 时间 + 理由` |
| ④ 看 | 「契约详情…」 | 只读：逐条列出 id / 强度 / 类型 / 目标 / 理由 / 时间 |
| ④' 管 | 「管理契约…」 | 选一条 → 查看详情 / 改强度 / 改理由 / 删除 |
| ⑤ 查 | 「检查契约」 | 抽取当前工程 → 三键锚点解析 → 判定 → `PASS n / FAIL n / 未解析 n`，失败项列到具体契约 |
| ⑥ 改 | 「用当前状态更新契约基线…」 | 有意改动时批准新基线（记录时间/理由，可追溯） |
| ⑦ 导 | 「导出契约到文件…」/「从文件导入契约…」 | 契约落到本地 JSON，可进 git、跨版本/跨机器恢复 |
| ⑧ 诊 | 「自检（诊断）…」 | 一次性验证工程读取 / 扩展存储 / 契约键可见数 / 数据抽取 |

**当前判定范围**（W2）：`identity`（型号/封装漂移）、`presence`（缺失）、`topology`（网络端点变化）、`note`（恒 PASS）。`placement / envelope / stackup / drc-baseline` 要等 W3 接引擎。

**注意**：W2 的契约存在**扩展配置**里（便于先跑通闭环），还没落到工程目录/git；W3 会增加「导出到 `.cc/contracts.json`」与 Python 引擎复核，保证契约可 review、可 CI。



### 11.3 扩展构建与导入

```bash
cd extension
npm install && npm run build     # 官方 SDK 流程
# → build/dist/circuit-contract_v0.2.6.eext
```

> 本仓库已用同一份 esbuild 配置打好一个可导入包：
> `extension/build/dist/circuit-contract_v0.2.6.eext`（43 KB，10 个条目）。
> 若网络慢装不动完整 SDK，可用 `build-tools/` 里的最小构建（只依赖 esbuild）：
> `cd build-tools && npm install && node build.mjs`。

导入：客户端 **高级 → 扩展管理器 → 导入**，选上面那个 `.eext`。

菜单（首页 / 原理图 / PCB 三个环境）：打开契约面板 / 锁定选中对象 / 契约列表 / 检查契约 / 关于。面板为四页签内联窗口（契约 / 变更审阅 / 审批 / 知识包），数据联动在 W3 接引擎后打开。

---

## 12. 路线图与验收

| 周 | 目标 |
|---|---|
| W1 ✅ | schema 0.3 + 注册表 + 锚点解析（38 测试）+ 扩展骨架 |
| W2 ✅ | 扩展内「选 → 锁 → 查」闭环（锁定/列表/检查），identity/presence/topology/note 判定 |
| W3 | 契约导出到工程目录 + Python 引擎复核 + 图 diff（拓扑/电源树）+ 面板接真实数据 |
| W4 | 用例 A/B 跑通 + V3 审阅台（点击定位） |
| W5 | 用例 C（增量 + 审批）+ 增量 DRC |
| W6 | HTML/SARIF 报告 + Agent 提案协议 |
| W7 | 多模型矩阵 + 性能调优 |
| W8 | 视频 + 文档冻结（2/12 截止） |

**验收指标**

| 指标 | 目标 |
|---|---|
| 破坏检出率 | 100%（12 类破坏 × 3 例） |
| 误报率 | ≤5%（40 例无害改版） |
| 定位准确率 | ≥95% |
| 全板判定 | ≤30s @500 器件 |
| 假 PASS | 0（超时/断连必须 INCOMPLETE） |

**三个测试用例**：A 无害改版 → PASS；B 破坏性改版（删去耦/改分压/悬空脚/电源短接）→ FAIL 四条命中；C LDO→DC-DC 增量 → 先 FAIL，审批后 baseline v2 → PASS。

---

## 13. 与"自带锁定 / DRC / AI 改版"的区别

| 对照 | 它做什么 | 我们做什么 |
|---|---|---|
| 自带**锁定** | 对象级 `locked`，防误拖，解锁无痕 | 关系级 + 跨域 + 三键锚点 + 版本化；**把"解锁"记成事件** |
| 自带 **DRC/ERC** | 规则是否违规（客观电气/工艺） | 意图是否被破坏（工程约定 + 基线回归）；消费其明细，不替代 |
| **AI 改版 Agent** | 怎么改 | 改完凭什么信（下游验收层） |
| **Git / CI** | 文本/文件 diff | 语义 diff（拓扑/电源树/约束/器件角色） |

一句话：锁定是**"别手滑"**，契约是**"别改错"**；锁定是**点**，契约是**关系**；锁定管**一个域**，契约管**两个域之间**；锁定**解锁即无痕**，契约**每次放行都留痕**。

---

> 未完成事项与验收标准统一记录在 [docs/待完成清单.md](docs/待完成清单.md)。

## 14. 限制与风险

- **现在只是 W1 骨架**：契约可校验、锚点可解析，但**判定谓词只注册未求值**（W3 完成），GUI 未接引擎。
- 依赖的 `sch_Drc.check` / `pcb_Drc.checkDetailed` 为 beta；版本升级可能变。策略：锁版本 + 特性探测 + 失败即 `INCOMPLETE`。
- 大板 DRC 慢：W5 做邻域增量；超时一律 `INCOMPLETE`，不假 PASS。
- `.eprj3` 只在编辑器内安全读写（官方明确不建议直接改盘上文件）；抽取走 CLI/API，不自己解析格式。
- 知识包内容需谨慎：默认 advisory、标注出处、可禁用。

---


## 15. 提交要求对照（赛事）

> 依据：[活动页「作品提交要求」](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)

| 要求 | 我们的应答 | 位置 |
|---|---|---|
| 统一参赛话题（必填） | `#嘉立创EDA AI生态热身赛` | 本文件顶部、视频简介 |
| 中文 README | 本文件 | `README.md` |
| 目标验收表 | 指标 / 方法 / 实测值 / 状态，含"未达成"项 | [docs/验收表.md](docs/验收表.md) |
| GitHub 公开仓库 + 连续 commit | 按主题分批提交，非一次性上传 | `git log` |
| ≥3 个可运行测试案例 | CLI e2e 12 项 + 引擎单测 138 项 + 注记/LLM/权限单测 | `tests/cli/`、`engine/tests/`、`build-tools/` |
| README 写明安装步骤 / 运行命令 / 预期结果 | 见下表与「快速开始」 | 本文件 |
| 演示视频（场景/操作/完成情况） | ✅ v0.31.1 · 6:46 · 20 页 · 字幕 | [docs/video/](docs/video/)、[完整说明](docs/项目完整说明-v0.31.1.md) |

### 15.1 安装步骤

```bash
# 引擎（离线可跑）
cd engine && python -m pip install pyyaml

# 扩展（二选一）
cd extension && npm install && npm run build     # 官方 SDK
cd build-tools && npm install && node build.mjs  # 最小构建（只依赖 esbuild）
```

客户端导入：**高级 → 扩展管理器 → 导入** → 选 `build/dist/circuit-contract_v0.3.0.eext`。

### 15.2 测试案例与预期结果

运行全部现场用例（需客户端打开工程、扩展已导入）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests/cli/run.ps1 -Designator U4
```

| 案例 | 验证什么 | 预期结果 |
|---|---|---|
| `01_selftest.js` | 建契约 → 写镜像 → 判定 | `locks=1`、`mirror.exists=true`、`pass=1 fail=0` |
| `02_restore.js` | 删除扩展配置 → 从镜像恢复 | `beforeLocks=1 → afterDelete=0 → restored=1`，且配置被回写 |
| `03_negative.js` | 注入指向不存在器件的契约 | 判定 `MISSING`，`fail>=1`，自动清理 |
| `04_regress.js` | 文档激活 / 器件 / 网表 / PCB DRC | `comps=58`、`netlist=33/16 nets`、`drc state=failed` |

离线引擎（不需要客户端）：

```bash
cd engine
python -m unittest discover -s tests -t .    # 预期：Ran 59 tests, OK
python -m cc check ../contracts/demo.contract.yaml ../fixtures/baseline/demo-baseline.json
# 预期：PASS 4 / SKIP 1，退出码 0
```

### 15.3 开发记录说明

仓库从 2026-12-11 起按主题分批提交（engine → extension → tests → docs → ci），每个提交对应一块可运行能力，不做"最后一次性上传"。

## 快速开始

```bash
git clone <this-repo> && cd circuit-contract/engine
python -m cc types --mvp
python -m cc validate ../contracts/demo.contract.yaml
python -m cc resolve  ../contracts/demo.contract.yaml ../fixtures/baseline/demo-baseline.json
python -m unittest discover -s tests -t .
```

需要：Python ≥ 3.11、PyYAML；扩展需要 Node ≥ 20.17 与立创EDA专业版 ≥ 4.1.118（CLI 需 ≥ 4.1.70）。

---

## CLI：终端 / CI / 其他 AI 工具也能调用（v0.20.0）

`cli/cc.mjs`（Node 18+，无第三方依赖）通过官方 `lceda-pro invoke` 在扩展上下文调 `__cc.*` —— 与面板**同一套判定**。

```powershell
node cli\cc.mjs status              # 当前工程 / 扩展版本 / 契约统计
node cli\cc.mjs list --type identity
node cli\cc.mjs check --json        # summary + rows（FAIL 行带 suggestion 修复意见）；退出码 0/3/4
node cli\cc.mjs drill --json        # 逐条改坏演练：29 条 → 26 条可改坏 → 26/26 检出 → 修复后 PASS
node cli\cc.mjs report --out r.md   # 导出 Markdown 报告（工程 .cc/check-report.md）
node cli\cc.mjs explain LK-0029 --json
node cli\cc.mjs color apply|clear
node cli\cc.mjs mcp                # MCP stdio 服务器（给 Claude Desktop / Cursor 等 AI 工具）
node cli\cc.mjs guide              # 给 AI 工具看的 JSON 自描述
```

- **MCP tools**：`cc_status / cc_list / cc_check / cc_drill / cc_report / cc_explain`
- **按需，不是实时**：没有文件监听；改完 → 调一次 `check` → 拿判定（热 ~0.4s，冷 11–16s）
- 详见 [`cli/README.md`](cli/README.md)
- 另有离线引擎：`python -m cc validate|check|resolve|types`（可脱离 EDA 跑 CI；覆盖 21/28 类，现场判定以 CLI 为准）
