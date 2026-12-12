# Changelog

所有版本对应真实提交，可用于复盘开发过程。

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
