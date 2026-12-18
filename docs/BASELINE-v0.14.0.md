# 基线 v0.14.0（2026-12-18）

> 这是目前功能最完整、且经真实工程验证的基线。之后的开发以它为参照；回退时 checkout 这个 tag。

## 基本信息

| 项 | 值 |
|---|---|
| 版本 | v0.14.0（manifest / CC_VERSION / bundle 一致）|
| git tag | `baseline-v0.14.0`（同一提交也打了 `v0.14.0`）|
| 安装包 | `deliver/circuit-contract-latest.eext`（173.8 KB）|
| 引擎测试 | 131 passed（`python -m unittest discover -s tests -t .`）|
| 工具测试 | test-expr（8 正例+3 恶意）、test-perms（10 断言）、check-bundle（16 menu handlers）|
| 验证工程 | 泰山派4M（RK3588）开发板_2026-12-18（42 页 / 1497 器件 / 12 层）|

## 已经稳定可用的能力

**契约类型（29 类建模；25 类面板可判定）**
identity（含仅值 constrain）· presence · note · relation · topology · membership · decoupling · pin-assignment · interface · power-tree · module · attested · claim · placement · envelope · mounting-hole · trace-width · stackup · safety-spacing · length-match · length-budget · impedance · diff-pair · geometry-budget · drc-baseline
（仍 SKIP：sequencing / keepout / bom / erc-baseline）

**面板（3 页签：契约 / 审阅 / 设置）**
- 契约表：ID（`LK-0001…` 可读自增）、类型、分类、对象、强度、来源、理由；筛选（ID/类型/对象/强度/来源/理由/领域/适用）；表头固定 + 表格独立滚动；表头不再闪
  （v0.14.0 起用**自研下拉组件**替代原生 `<select>` 弹层）
- 详情 / 修改 / 删除 / 定位 / 高亮已锁定（跨页选中最多的页）
- 检查（runCheck）四态 PASS/WARN/FAIL/未解析 + SKIP；检查结果可定位
- 契约考古：扫 42 页 **37.1s**（445 条文本 → 1 条提案）；可中途「停止扫描」（~6.4s 返回 cancelled）
- 契约着色（网络颜色持久标记）：按结果给涉约网络上色（红 Fail / 橙 Warn / 绿 Pass），可一键还原原色
- 设置：工作目录 / 个人·协作模式 / 角色 / LLM(可选) / 导入导出 / 操作历史 / 诊断 / 快照刷新 / 重编号 / 查看几何

**协作 & 权限（本机角色，无账号体系）**
owner / designer / reviewer / agent；守卫覆盖 lockSelected、commitLocks、update/delete/approve、createGeometryContract、createNetContract、createDemoSet、applyAnnotationProposals、import*、renumber、apply colors

**数据与持久化**
`.cc/contracts.json`（工程目录）+ 扩展配置 + 文档目录镜像 三级；旧 `L-…` ID 自动迁移为 `LK-xxxx`；history 留痕

## 泰山派实测数字（v0.13.1 / v0.14.0 前后）

- 多页快照冷读 28–53s（视是否含 DRC），缓存命中 8–9ms；快照 TTL 5 分钟
- PCB 几何读取 ~1.2s（DRC 按需：含 DRC 的检查 ~57s，其中 DRC ~18s）
- 38? 器件 1497，网络 1010(净表)/987(走线长度)，过孔 3477，安装孔 10，线宽 0.089–1.524mm
- 板子 118.75×83.44mm，叠层 12 层铜/29 层/板厚 1.6mm（叠层厚度 mil→mm 已修）
- 演示契约集 26 条 / 25 种类型，全 PASS（`contracts/demo-taishan.json`）

## 已知限制（照实写）

- 协作角色只是本机设定，不是真实账号认证
- 画布"锁定标记"是批量选中/缩放（非客户端常驻角标）；网络着色是持久的替代方案
- 阻抗是微带线近似，非场求解；power-tree 未校验域间直连；module 的 allowNew 未校验
- 快照缓存为 5 分钟 TTL，过期后首次检查要重读
- sequencing / keepout / bom / erc-baseline 四类会显示 SKIP（不误报 PASS）

## 复现

```
node build-tools/build.mjs            # esbuild IIFE → extension/dist/index.js
node scripts/check-bundle.mjs ...      # CC_VERSION 与 manifest 一致、16 menu handlers
python -m unittest discover -s engine/tests -t engine
# 打包: 把 extension/{extension.json,dist,iframe,images,locales,LICENSE,.sdk-manifest.json} 压成 .eext
```

真实工程回归：用 `deliver/circuit-contract-latest.eext` 导入 EDA → 打开泰山派工程 → 面板「审阅」→ 运行检查（应 26 PASS）。
