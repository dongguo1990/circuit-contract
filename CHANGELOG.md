# Changelog

所有版本对应真实提交，可用于复盘开发过程。

## 泰山派 4M 实测记录（v0.12.1）

- placement 创建并判定：`U48 位置 (-741.3, -153.54) mm 未移动（容差 0.5mm）` PASS；18 条契约全 PASS（17 种类型）
- 高亮已锁定：遍历 42 页耗时 28.5s，在 `RK3588_POWER` 页选中 2 个被锁定器件（共 5 个被锁定对象；其余分布在其它页）
- 演示契约集导出：`contracts/demo-taishan.json`（18 条）

### 泰山派 4M 实测（v0.13.1，2026-12-18）

- 26 条契约全 PASS（20 种类型）：interface CN2（29 引脚一致）/ power-tree（5 条电源轨存在）/ module（成员 5/5）/ attested / claim
- 契约着色实测：8 个网络上色成功（绿），还原后 PI6C_05_CLK0P 回品红、DDR_CH0_DM1_B 回原绿、其余回 null
- 权限测试时工程处于 collaboration + agent，新建被正确拒绝；临时切 owner 建 5 条后已切回 agent
### 泰山派 v0.16.0 性能实测（2026-12-19）

- refreshSnapshot() 后冷检查：**9.8s**（再一次 10.4s）——v0.15.1 同类冷检查 50.7s → 约 5× 提升
- 紧接着热检查：**0.574s**（此前每次检查都重读几何/DRC，约 1.2s–20s）
- 26 条仍全 PASS（PASS 26 / WARN 0 / FAIL 0 / UNRESOLVED 0 / SKIP 0）
- getLockDetail U48 current 与旧快照一致（device/footprint/supplierId/manufacturerId/value/params/uniqueId）；**primitiveId 为空**（网表不含图元 id，仅详情内部字段，不影响判定）

### 泰山派 keepout 实测（v0.17.0）

- LK-0027：`区域 CONSTRAINT2 存在（约束区域，层 12，43 个顶点）；未做几何侵入分析` → PASS
- 负例：区域名不存在 → FAIL「找不到区域 NO_SUCH_REGION」；ruleType 期望 2 实际 9 → FAIL「规则类型 2 → 9」
- 负例清理后：27 条全 PASS（26 + keepout）；冷检查 10.4s（新模块缓存为空），热检查 0.08s
- 演示集 27 条 / 26 种类型

### 泰山派 v0.19.1 实测（ERC 基线）

- 29 条全 PASS（28 种类型）；ERC 行有完整 lockId/type：LK-0029 erc-baseline `ERC 违规 32 ≤ 基线 32 + 允许 0（error 0 / warn 32；整工程）`
- 负例：baselineCount 32→31 → FAIL `ERC 违规 32 > 基线 31 + 允许 0（新增 1；error 0 / warn 32）`；汇总 PASS 28 / FAIL 1
- 还原后：PASS 29；演示集 29 条 / 28 种类型

### 泰山派 v0.19.3 最终回归（2026-12-19）

- **PCB 激活**状态下 refreshSnapshot → runCheck：冷 16.3s（首次；含重建几何+DRC）、再冷 11.6s；热 **0.397s**
- 29 条全 PASS（28 种类型），ERC 行 PASS（LK-0029）`ERC 违规 32 ≤ 基线 32 + 允许 0（error 0 / warn 32；整工程）`
- 结论：快照/几何/ERC 三处都会先确保正确的激活文档；任意激活文档下结果一致

## 2026-12-20 晚 · 视频 v0.26.2 CI 措辞澄清（6:18）

- 旁白 / 字幕：「check 返回 JSON 和退出码，可以接 CI，也就是持续集成流水线」
- 画面：「终端 / CI」那行说明改为 `退出码 0 / 3 → 接 CI（持续集成）`
- 仅改第 9 页（02:25–02:49）；重合成后总时长 6:18（378.4s，原 6:16）；其余页不变

## 2026-12-20 晚 · 保留 3 条 LLM 提案（32 条）+ 演示视频 v0.26.2

- 把 LLM 的 3 条提案保留为工程契约：LK-0030 identity C5 / LK-0031 relation C5==C4 / LK-0032 identity U48（均 advisory → PASS）
  → 泰山派工程：**32 条契约**（29 手工 + 3 LLM），`runCheck` PASS 32 / WARN 0；`runDrill` 32 条 → breakable 29 / detected 29 / passedAfter 29 / N/A 3
- 演示视频 v0.26.2：**6:16 · 21 页**（原 r2 6:17 · 19 页 —— 加页但压缩旁白，时长持平）
  - 新增「08 LLM 提案 · DeepSeek 实测」：一句话 → 3 条契约（identity C5 / relation C5==C4 / identity U48）→ PASS 32 / WARN 0
  - 新增「09 还有这些新能力」：WARN 豁免 · 语义 diff · PCB 丝印 + 三候选 · CLI / MCP
  - 全文数字随 32 条更新；`locks32.png` / `review32.png` 截图以 v0.26.2 面板实态重截；契约考古数字 519 条 / 37.2s / PCB 丝印 / 三候选
  - 旁白 / 字幕 / BGM 重生成，云扬男声；文件 deliver/CircuitContract-demo-v0.26.2.mp4 + .srt

## 2026-12-20 · 视频「为什么需要契约」页按 AI 画板常见错误调研改写

- 调研（docs/AI画板常见错误-调研.md）：DeepPCB 2026（672 个 AI 布局：97% 过 DRC、仅 31% 满足全部工程标准；去耦放远、内存走线不等长、散热过孔在焊盘外）；PCBWay 2026 实案（封装/引脚映射、使能脚悬空、上拉/电源轨接错）；HWE-Bench（整体正确率最高 8.15%、引脚复用冲突）；OmniLayout（79.82% 重叠、72.89% 出界）
- 原「去耦少一颗 / 反馈分压比变了」更像人工改版 → 4 卡改为：97% 过 DRC / 去耦电容放太远 / 等长·散热过孔 / 引脚·封装·使能脚；标题改为「AI 画板：DRC 过了，不等于设计意图对」
- 视频重新合成：6:46 · 20 页（云希男声 +4% · 同一版式）→ deliver/CircuitContract-demo-v0.31.1-r2.mp4（旧文件被占用，另存 r2）

## v0.31.1 · 全量测试修复：按网络 impedance 的 drill；视频更新到 v0.31.1（2026-12-20）

- 全量测试发现：drill 的 impedance 改坏只改板级 `pcb.impedance.ohm`，对按网络/差分对的新 impedance 无效（假“检出”，passedAfter 41/43）
- 修：内存快照注入 `pcb.__impOverride`（drill only）→ evaluator 按网络优先读；`mutateForDrill` 对有 `expect.nets` 的 impedance 写 override=目标×2，返回 `把 <net> 阻抗改到 …（DRILL 注入）`
- CLI e2e 12 项通过：支持 2 条原本 WARN 的契约（passedAfter == breakable − 原 WARN 数=41）；新增「按网络 impedance DRILL 注入 ≥2 条」
- 全量回归：engine 138 OK (系统 python) · expr/perms · llm-proposals 14 · annotations 13 · CLI e2e 12 · report/diff/waive-unwaive 手动 smoke 全过
- 工程状态：46 条 = PASS 44 / WARN 2（LK-0058 DDR / LK-0059 HDMI，imp 待实测）
- 视频更新 **v0.31.1 · 6:35 · 20 页**：数字更新到 46/43；新增「真实注记 7 条」「数值注记 length-budget/impedance」「设置数据源 FR4/真实数据」；重截 locks46/review46；删旧逐条长表以控时；片尾 v0.31.1
## v0.31.0 · 清理右键菜单，功能全部进停靠面板（2026-12-20）

- extension.json：home/sch/pcb 右键菜单 12/14/12 项 → 各 1 项「打开 CircuitContract 面板（停靠右侧）」；menu handlers 16→1
- 面板补齐菜单独有功能：**一键锁定**（lockSelected identity）、**更新基线（选中器件）…**（rebaseline，加入 __cc）、每行 **批准**（approveLock）
- 实测 0.31.0：__cc.rebaseline/approveLock 为 function；工程 46 条 = **PASS 44 / WARN 2**（用户确认保留 LK-0058 DDR / LK-0059 HDMI 两条阻抗契约，待填板厂实测表转 PASS）

## v0.30.0 · 考古阻抗注记 → 现有 impedance 类型（v0.29 数据源接入）

- `impedanceFromText`：阻抗/网络名/数值 → `impedance{ohm,tolerance,mode,nets}`（net anchor，现有类型）：HDMI 100Ω±10%、DDR 80Ω±10% 两条注记已写入原理图
- 实测：scanned 532 · proposals 14（+2 impedance）· apply →45 · approx/real空表 → WARN 2（106.2 vs 80；116.7 vs 100）；real+表(79.5/100.5) → **PASS 45 / WARN 0**
- 测试后撤回 2 条临时 impedance 契约（注记保留）→ 43 PASS，CLI e2e 11/11；测试 13 项
- 待用户提供板厂实测表后方可让阻抗契约 PASS

## v0.29.0 · 阻抗判定数据源可选（近似 / 真实数据）+ FR4 基础数据 + 板厂实测表（2026-12-20）

- 设置页新增「阻抗判定数据源」：`approx` 近似微带（自动、只作提示）/ `real` 真实数据（FR4 参数 / 板厂实测表）
- real 模式展开字段（留空自动带 FR4 基础值）：Dk/εr=4.5、h=0.105mm、t=0.035mm、差分中心距 s=0.203mm + 「板厂/实测阻抗表」textarea（`网络名=Ω` 或 `P,N=Ω`，表值优先）
- 存储 `cc:impedance`：`getImpedanceConfig` / `setImpedanceConfig`；`getPanelState().settings.impedance`
- 几何快照新增 `netWidths`（按网络的主走线宽度直方图）；既有 `impedance` 类型新增按网络/差分对分支（expect.nets + expect.ohm + tolerance + mode:'diff'），无 nets 的旧契约走原逻辑
- 实测：默认 approx→real 保存读回一致；临时 LK-0044（HDMI0_TX0_D0P/D0N 100Ω±10%）：
  · real 空表 → FR4 参数差分近似 **116.7Ω → WARN**
  · real + 表 `…=100.5` → **板厂/实测表 100.5Ω → PASS（PASS 44）**
  · real + 表 `…=120` → **WARN 120Ω**
  · 清理临时契约并还原配置 → **43 条 PASS**
- 注：考古的 `impedance` 文本解析规则尚未接（下一步）；此版先有判定能力与设置入口

## v0.28.0 · 考古数值/线长注记 → 现有 length-budget 类型（2026-12-20）

- 不新增契约类型：`lengthBudgetFromText` 把「长度 + 比较符 + 数值(mm/mil/inch) + 网络名」解析成既有 `length-budget` 的 `{maxMil}`，net 锚点，与人工 LK-0011 同 schema
- `applyAnnotationProposals` 支持 net 锚点（subject kind 'net'）；`scanAnnotations` 传入网络名清单
- 实测：HDMI2.1 页加 4 条线长注记 → scanned 530 / proposals 12（+4 length-budget）→ apply → **43 条 PASS 43 / WARN 0** → drill 40/40 检出；例 HDMI0_TX0_D0P 1128.3 mil ≤3937
- 测试 8 项；阻抗类暂不做（现有 impedance 是板级近似，无按网络阻抗模型，硬套会假 WARN）

## v0.27.0 · 契约考古：真实原理图注记 → 7 条可执行契约（2026-12-20）

- 修契约考古 identity 提案：expect 从 device+footprint 补齐为全量（supplierId/value/params）→ 不再 WARN「未约定参数值」；presence must:true；toPartLite 补字段；新增 build-tools/test-annotations.mjs（5 项）
- 读泰山派原理图（42 页/1497 器件/1010 网络/519 文本）→ 写入 7 条中文【契约】注记（D2 TVS / R16 REXT / C70 / C71 / R18 REXT / R137 SD 检测 / U111 ES8388）
- 实测：scanAnnotations scanned 519→526 · proposals 1→8 · apply 7 → **39 条** · runCheck **PASS 39 / WARN 0** · runDrill total 39 / breakable 36 / detected 36 / passedAfter 36
- 新增 docs/契约考古-真实注记.md（逐条注记、expect、价值与局限）

## v0.26.2 · G4 LLM 契约提案（真实 DeepSeek 实测通过）2026-12-20

- `extension/src/llm-proposals.ts`：`buildProposalPrompt` / `parseProposalReply`（白名单：类型/位号/表达式；identity expect 系统填全量 current 字段）/ `proposeViaLLM`（OpenAI 兼容 /chat/completions）
- `__cc.llmPropose(text)` / `__cc.applyLlmProposals(list)`（写 advisory，provenance.how='nl'）
- 面板「LLM 提案…」按钮：输入描述 → 提案复选框 → 勾选写库
- 设置页：服务商下拉（DeepSeek/OpenAI/自定义）→ 自动填端点+模型下拉（deepseek-v4-pro / deepseek-flash，OpenAI gpt-4o-mini/gpt-4o，自定义可填）；端点说明；API Key 改 password + 「清除 Key」→ `clearLlmKey()`
- 修：扩展宿主无 AbortController（改 Promise.race 超时，llm.ts 同样）；DeepSeek relation 省 subject 容错；identity 补全 expect(supplierId/value/params) → 32/32 PASS
- **真实 DeepSeek 实测（deepseek-flash，6.4s）**：输入 3 个意图 → 3 条提案全过校验 → apply → 32 条 → PASS 32 / WARN 0 → 删除 → PASS 29
- 校验器 14 项测试通过（build-tools/test-llm-proposals.mjs，无需 key）
- 详见 docs/G4-LLM提案.md；缺口清单 G4 → 已补

## v0.24.0 · G6 邻近锚点给 3 个候选，由人选（2026-12-20）

- `annotations.ts`：新增 `anchorCandidates()`（半径 300 内按距离前 3）；`makeProposal` 对 proximity 提案附 `candidates[]`（designator/device/footprint/distance/confidence）
- 面板契约考古弹窗：有多个候选的提案显示「锚点候选」下拉（自研下拉）；`applyAnnotationProposals(indices, picks)` 接受 `picks: {idx: designator}`，按选中候选写 humanRef / expect.device/footprint
- 实测：候选 `R401(113.3) / C747(118.1) / H1(155.6)`；选 C747 → 落库 advisory LK-0030，humanRef=C747，expect device=GRM033R61A104KE15D / footprint C0201（不是默认的 R401）；删除后回到 29 条 PASS
- 版本 v0.24.0；缺口清单 G6 标为已补

## v0.23.0 · G5 契约考古扩展到 PCB 丝印（2026-12-20）

- `scanAnnotations()` 扫完 42 页原理图后，切到 PCB 读 `eda.pcb_PrimitiveString.getAll()`（泰山派 74 条丝印文本）
  → 同样走 `makeProposal()`；不传 x/y（避免 PCB 坐标 vs 原理图坐标的邻近推断）；`source.page='PCB'` + `layer`
- 实测：`scanned` 445 → **519**（=445+74）；耗时 37.2s；提案仍 1 条（丝印未命中约束规则），dropped 518；可取消逻辑不变
- 版本 v0.23.0；缺口清单 G5 标为已补

## v0.22.0 · G3 语义 diff（相对基线快照）（2026-12-20）

- `setSnapshotBaseline()` / `diffSnapshot()`：把当前快照存为基线（`cc:snapbase:<uuid>`：1497 器件 / 1010 网络 / PCB 指标），
  之后对比：器件 added/removed/changed（device/footprint/supplierId/manufacturerId/value/params 前后）、
  网络 added/removed/changed（端点增减）、**电源树**（VCC/VDD/3V3…）、**器件角色**计数、PCB 指标（bbox/铜层/板厚/线宽/过孔/安装孔/阻抗/区域）
- 面板审阅页：新增「设为 diff 基线」「对比基线」按钮（宽弹窗逐项列出）；CLI：`diffbase` / `diff`
- 实测：基线 → diff identical（0 变化）→ 真改 C5 Value 10uF→1uF → diff 报 `器件改 C5: value 10uF → 1uF`（仅 1 处）→ 改回 → identical；PASS 29
- 缺口清单 G3 标为已补

## v0.21.0 · WARN 豁免（必须写理由 + 留痕）+ CLI waive（2026-12-20）

- **G1 WARN 豁免**：新增 `waiveLock(id, reason)` / `revokeWaiver(id)`；仅对 **WARN** 生效；理由必填（空 → 「豁免必须填写理由」）；需要 `approve` 权限（reviewer / owner）
  - 存 `doc.waivers: {lockId, reason, by, at}`；同时 `history` 记 `waived` / `unwaived`
  - `applyWaivers()`：被豁免行 detail 追加 `· 已豁免：理由` + `waived` 对象；summary 新增 `WAIVED` 计数（被豁免的 WARN 不再计入 WARN、不阻塞）
  - `runCheck` / `checkContract` 都走 applyWaivers；`checkContract` 的 head 加 `/ 已豁免 N`，problems 排除已豁免
- CLI 新增 `cc waive <ID> --reason "…"` / `cc unwaive <ID>`；MCP 新增 `cc_waive`（现 7 个 tools）
- 实测（泰山派 29 条）：加临时 advisory 契约（envelope width 约定 99.9 不符）→ WARN 1 → `waiveLock` → **WARN 0 / WAIVED 1**（detail 带「已豁免：…」，by owner，带时间）→ 空理由被拒 → revoke → WARN 1 → 删临时契约 → PASS 29
- 仍只 `sequencing` 一类 SKIP

## 2026-12-20 · G9 真实改版验证 + engine 补齐 7 类（engine only · 138 tests）

- **G9 真实改版验证**：用 `sch_PrimitiveComponent.modify` 真改 C5 的 `Value`（10uF→1uF）→ runCheck **PASS 26 / FAIL 3**
  （LK-0007 identity 值、LK-0010 relation、LK-0019 drc-baseline）→ 改回 10uF → **PASS 29**。见 `docs/G9-真实改版验证.md`
  - 实测注意：modify 后网表/DRC ~2.5s 才一致；改回后 `get()` 读回 Value=10uF、Tolerance=±20% 与初始一致
- **engine 补齐 7 类**（interface / power-tree / module / attested / claim / bom / erc-baseline）：
  `_eval_extra`；`Part` 增 `supplier_id/manufacturer_id`、`Snapshot` 增 `erc`、snapshot_from_baseline 读入 erc；新增 7 个测试 → **138 passed**
  → engine 与扩展同为 **28 类可判**（仅 sequencing SKIP）
- 验收表更新：引擎 138 tests；新增「真实改版验证」一节；缺口清单 G7/G9 标为已补

## v0.20.0 · 全量改坏演练 + 修复意见 + CLI / MCP（2026-12-19）

- **改坏演练** `runDrill()`：29 条契约逐条在**内存快照副本**上改坏一次（不碰真实工程/契约文件）→ 跑同一条判定 → 应 FAIL → `repairSuggestion()` 给修复意见 → 恢复原快照再判 → 应 PASS。
  - 实测：29 条 / **26 条可改坏 → 检出 26（100%）** → 修复后 PASS 26/26；3 条说明型（note/attested/claim）不参与自动判定，标 N/A
  - 26 种可判型各有改坏手法（改型号/值、删器件、断网络/引脚、移电容、改坐标/板框/孔径/线宽/叠层、注入 DRC 间距违规、拉长走线、改阻抗/预算/DRC 基线、删禁布区、改料号、ERC 超基线…）
- **修复意见**：`runCheck()` 的 FAIL/WARN 行新增 `suggestion` 字段；面板审阅页「修复建议：…」；`repairSuggestion()` 覆盖全部类型（写“改回什么值”）
- **面板**：审阅页新增「演练：改坏→修复」按钮 → 宽弹窗表格（契约 / 改坏 / 改坏后 / 修复意见 / 修复后）
- **CLI**（`cli/cc.mjs`，Node 18+，无第三方依赖）：`status / list / check / drill / report / explain / color / annotations / refresh / guide / mcp`
  - 走官方 `lceda-pro invoke` → 扩展上下文 `__cc.*`（与面板同一套判定）；`--json` 机器可读；`check` 退出码 0/3/4 可接 CI
  - **MCP stdio 服务器**（`cc.mjs mcp`）：initialize / tools/list / tools/call；6 tools：cc_status / cc_list / cc_check / cc_drill / cc_report / cc_explain
  - 说明：**没有实时监控 / 文件监听**；检查是“调用时跑一次”（热 ~0.4s，冷 11–16s）。CLI 需要存活的 EDA 会话（工程已打开 + 扩展已安装）
  - 文档：`cli/README.md`（命令、JSON 结构、退出码、MCP 配置、给 AI 的用法）
- 视频（本地 deliver/，未入库）：v0.20.0-r2 —— 6:17 · 19 页 · 云扬男声 · 原创 BGM · 新增「应用场景」「29 不是配额」「怎么用：面板/CLI/MCP」页

## v0.19.3 · 修复 PCB 激活时网表快路径失效 → 冷检查 72s（0.19.2）

- v0.19.2 实测（PCB 激活 → runCheck）：29 条全 PASS ✅，但耗时 **72.3 s**（正常 ~10 s）
- 原因：PCB 激活时 `sch_Netlist.getNetlist()` 返回**空串** → readSnapshotFromNetlist 解析失败 → 回退逐页读（42 页 ≈30-40s）+ DRC
- 新增 `ensureSchematicActive()`：无原理图激活时自动打开并激活一个原理图页；
  readSnapshotFromNetlist 在读取前调用（若读回空串再激活重试一次）；readErcSummary 的回退也复用它
- 预期：任意文档激活下冷检查都走网表快路径（~10s），热检查亚秒

## v0.19.2 · 修复 PCB 激活时 ERC 读取失败 → erc-baseline 变 SKIP（2026-12-19）

- 最终回归发现：契约着色/还原后激活的是 PCB；此时 `sch_Drc.check(...)` 返回非数组 → readErcSummary 返回 null → LK-0029 erc-baseline 变 SKIP（28 PASS / 1 SKIP）
- 修复：readErcSummary 先直接试 ERC；不是数组时**激活一个原理图页再试一次**（和读几何后回原理图的做法一致）
- 回归其余通过：exportCheckReport 4608 字含 erc/bom 行；着色 25 个网络 → 还原；designer 改 hard/删除/建 hard 均被拒；恢复 mode=collaboration role=owner

## v0.19.1 · 修复 erc-baseline 判定行缺少 lockId/type（变量遮蔽）（2026-12-19）

- v0.19.0 的 erc 分支里 `const base = Number(exp.baselineCount)` 遮蔽了行对象 `base` → `{...base, status}` 变成 `{status, detail}`，
  rows 里没有 lockId/type → 面板审阅表那一行的「契约」列为空，按类型筛选也筛不到
- 改名为 `baselineN`；实测（v0.19.0）：29 条汇总全 PASS，ERC 行 detail 正确「ERC 违规 32 ≤ 基线 32 + 允许 0（error 0 / warn 32；整工程）」
- 导入 v0.19.1 后需复测负例（baselineCount 32→31 应 FAIL）

## v0.19.0 · erc-baseline：原理图 ERC 基线（sch_Drc.check）（2026-12-19）

- 找到了之前以为没有的 API：**`eda.sch_Drc.check(strict, userInterface, includeVerboseError)`** → 详细模式返回违规数组
  （`{type:'warn'|'error'|'fatalError', rule, net, primitives}`）；整工程范围（与激活页无关），实测 32 条 warn / 0 error，~350ms
- 新增 `readErcSummary()`：total / errors / warns / rules 分布；runCheck / checkContract / applyContractColors 在存在 erc-baseline 契约时挂 snapshot.erc
- 判定：`expect.baselineCount`（基线违规数）+ `maxNewViolations`（默认 0）→ 新增违规超限 FAIL，否则 PASS（详情带 error/warn 数）
- `createNetContract('erc-baseline')`：用当前 ERC 计数建基线（baselineCount/baselineErrors/maxNewViolations=0）；面板类型下拉新增
- 顺带：createNetContract 的角色强度对 bom/erc-baseline 按 soft 处理（原按 hard 要求 owner）
- **仍 SKIP 仅剩 sequencing 1 类**

## v0.18.0 · bom 弱化版判定（关键料号）（2026-12-19）

- `bom` 契约（部分）：`expect.supplierId` 为 {位号: 料号} 映射 → 逐位号核对 `Supplier Part`；
  任何不一致/器件缺失 → FAIL（advisory → WARN）；全一致 → PASS `N 个关键料的料号一致；未校验价格/库存`
- 若 expect 含 `maxUnitPrice` 或 `minStock` → **SKIP** 并说明「API 未提供价格/库存数据」
- 面板类型下拉新增「BOM/关键料 bom」；createNetContract('bom') 自动取前 3 个带料号器件建契约
- 验收表与演示脚本改写为 v0.17.0 的真实数字（131 测试、27 条、9.8s/0.57s、26 类可判）
- 仍 SKIP：sequencing / erc-baseline（2 类）

## v0.17.0 · keepout 禁布/约束区判定（PCB 区域图元）（2026-12-19）

- 发现 API：`eda.pcb_PrimitiveRegion.getAll()` 可读 PCB 区域图元（泰山派上有 **672** 个：禁止元件 3、禁止布线 3、禁止填充 1、禁止铺铜 656、约束区域 9）
- 几何读取新增 `regions`（id/name/type/layer/polyLen）；`readPcbGeometry` 触发条件列表加入 keepout
- 判定：`expect.region`（区域名或 id）必须存在 + 可选 `ruleType` 比对 → PASS/FAIL；说明里写明"未做几何侵入分析"
- 面板类型下拉新增「禁布/约束区 keepout」，createGeometryContract('keepout') 自动挑一个有名字的禁止元件/布线区
- 仍 SKIP：sequencing / bom / erc-baseline（3 类）

## v0.16.0 · 快照走整工程网表（不再逐页切）+ PCB 几何缓存（2026-12-19）

- **冷读提速**：`readSnapshotAll()` 先用 `sch_Netlist.getNetlist()`（一次拿全工程 1497 器件 + 引脚网络），
  不再逐页 open/activate（42 页×~1s）→ 原本 28–53s；网表读失败才回退逐页读
  - 器件字段：DeviceName→device、FootprintName→footprint、Supplier Part/Manufacturer Part→料号、Value、Unique ID、按 pickParams 取参数
- **几何/DRC 缓存**：`readPcbGeometryAndReturn()` 结果按工程缓存 5 分钟（与快照同 TTL）；带 DRC 的缓存只给需要 DRC 的调用用
  → 5 分钟内重复检查不再每次花 ~1.2s（无 DRC）/ ~18s（DRC）重读
- `refreshSnapshot()` 同时清空快照与几何缓存
- 待实测：导入后验证 26 条仍全 PASS（字段与旧快照是否一致）

## v0.15.1 · 修复报告未写入文件（projectFolder 未 await）（2026-12-18）

- v0.15.0 的 exportCheckReport 把 async `projectFolder()` 当字符串用（Promise 为 truthy）→ 路径变成 `[object Promise]/…` → 保存失败 → 提示"未设置工程目录"
- 改为 `await projectFolder()` + 先 `createDirectoryInFileSystem`；实测 v0.15.0 已能生成 4152 字的正确 Markdown（26 条 PASS）

## v0.15.0 · 检查报告导出（Markdown）（2026-12-18）

- 审阅页新增「导出检查报告…」：先跑一遍 runCheck，再生成 Markdown（工程/时间/版本/契约数 → 汇总表 → 逐条结果 → 契约清单），
  写入工程目录 `.cc/check-report.md`，并在弹窗里显示内容；未设工程目录时只在弹窗展示（不写文件）
- 新增 `exportCheckReport()`（也挂到 __cc 供 CLI 测试）
- 基线：`baseline-v0.14.0` tag + `docs/BASELINE-v0.14.0.md`

## v0.14.0 · 自定义下拉替代原生 select 弹层（2026-12-18）

- 反馈：闪的是**原生下拉弹层的显示范围**（列表高度/滚动范围跳动），不是数据表
- 用自研下拉组件替换全部原生 `<select>` 弹层：按钮 + 绝对定位的列表（max-height 280px、自身滚动、选中高亮）；
  原生 select 仍保留在 DOM（display:none）以兼容现有读 value / 派发 change 的代码
- 动态生成的 select（编辑弹窗里的强度）由 MutationObserver 自动增强
- 无头 Edge 自测：8 个 select 全部增强；打开列表 26 项；点 identity → 值/按钮文案更新、列表关闭、表格筛到 2 行；重开选中项 1 个；errors=[]

## v0.13.9 · 下拉打开时不再重绘表格（筛选签名 / 同内容跳过）（2026-12-18）

- **实测发现**：Chromium 点开 `<select>` 时会先补发 input/change（值未变）→ 0.13.7 的 change→renderRows 仍会重建 tbody → 看到"整个 table 闪一下"
- 新增 `filterSig()` + `lastRenderedSig`：筛选值真变了才 renderRows
- renderRows 再比对最终的 rows HTML：与上次相同则**不动 DOM**（彻底避免无意义重绘）
- CDP 无头实测：真实鼠标点击「类型」→ 0 次表格 DOM 变更；手动派发无变化 change → 0 次；真正把类型设为 identity → 表格更新为 2 条（1 次变更）
## v0.13.7 · 下拉框不再闪：筛选事件只重画数据行（2026-12-18）

- **根因**：筛选控件绑了 `input` → `renderState()`（全量渲染：给 llm 输入框/角色下拉等**重新赋 .value**，并重建表格）；
  点开下拉时触发的事件导致控件被重新赋值 → 下拉闪/关
- 拆分 `renderRows()`（只按筛选条件重画 tbody 数据行）：
  文本筛选 input → renderRows；下拉筛选只在 **change**（真正选定）→ renderRows；筛选/清空不再调 renderState
- 顺带修复：`myRole` 的 change 监听器原本写在 renderState 里 → 每次渲染都重复绑一次（解绑并移到初始化一次）
- 自测（无头 Edge + 真实面板 HTML + 真实 getPanelState 快照）：
  `afterInput rows=26 (before 26)`（input 不再重建）、`afterChange rows=2`（选 identity 后正确筛出 2 条）、`errors=[]`；
  考古点击仍正常（scanCalls=1、toast 提示、按钮状态正确）
## v0.13.6 · 修复 toast 未定义导致考古点击无反应 + 去掉轮询（下拉闪烁）（2026-12-18）

- **根因**：面板脚本从始至终**没有定义 `toast()`**（只定义了 setStatus）。点「契约考古…」时第一句 `toast('正在扫描注记…')` 抛 ReferenceError
  → 跳到 catch（catch 里又调 toast 再抛）→ finally 把「停止扫描」按钮隐藏。所以看起来"无动作、停止按钮消失"
- 新增 `function toast(msg){ setStatus(msg); }` + `window.onerror` 把脚本错误显示到状态栏
- **彻底去掉 5 秒 `setInterval(refresh)`**（busy 守卫在该 webview 里仍会打断下拉）：改为手动「刷新」，操作后仍自动 refresh
- 扫描期间禁用「契约考古…」按钮防重复触发
- **自测**：Node 语法检查 + 无头 Edge 加载真实面板 HTML（__cc 用真实 getPanelState 快照 stub）：
  点击后 `scanCalls=1`、toast 显示「正在扫描注记…」、取消按钮可见，600ms 后提示「没有扫描到可用的注记提案」、按钮恢复、`errors=[]`
## v0.13.5 · 修复 panel-undefined.html（CC_VERSION 求值顺序）（2026-12-18）

- v0.13.4 的 `const PANEL_HTML = '/iframe/panel-' + CC_VERSION + '.html'` 在模块顶部立即求值，而 CC_VERSION 在后面才声明 → 得到 `undefined`
  （报错 `/iframe/panel-undefined.html`；已确认 fileIndex 里 panel-0.13.4.html 确实存在）
- 改为函数 `panelHtmlPath()`，在 openIFrame 时求值；dist 已核对：`return "/iframe/panel-" + CC_VERSION + ".html"`
- 新增 iframe/panel-0.13.5.html
## v0.13.4 · 修复 openIFrame 不接受查询串（改用版本化文件名）（2026-12-18）

- v0.13.3 用 `/iframe/index.html?v=0.13.3` 破缓存 → openIFrame 报「扩展 IFrame 内引用的文件不存在」（按文件路径找，不认 `?query`）
- 改为**带版本号的面板文件名**：`/iframe/panel-<版本>.html`（打包时把 iframe/index.html 复制一份）；旧 URL 不再复用缓存
- index.html 保留（兼容）；此后每次发版需生成对应 panel-<版本>.html
## v0.13.3 · 面板缓存破旧 + 轮询刷新不打断下拉（2026-12-18）

- **为什么会看不到「停止扫描」/点考古没反应**：0.13.2 的 iframe HTML 已经在包里，但 webview 缓存了旧 HTML（同一 URL）→
  改为 `/iframe/index.html?v=<版本>`，重开面板即加载新版
- **下拉框闪一下**：面板每 5 秒 `setInterval(refresh)` 全量重绘（重建 select）→ 现在
  ①下拉/输入框聚焦、弹窗打开时跳过轮询；②状态 JSON 未变时不重绘
- 修复后实测：注记扫描 **37.1s**（扫 445 条文本、产出 1 条提案），取消测试 5s 后请求 → 6.37s 返回 `cancelled:true`
## v0.13.2 · 修复契约考古页面狂切（42×42）+ 可中止（2026-12-18）

- **根因**：`scanAnnotations` 外层遍历 42 页，内部又调用 `collectTexts()`（它也会遍历全部页面）→ 42×42≈1764 次切页，
  在 AI 代理角色下表现为"一直在切页面、停不下来"
- **修复**：扫描时每页只用 `sch_PrimitiveText.getAll()` 读当前页文本，不再嵌套全量遍历
- **新增可中止**：`cancelScan()` 请求 + 面板「停止扫描」按钮（每页检查取消标志，当前页完成即停）；面板显示"正在扫描注记…"
- 实测：旧包扫描运行中通过临时替换 openDocument 抛出错误中断循环，已恢复并验证正常开页
## v0.13.1 · 修复 v0.13.0 缺失的 5 类面板判定（2026-12-18）

- **修复**：v0.13.0 打包源码里 interface/power-tree/module/attested/claim 的判定分支**没有真正写进去**（脚本报成功但源码未变），
  这 5 类在面板仍走旧 SKIP 分支。本版重新插入并核对 dist 含该分支
- 泰山派已建 5 条对应契约（LK-0022..LK-0026），v0.13.0 下显示 SKIP；导入 v0.13.1 后应分别 PASS
## v0.13.0 · 契约着色（网络颜色持久标记）+ 再补 5 类判定（2026-12-18）

- **契约着色**：`applyContractColors()` 按检查结果给契约涉及的网络上色（红=Fail/未解析，橙=Warn，绿=Pass），
  颜色写入 PCB 数据（持久可见，关闭重开仍在）；`clearContractColors()` 还原原始颜色；设置页有按钮
- **新增 5 类判定（面板）**：interface（连接器引脚定义）、power-tree（电源轨存在）、module（成员存在）、
  attested（人证戳展示）、claim（知识断言展示）
- 面板类型下拉新增这 5 类，新增自选中按当前工程自动创建（连接器/电源网/器件等）
- 至此面板可判定 **29 类里的 27 类**；仍 SKIP：sequencing（需上电时序数据）、keepout（需区域图元）、bom（需价格/库存）、erc-baseline（无 ERC API）
## v0.12.6 · 权限守卫补全（2026-12-18）

- 泰山派实测协作模式：agent 全拒、reviewer 只能批准、designer 不能删/不能 hard、owner 全通 —— 通过
- **补齐此前绕过守卫的入口**：`commitLocks`（所有锁定/菜单路径）、`createNetContract`、`createDemoSet`、`applyAnnotationProposals`、`importContracts` / `importFromProjectFile`
- 说明：v0.12.5 及之前 `createNetContract`/`createDemoSet`/导入 未受角色限制，已在本版修复
## v0.12.5 · 差分对 / 几何预算 / DRC 基线（2026-12-18）

- 新增 **diff-pair**：同前缀两条网络的长度偏斜 ≤ `maxSkewMil`；**geometry-budget**：过孔数与最长网络预算；**drc-baseline**：DRC 违规数 ≤ 允许新增
- 几何读取新增过孔数计数；DRC 按需读取触发条件加入 drc-baseline
- 面板类型新增这 3 类（一键按当前工程创建）；createDemoSet 补充 diff-pair / geometry-budget
- 引擎同步新增 7 个测试（共 131 个）
## v0.12.4 · 旧 ID 自动迁移 + 表格独立滚动区（2026-12-18）

- **ID 自动迁移**：加载契约时若发现旧格式 ID（`L-…`/`L-demo-…`），自动按创建时间重编为 `LK-0001…` 并同步 history 引用、立即保存；不再需要手动点设置页的"重编号"
- **滚动区域收敛**：契约表与审阅表包进独立 `.tableWrap`（`max-height: calc(100vh - 300px)`，仅表格内部滚动）；
  表头在该容器内 sticky，不再与工具栏/标签栏重叠
## v0.12.3 · 可读契约 ID + 分类补全 + 表头固定（2026-12-18）

- **ID 方案落地**：新契约一律 `LK-0001` 起单调递增（不再是 `L-<base36>-1` / `L-demo-…`）；
  新增 `renumberContracts()` 把历史契约重编号并同步 history 引用；设置页有「重编号为 LK-0001…」按钮
- **分类 'F? · process'**：补齐 `mounting-hole / trace-width / length-match / impedance` 的
  family/domain/appliesTo（此前不在 CONTRACT_META 中，落到兜底值）
- **表头固定**：契约表 `thead` 改为 sticky，滚动时列名始终可见
## v0.12.2 · 契约详情显示修正（2026-12-18）

- **修复**：整板/网络类契约详情显示"当前找不到该对象"——现在按锚点类型分别显示（整板 PCB / 网络端点数）
- **修复**：详情"分类"一行空白 → getLockDetail 带上 family/domain/appliesTo
- 隐藏对整板/网络无意义的 "锚点 uniqueId 未约定" 行
- 创建时间与历史时间改为**本地时间**（此前显示 ISO UTC）
## v0.12.1 · 空间锚定选区捕获 + 高亮锁定对象（2026-12-18）

- **修复**：创建 placement 时先捕获 PCB 选区再切页读几何（切页会丢选区，之前总是报"需要先在 PCB 里选中器件"）
- **改进**：高亮已锁定改为遍历所有原理图页，取命中最多的一页选中并缩放（原实现只看第一个命中页）
## v0.12.0 · 空间锚定 placement + 高亮已锁定（2026-12-18）

- 新增 **placement** 判定（面板 + 引擎）：按 PCB 器件坐标/旋转与约定比较（容差 tolMm 默认 0.5mm）
  创建方式：PCB 里选中器件 → 类型选「空间锚定 placement」→ 新增自选中
- 几何读取新增 `positions`（位号 → x/y/rot，mm），供 placement 使用
- 面板新增 **「高亮已锁定」**：在当前画布上选中所有被契约锁定的器件并缩放（锁定标记的可视化替代）
- 引擎新增 4 个 placement 测试（共 124 个）

## v0.11.6 · 演示契约集（泰山派 17 条全 PASS）+ 数字格式（2026-12-18）

- 泰山派 4M（RK3588）工程上建立 **17 条"每种类型一条"的演示契约**（见 `contracts/demo-taishan.json`），全部 PASS：
  identity×2 / presence / note / relation / topology / membership / decoupling / pin-assignment / envelope / mounting-hole / trace-width / stackup / safety-spacing / length-match / length-budget / impedance
- 关联性判定把代入值格式化为 4 位有效数字（`C5=1.000e-5` 之类不再显示长尾浮点）
- 演示集 decoupling 改选"电源网络上 1–20 个去耦电容"的网络（避免选到 GND 的 671 个）
- length-match 演示改用 DDR 等长对（DM1/DQ14，长度差 0.0mm）
## v0.11.5 · 面板补齐网络/引脚类判定（2026-12-18）

- 面板判定新增 **membership**（网络成员集合）、**decoupling**（去耦电容数量）、**pin-assignment**（引脚归属）
- 修复多页 nets 合并重复（netlist 是整工程级，逐页 append 导致每个网络端点重复）→ 去重
- 契约考古/演示集补充 membership / decoupling / pin-assignment；面板类型新增这 3 类 + topology，可一键创建
- 至此面板可判定 17 类；仍 SKIP：module/placement/keepout/interface/attestation 等引擎未实现或未完类型
## v0.11.4 · 演示契约集 + presence/note 判定 + 未实现类型 SKIP（2026-12-18）

- 新增 `createDemoSet()`：为"每种可用类型建一条"补齐 identity(值) / presence / note / relation / topology / length-budget / impedance
- 面板判定新增 presence（存在/不存在）与 note（展示注记文本）明确分支；
- **未由面板实现的类型**（membership/decoupling/pin-assignment/module 等）现在明确 SKIP 并提示"由引擎判定（CLI: cc check）"，不再误报 PASS
- 泰山派 v0.11.3 实测：阻抗正值（63.6/34.7Ω）、等长组可创建并判定（长度差 81.4mm > 5mm → FAIL）、安规间距（DRC）PASS、几何读取 1.2s
## v0.11.3 · 阻抗线宽过滤 + 等长组选区捕获（2026-12-18）

- **修复**：微带近似在走线过宽时算出负数阻抗（泰山派 1.524mm 线 → -24.8Ω）→ 过滤 w 过大（5.98h/(0.8w+t) ≤ 1.05）的线宽
- **修复**：创建等长组时先捕获 PCB 选区再切页读几何（切页会丢选区，之前永远报"需要选中 2 个网络"）
- 泰山派实测：阻抗 0.089mm→63.6Ω、0.254mm→34.7Ω；几何读取 1.2s（DRC 按需后 20.5s→1.2s）
- 泰山派功能验收：多页检查 PASS、几何 4 类契约 PASS、RBAC 守卫生效、`.cc/contracts.json` 已写出
## v0.11.2 · 叠层单位换算 + DRC 按需读取（2026-12-18）

- **修复**：`pcb_Layer.getStackup()` 的厚度单位是 **mil**，之前当 mm 用（板厚显示 63 而非 1.6mm，阻抗也偏大）→ 统一换算 mm
  实测泰山派板：12 层铜 / 29 层 / 板厚 1.6mm / 铜厚 0.035mm / 介质 0.105mm
- **性能**：DRC 改为**按需读取**（仅当存在 `safety-spacing` 契约时才跑 `checkDetailed`）
  → 泰山派板几何读取由 20.5s 降至约 2.5s（DRC 单独约 18s）
- 实测：42 页 / 1529 器件（去重 1497）多页快照冷读 53s、缓存后检查 9ms

## v0.11.0 ~ v0.11.1 · 多页原理图支持与快照缓存（2026-12-18）

- **多页工程**：`readSnapshotAll()` 遍历全部原理图页合并器件/网络；检查、详情、批准、定位均改用
  → 实测 泰山派 RK3588 工程：**42 页 / 1529 器件**，冷读约 79s（每页约 1.9s 打开激活）
- **契约考古** 同样跨页扫描注记
- **快照缓存**：同一工程 5 分钟内复用上次器件快照，避免每次检查重扫 42 页；设置页可手动「刷新快照」
- 单页工程行为不变

## v0.10.2 · 等长组与特征阻抗（2026-12-18）

- 新增 `length-match`（等长组）：多个网络总长度差需在容差内（从 PCB 走线累计，mil→mm）
- 新增 `impedance`（特征阻抗）：按微带线近似模型由叠层介质厚度/介电常数 + 铜层线宽/厚度估算
- 面板类型新增"等长组""特征阻抗"；几何读取触发条件同步
- 引擎新增 7 个测试（共 120 个）；类型数 29（7 族）

## v0.10.1 · 叠层与安规间距判定（2026-12-18）

- 读取 PCB 叠层：铜层数、总层数、板厚（readPcbGeometry）
- `stackup` 判定：铜层数 / 板厚 / 板宽高与约定不符即 FAIL
- `safety-spacing` 判定：以 PCB DRC 的间距类违规为依据（无违规 PASS，有违规 FAIL，无 DRC 数据 SKIP）
- 面板类型新增"板框叠层""安规间距"；几何读取触发条件同步
- 引擎新增 7 个 stackup/spacing 测试（共 113 个）

## v0.10.0 · 铜层线宽过滤 + 网络长度预算（2026-12-18）

- **线宽**：只统计铜层（顶层/底层/内层 15–46）线段，丝印/装配等不再计入
- **网络长度**：读取每条铜层线段，按网络累加长度（mil），供等长/长度预算使用
- 新增 ``length-budget`` 判定：超出 maxMil / 低于 minMil 即 FAIL（soft 为 WARN）；网络缺失 → 未解析
- 引擎新增 5 个 length-budget 测试（共 106 个）
- README 修正赛道标注为**工具生态赛道**，徽章数字更新

## v0.9.8 · 检查结果说明改为"比对了什么"（2026-12-15）

- 同一性 PASS 不再笼统写"一致"，而是列出约束范围与比对值，例如：
  `约束 value 一致（参数值 10nF）；未约束 device,footprint,supplierId,params`
- 全量约束时列出：`型号 …，封装 …，料号 …，参数值 …`
- 引擎与扩展同步；新增 2 个说明测试（共 101 个）
## v0.9.7 · 识别"圆形填充"安装孔 + PCB 选中计数（2026-12-15）

- **修复**：安装孔识别只看焊盘，而本工程的安装孔是 Multi-Layer 上的**圆形填充**（选中类型显示 Region/Fill）→ 现在同时识别 Fill 圆形（直径 ≥ 2mm），实测识别到 4 个 3.1mm 孔
- **修复**：面板"新增自选中"只统计原理图选区 → 现统计原理图 + PCB 选区
- 创建安装孔契约时若 PCB 选中了具体孔，**只约束选中的那些**，并在理由里注记
- 理由一并保留（provenance.note）
## v0.9.6 · 面板版本号与模式说明同步（2026-12-14）

- **修复**：面板头部显示 v0.6.2 —— `CC_VERSION` 自 0.6.2 后未随 manifest 递增；现同步为 0.9.6
- **修复**：设置页仍写"角色与权限将在 v0.6.1 生效" —— 权限层已在 v0.9.1 落地，文案更新
- 构建自检新增**版本一致性校验**：bundle 内 CC_VERSION 必须等于 manifest 版本，否则打包失败
## v0.9.5 · 几何契约记录理由 + 安装孔位置/孔径判定（2026-12-14）

- **修复**：几何契约忽略理由，provenance 固定写"由当前 PCB 几何创建" → 现改为记录用户理由
- **修复**：安装孔契约不检测位置与孔径变化 → 几何读取新增孔位（mm），expect 记录 `holes[{x,y,d}]` 与容差
- 判定：孔数、孔径、孔位（默认容差 0.5mm）任一变化即 FAIL；无安装孔时拒绝创建并提示
- 引擎同步新增 5 个安装孔测试（共 99 个）
## v0.9.4 · 修复历史/详情弹窗撑满、按钮不可见（2026-12-14）

- **现象**：设置 → 查看历史后弹窗被内容撑到与停靠面板等高，取消/确定按钮被顶出可视区，无法关闭
- **修复**：`#modal` 限定 `max-height:84vh` 并改为纵向 flex；`#modalBody` 内部滚动；按钮区固定不滚
- 蒙层点击与 Esc 均可关闭；关闭时恢复 OK 按钮与宽度
- 弹窗新增 `hideOk` 选项，去掉原先依赖"任意点击恢复按钮"的脆弱逻辑
## v0.9.0 ~ v0.9.3 · 约束范围 / 标签体系 / 权限 / 几何 / LLM（2026-12-13）

### v0.9.0 约束范围（constrain）
- 从理由推断约束字段：只提到"值"→ 只锁 `value`；提到型号/封装/料号则一并锁
- 引擎与扩展均按 `constrain` 只比较被约束字段；详情显示"约束范围"

### v0.9.0 标签体系
- 每个类型挂 `family / domain / appliesTo`（7 族 × 电气/机械/布局/制造/流程）
- 面板新增"分类"列与 **领域/适用** 两个筛选；引擎提供 `registry.meta()`

### v0.9.1 权限层
- 角色：owner / designer / reviewer / agent；个人模式恒为 owner
- 动作守卫：AI 只能提提案；设计者不能删除、不能建/改 hard；评审只能批准
- 契约与历史记录 `role`；设置页可选择"我的角色"

### v0.9.2 几何类契约
- 新增 `mounting-hole`（安装孔）、`trace-width`（走线宽度）；`envelope` 可判定
- 读取 PCB 几何：外包络、线宽区间、孔径/数量（mil→mm），读后自动切回原理图
- 面板"从当前 PCB 创建几何契约"；设置页可查看几何摘要

### v0.9.3 LLM 适配器（可选）
- `parseViaLLM()`：OpenAI 兼容接口，默认关闭；规则解析优先
- 模型输出必须通过表达式白名单 + 位号校验，不合格丢弃
- 设置页配置端点/模型/Key；多模态入口留待接入视觉模型

## v0.8.2 · 自带表达式求值器（修复关联性检查失败）（2026-12-13）

- **根因**：扩展运行在受限沙箱里，`new Function` 不可用 → 报 `undefined is not a constructor`，所有 relation 契约判 FAIL
- 新增 `src/expr.ts`：自研词法/递归下降求值器（算术、比较、and/or、括号、abs/min/max/round），**不依赖 eval/Function**
- 白名单函数与未知标识符校验；`build-tools/test-expr.mjs` 覆盖 8 个正例 + 3 个恶意输入（全部拒绝）
- 引擎侧的受限 AST 求值保持不变，两端语义一致
## v0.8.1 · 从理由解析关联表达式（规则版）（2026-12-13）

- 面板关联性契约新增「从理由解析」：把“R4和R6的值应相等，且在30k-50k之间”自动变成 `R4 == R6 and (R4 >= 30k and R4 <= 50k)`
- 支持句式：相等 / 区间 / 上下限 / 倍数 / 等于；解析失败会说明支持哪些句式，不会瞎猜
- 引擎与扩展各实现一份同规则解析（`cc/nl.py` 与 `parseRelationText`），新增 7 个测试（共 83 个）
- 关联性契约在未填表达式时，也会先尝试从理由自动解析
## v0.8.0 · 关联性契约 + 面板筛选/考古/历史（2026-12-13）

- **新契约类型 relation**（第 7 族）：用表达式约束多对象数值关系，如 `1.44/((R5+2*R8)*C1) >= 900`
  支持 `47nF` / `10k` / `4.7M` 写法；对象缺失或参数无法解析 → 未解析（fail-closed）
- 引擎新增受限表达式求值（白名单 AST）与 7 个测试；注册表 25 型 / MVP 13
- 面板：操作按钮改 **2×2**（定位/详情/修改/删除）
- 面板：ID/类型/对象/强度/来源/理由 **六维筛选**，默认按创建时间**倒序**（最新在最上）
- 面板：内置 **契约考古**（扫描注记 → 勾选提案 → 应用）
- 设置页新增 **操作历史**（最近 200 条）

## v0.7.0 · 同一性契约约束参数值/参数 + 契约详情（2026-12-13）

- **修复**：同一性契约只比较型号/封装，改 C1 47nF→42nF 仍 PASS
  现在 `expect` 额外记录 **参数值 value**、**关键参数 params**（容差/耐压/温度系数…）、厂商，
  指纹也带上 value；任何一项漂移即 FAIL（soft/advisory 为 WARN）
- **旧契约**（无 value）检查时给 **WARN「未约定参数值」**，提示重新锁定，不再假装通过
- 契约表按钮改为 **定位 / 详情 / 修改 / 删除**
- 新增「详情」：逐对象对比 **约定 vs 当前**（型号/封装/料号/厂商/参数值/参数/锚点），并显示溯源与历史
- 引擎同步：`_eval_part` 比较 value/params，新增 5 个测试（共 69 个）

## v0.6.2 · 导入路径修正 + 全局提示（2026-12-13）

- **确诊**：`openReadFilePathDialog` 实际返回**单个字符串路径**（诊断记录 `kind: "string"`），旧代码按数组取 `paths[0]` 得到首字符 `"D"`
- 归一化处理：string / string[] / File / `{path}` 四种形态
- 面板新增**全局 toast**：任何页签的操作结果都会浮出提示（此前"从工程 .cc 导入"无反应，是因为提示只画在"契约"页）
## v0.6.1 · 修复契约导入（2026-12-13）

- **现象**：设置页「导入…」选文件后提示"读取文件失败"（导出正常）
- **处理**：对话框返回值不再假定是字符串路径，按三种形态兼容：File 对象 / 路径字符串 / `{path}`
- 记录诊断信息 `cc:import:last`（返回类型、长度、首项），便于定位客户端返回结构
- 新增「从工程 .cc 导入」：不弹对话框，直接读 `<工作目录>/.cc/contracts.json`
## v0.6.0 · 面板成为统一操作台（2026-12-13）

- 三页签：**契约 / 审阅 / 设置**；菜单保留为应急出口
- 契约页：新增自选中（类型/强度/理由）、逐条**改强度/改理由**、**删除**、刷新
- 审阅页：一键运行检查，展示 PASS/WARN/FAIL/未解析/SKIP，结果可定位
- 设置页：工作目录、工作模式（个人/协作）、契约导入导出、诊断、版本
- 新增直连函数：`getPanelState` / `lockSelected` / `updateLock` / `deleteLock` / `runCheck` / `setWorkMode`
- 破坏性操作（改/删）走面板内二次确认，并写 `history`
## v0.5.5 · 面板直连取数，杜绝旧数据（2026-12-13）

- 直连模式下面板不再依赖"加载时那一次消息"，改为调用 `parent.__cc.getPanelPayload()` **主动拉取**，每 5 秒刷新一次
- 版本号、对象列表、计数都来自同一次真实读取，不会再出现"表格是新的、版本是旧的"
- 消息模式保留为兜底（直连不可用时）
## v0.5.4 · 面板数据带上版本号（2026-12-13）

- **修复**：`panelPayload` 的返回对象漏了 `version`（上一次替换未命中且未断言），面板版本标签只能显示 `—`
- 现在返回 `version: CC_VERSION`，面板直接渲染，版本号与产物一致
- 一并补回 `lastAction`（面板轮询兜底会用到）
## v0.5.3 · 面板对象显示全部成员 + 版本取自回传（2026-12-13）

- **修复**：面板"对象"列只显示 `anchor.humanRef`（首个成员），多对象契约看起来像单对象
  改为显示全部成员（如 `R5+R8+C1`），并带成员数
- **修复**：面板版本标签写死导致显示 0.4.11；改为从扩展回传的 `payload.version` 渲染
- 注记挖掘去重同步改为按"类型 + 成员集合"，并给新契约写入 `subject`
## v0.5.2 · 修复模块加载期崩溃（菜单全无响应）（2026-12-13）

- **根因**：0.5.0 的批量替换误删了 `locateContract` 函数，但 `__cc` 仍引用它 → 模块**加载即抛 ReferenceError**，扩展导出全空，所有菜单点击静默失败
- 恢复该函数，并新增**构建后自检** `scripts/check-bundle.mjs`：用 stub 在 Node 里加载产物，校验
  1. 模块体不抛错；2. 清单里 16 个 `registerFn` 都真实导出
- 打包后回读 zip 内 manifest 版本，确保产物与版本一致
## v0.5.1 · 修正清单版本号（2026-12-13）

- **问题**：0.5.0 的打包脚本在写版本号前抛错，导致 `extension.json` 仍是 0.4.11；客户端按"同版本替换"处理，扩展进入半装状态（菜单无响应）
- 修正清单为 0.5.1，并在打包后**校验 zip 内 manifest 版本**
- 后续打包流程：先 bump 版本 → 构建 → 打包 → 回读校验
## v0.5.0 · 契约主体改为"一次操作"（2026-12-13）

- **模型**：契约新增 `subject`（`kind: part | set | net | board` + `members[]`），一条契约可以覆盖**多个对象**
- **去重规则**：按"类型 + 成员集合"判定 —— 同一批对象再锁一次就原地更新；换一批对象则生成新契约
- **判定**：多成员逐个求值取最差（任一台漂移即 FAIL/WARN），失败信息按成员列出
- **交互**：面板"对象"列显示 `U4+C1`；定位会**同时选中全部成员**；批准会逐个更新成员基线
- **兼容**：旧契约没有 `subject` 时按单对象（`anchor`）处理；schema 与引擎同步支持
- 引擎新增 5 个 subject 测试（共 64 个）

## v0.4.11 · 重新锁定保留 id 与理由（2026-12-13）

- **根因**：去重逻辑是"删除旧契约 + 新建"，导致同一位号再次锁定时 **id 变了、理由被清空**
- 改为**就地更新**：保留原 id、原理由（新锁若无理由则沿用旧理由），只更新强度/锚点/expect
- 命中时写 history `updated`，可追溯"何时重新锁定"
## v0.4.10 · 停靠面板可拖拽调宽（2026-12-13）

- 面板左缘新增**拖拽条**（7px，悬停高亮），拖动实时改窗口宽度（60ms 节流）
- 宽度范围 300–900，刷新/重开后**记住上次宽度**（`cc:dock:width`）
- 双击拖拽条恢复默认 380
- 实现方式：面板经直连调用 `parent.__cc.resizeDockPanel` → `sys_IFrame.modifyIFrame`（CLI 实测 380→520→300 均返回 true）
## v0.4.9 · 修复面板脚本崩溃导致"连接中"（2026-12-13）

- **根因**：0.4.6 把 `btnCheck`/`btnHistory` 换成 `onclick=reload` 时去掉了 id，脚本仍执行 `$('btnCheck').addEventListener` → 空指针异常 → 后续 `modeTag` 与 `hello()` 全不执行，面板永远停在"连接中"
- 改为取到元素再绑定（判空），并加 `window.onerror`：任何脚本异常直接显示在头部标签与状态行
- 版本标签便于确认页面版本

## v0.4.8 · 面板窗口强制重开 + 版本标签（2026-12-13）

- `openIFrame` 同 id 只是把旧窗口显示出来，不会重新加载 HTML → 改装前先 `closeIFrame` 再打开
- 面板头部增加版本标签，避免"改了没生效"的误判

## v0.4.7 · 探测面板直连父窗口（2026-12-13）

- `SYS_IFrame` 只有 open/close/hide/show/modify，**没有消息 API**；此前的 postMessage 属于未承诺行为
- 新增探测：若 iframe 与编辑器同源，面板可直接拿到 `parent.__cc`（扩展调试桥），从而**不需要消息通道**
- 面板头部显示当前模式：**直连模式** / 消息模式；直连时行点击直接调用 `parent.__cc.locateLock`
## v0.4.6 · 面板降级为只读看板，动作改走菜单（2026-12-13）

- **实测结论**：iframe → 扩展的消息**只在页面加载时那一次可靠**（hello 到达；之后的 locate/request 从未到达）
- 因此面板不再承担动作：改为**只读看板**（契约/审阅/审批），提供"刷新"（重载页面重新握手）
- 新增菜单「定位契约…」：从列表里选一条 → 在画布选中并缩放（走原生对话框，可靠）
- 批准仍走菜单「用当前状态更新契约基线」
## v0.4.5 · 定位结果用轮询回传（2026-12-13）

- 实测：定位**能成功**（高亮+缩放），但"扩展 → 面板"的回发消息不稳定，状态一直停在"正在定位"
- 改为**面板主动轮询**：点击后每 700ms 发一次 `request`，从 `payload.lastAction` 读结果（最多 6 次）
- 定位走**快速路径**：直接读当前激活页器件并选中，不再每次都 openDocument（此前会卡十几秒）
- 完整流程的就绪等待从 15s 降到 3s

## v0.4.4 · 定位快速路径与诊断（2026-12-13）

- 收到面板消息即写 `cc:panel:last{stage:received}`，用于判断"消息是否到达"
- 定位加 6s 超时兜底，保证一定回包
- 面板 2.5s 无响应时提示"未收到扩展响应"

## v0.4.3 · 修复停靠面板打不开（2026-12-13）

- **根因**：`getViewportSize()` 是**同步返回对象**，代码里对它调 `.catch` 直接抛异常
- 改为 try/catch 读取宽高，兜底 1600×900；几何实测：1560×992 视口 → 380×882 面板、x=1172、y=56
- 已用 CLI 验证 openIFrame/closeIFrame 该几何可正常打开与关闭

## v0.4.2 · 停靠模式 + 定位可观测（2026-12-13）

- 新增「打开契约面板（停靠右侧）」：380px 窄窗贴右、不置灰，实测**不遮挡画布操作**
- 停靠模式下定位**不再收起面板**（悬浮大面板时代才需要收起）
- 契约行改用**行内 onclick**（绕开事件委托），点击后状态行立即显示"正在定位 …"，扩展回包后显示结果
- 暴露 `handlePanelMessage` 供 CLI 直接验证消息处理
## v0.4.1 · 定位时收起面板（2026-12-13）

- **修复体验**：面板是模态 Dialog，会盖住画布、也会挡住 toast，导致"点了没反应"
  现在点击契约行会**先收起面板 → 再定位 → toast 提示**；失败同样用 toast 说明原因
- 面板动作写入 `cc:panel:last`（类型/结果/时间），便于远程排障
- 实测：`hideIFrame` / `showIFrame` / `closeIFrame` 均可用；面板打开时 `locateLock` 本身执行成功
## v0.4.0 · 面板可用：定位 / 审阅 / 时间线（2026-12-13）

- **点击定位**：契约行点击后在画布定位（原理图优先，PCB 兜底；自动选中并缩放）
- **变更审阅**：面板内一键跑检查，列出 PASS/WARN/FAIL/未解析/SKIP；行可点击定位；FAIL/WARN 支持一键「批准」
- **审批时间线**：`history` 记录 created / promoted / mined / approved / deleted，可在面板查看
- 判定逻辑抽为 `evalRows`，菜单检查和面板检查共用同一套语义
- 面板新增「批准」动作：写 provenance + history，可追溯
## v0.3.5 · 面板接入真实数据（2026-12-12）

- 打通 iframe ↔ 扩展的 `postMessage` 通道：面板打开即握手，扩展用 `event.source` 回发真实契约
- 面板改为**真实数据**：契约列表、计数（hard/soft/advisory）、工程名、生成时间
- 拿不到数据时明确显示"未连接"，**不再用示例行冒充**
- 握手记录写入扩展配置 `cc:panel:hello`，便于远程排障
## v0.3.4 · 注记证据并入人工契约（2026-12-12）

- 再次挖掘时，若已有同 位号+类型 的人工契约，把注记原文并入其 `provenance.note`（保留证据、不叠加重复条目）
- 用于恢复被 0.3.2 之前版本误删的注记证据

## v0.3.3 · 修复注记契约被覆盖 + 时间显示（2026-12-12）

- **修复**：对某个位号「一键锁定」时，会把同类型的**注记契约删掉**（去重过宽）
  现在改为**就地升级**：保留原文与出处，只提升强度并追加 `promoted@时间`
- **修复**：契约详情里的时间显示为 UTC（如 15:07），改为**本地时间**（23:07）
- 挖掘写入时若已有人工契约，不再叠加重复条目
## v0.3.2 · 手动指定工程目录（2026-12-12）

- 新增「设置工程目录…」：选择一次本地 `.eprj3` 工程目录，按工程 uuid 记住
- 解决工程不在默认 projects 目录（如 `D:\JLCEDA\...`）时无法写入 `.cc/contracts.json` 的问题
- 写入优先级：用户指定目录 → 默认工程根目录扫描
## v0.3.1 · 契约文件进工程目录（2026-12-12）

- 新增 `.cc/contracts.json`：本地 `.eprj3` 文件夹工程直接写进工程目录，可随工程进 git
- 读取优先级：工程目录 → 扩展配置 → 文档目录镜像
- 云端工程没有本地目录，自动退回镜像（不报错）
- 扩展「检查契约」的 advisory 漂移改为 **WARN**（此前静默算 PASS），与 Python 引擎语义一致
## v0.3.0 · 契约考古（2026-12-12）

- 新增「契约考古：扫描注记…」：扫描原理图文字 → 过滤模板噪声 → 规则分类 → 位号/邻近锚点 → 提案
- 提案默认 `advisory`、不自动落库、`provenance.how = annotation` 且保留原文与位置
- 与 Python 引擎打通：扩展写出的契约可通过 `cc validate` / `cc check`
- schema 与注册表新增 `annotation` 来源、顶层 `updatedAt`
- 实测：12 条文字 → 1 条提案（C1），11 条噪声被过滤

## v0.2.7 · 持久化与自测（2026-12-11）

- 修复 `getDocumentsPath()` 未 await 导致镜像从未写入的 bug
- 契约双写：扩展配置 + `Documents/LCEDA-Pro/circuit-contract/contract-<uuid>.json`
- 读不到配置时按工程名回找；删除配置后可从镜像恢复并回写
- 新增 `selftest()` 与 `globalThis.__cc` 调试桥，支持 CLI 端到端验收

## v0.2.6 · 镜像持久化（2026-12-10）

- 增加文档目录镜像写入，解决"卸载/重装扩展导致配置丢失"

## v0.2.5 · 契约管理（2026-12-10）

- 「契约详情」只读展示；「管理契约」支持改强度、改理由、删除
- 修复列表里 `rebaseline@…` 噪声显示

## v0.2.3 · 型号等价（2026-12-09）

- 型号比较容忍 LCSC 后缀：`NE555DR` ≡ `NE555DR_C7593`；不同料号仍判不同
- 同位号+同类型自动去重；新增「用当前状态更新契约基线」

## v0.2.2 · 三条锁定路径（2026-12-09）

- 取消链式对话框（选择框里再开输入框会卡住）
- 拆为：一键锁定 / 填写理由 / 选择类型；新增「自检（诊断）」

## v0.2.1 · 文档激活修复（2026-12-09）

- 修复在 PCB 中检查时 `DOCUMENT_NOT_ACTIVE`：`openDocument` 后必须 `activateDocument`
- 检查后把焦点切回原 PCB

## v0.2.0 · 选→锁→查闭环（2026-12-06）

- 从选中集创建契约、契约列表、检查（PASS/FAIL/未解析）
- 三键锚点解析（EXACT/RENAMED/MOVED/AMBIGUOUS/MISSING）

## v0.1.0 · 骨架（2026-12-06）

- EDA 扩展骨架（菜单 + 内联面板）、原理图/PCB 选中集读取
- Python 引擎：contract@0.3 schema、24 型注册表、锚点解析、38 单测
