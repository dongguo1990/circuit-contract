# CircuitContract CLI · 给人和 AI 用的接口

> v1.0.0（配套扩展 v0.20.0）· Node 18+（ESM，无第三方依赖）
> 底层：官方 `lceda-pro` CLI → `invoke` → 扩展上下文 `globalThis.__cc.*`（与面板同一套判定）

## 它是什么 / 不是什么

- ✅ **终端、脚本、CI、其他 AI 工具（Claude / Cursor / 任何会跑命令的 Agent）都能调用**：
  列契约、运行检查、拿修复建议、逐条改坏演练、导出报告、网络着色…
- ❌ **不是实时监控**：没有文件监听。检查是**你调用时运行一次**（`cc check`）。
  改完一堆东西 → 调一次 → 给结论。本机实测：热检查 ~0.4s、冷检查 11–16s（42 页 / 1497 器件 / 含 DRC）。
- 前提：客户端已打开目标工程，且已导入 CircuitContract 扩展（`deliver/circuit-contract-latest.eext`）。
  原因：判定在 **EDA 扩展上下文** 里跑（要读它的器件/网络/几何/DRC）。
- 另有**离线引擎**（`engine/`：`python -m cc validate|check|resolve|types`）可脱离 EDA 在 CI 跑，但需要一份绑定的 snapshot；日常现场判定用本 CLI。

## 快速开始

```powershell
cd D:\DeepSeekTask\JLCEDA\circuit-contract
node cli\cc.mjs status          # 当前工程 / 扩展版本 / 契约统计
node cli\cc.mjs list            # 列出契约
node cli\cc.mjs check           # 运行检查（人读）
node cli\cc.mjs check --json    # 机器可读（给 AI / 脚本）
node cli\cc.mjs drill           # 逐条改坏演练（29 条 → 26/26 检出）
node cli\cc.mjs report --out out.md
node cli\cc.mjs explain LK-0029 --json
node cli\cc.mjs color apply     # 按结果给网络上色；clear 还原
node cli\cc.mjs annotations     # 扫描原理图注记 → 提案（约 40s）
node cli\cc.mjs guide --json    # 给 AI 工具看的自描述
```

## 命令表

| 命令 | 作用 | 退出码 |
|---|---|---|
| `status` | 工程、扩展版本、契约计数、模式/角色 | 0 |
| `list [--type T]` | 契约列表（id 类型 目标 强度 理由） | 0 |
| `check [--all] [--strict]` | **运行一次检查**：summary + rows（FAIL 行带 `suggestion` 修复建议） | 0 无 FAIL/未解析；3 有 FAIL 或未解析；4 `--strict` 且有 WARN |
| `drill` | **逐条改坏演练**（内存快照副本，不碰工程）：每条 before→broken→suggestion→after | 0 = 全检出且修复后 PASS |
| `report [--out FILE]` | 导出 Markdown 检查报告到 `.cc/check-report.md`（并可选另存） | 0 |
| `explain <ID>` | 某条契约的 expect vs current 详情 | 0/3 |
| `color apply\|clear` | 按结果显示网络颜色 / 还原 | 0/3 |
| `annotations` | 契约考古：扫描注记→提案 | 0 |
| `refresh` | 清空快照+几何缓存（下次重读） | 0 |
| `guide` | JSON：命令、返回结构、注意事项（喂给 AI 的说明） | 0 |
| `mcp` | 启动 **MCP stdio 服务器**（见下） | — |

全局选项（任意位置）：`--json` 机器可读；`--session <sid>`；`--timeout <ms>`；环境变量 `CC_LEDA_EXE`。

### `check --json` 返回结构（节选）

```json
{ "ok": true, "at": "2026-12-19 23:01:21",
  "summary": { "PASS": 29, "WARN": 0, "FAIL": 0, "UNRESOLVED": 0, "SKIP": 0 },
  "rows": [ { "lockId": "LK-0001", "type": "envelope", "target": "PCB",
              "strength": "hard", "status": "PASS", "detail": "外包络 118.75×83.44 mm 在容差内" } ] }
```

FAIL/WARN 行会多一个 `suggestion`（修复意见），例如：

```
FAIL  LK-0027  keepout  PCB  找不到区域 NO_SUCH_REGION（可能被删除或改名）
      修复建议：恢复区域「CONSTRAINT2」及其规则类型（9）。
```

### `drill --json` 返回结构

```json
{ "ok": true, "at": "…",
  "summary": { "total": 29, "breakable": 26, "detected": 26, "notApplicable": 3, "passedAfter": 26 },
  "rows": [ { "id": "LK-0001", "type": "envelope", "before": "PASS", "broken": "FAIL",
              "mutation": "板框宽 118.75 → 128.75 mm", "detail": "宽 118.75 → 128.75",
              "suggestion": "把板框恢复为 118.75 × 83.44 mm。", "after": "PASS" } ] }
```

- `breakable` = 可判定型（26）；`notApplicable` = note / attested / claim（说明型，不参与自动判定）
- 「改坏」只改**内存快照副本**，跑完即丢弃；真实工程与 `.cc/contracts.json` 不动。
- 「修复」= 丢弃改坏副本、回到原快照，再判一次。

## MCP（给 Claude Desktop / Cursor 等 AI 工具）

`node cli/cc.mjs mcp` 在 **stdio** 上实现 JSON-RPC 2.0 MCP：
`initialize` · `tools/list` · `tools/call` · `ping`；通知不回复。

暴露 6 个 tool：`cc_status`、`cc_list`、`cc_check`、`cc_drill`、`cc_report`、`cc_explain`。

Claude Desktop / Cursor 的 mcpServers 配置例（Windows）：

```json
{
  "mcpServers": {
    "circuit-contract": {
      "command": "node",
      "args": ["D:\\DeepSeekTask\\JLCEDA\\circuit-contract\\cli\\cc.mjs", "mcp"]
    }
  }
}
```

已实测：`initialize` → `protocolVersion 2024-11-05`；`tools/list` → 6 个 tools；`tools/call cc_status` → 返回当前工程与计数。
（MCP 只是另一层壳；最终调用的仍是面板那套 `__cc.*`。）

## 典型 AI 用法（系统提示词里可以这么写）

> 你正在修改一块立创EDA 工程。每次改完，调用 `cc check --json`：
> - `summary.FAIL > 0` 或 `UNRESOLVED > 0` 时，停止；逐条读 `rows[].detail` 和 `rows[].suggestion`，按建议修复后重新 `cc check`。
> - 不要修改契约来「通过」——除非用户明确同意，并用审批更新基线。
> - 想知道契约里都写了什么：`cc list --json`；想看改坏演练：`cc drill --json`。

## 限制（如实）

- 依赖 GUI 客户端会话（`lceda-pro session list` 有 alive）；纯 headless CI 请用离线引擎 + snapshot。
- 每次 `invoke` 有进程开销；一次 `cc check` 内部只调一次 `runCheck()`，热检查 ~0.4s（另加 node 启动 ~0.1s）。
- 没有实时文件监听 / 没有 daemon；「立刻判坏」应理解为「调用 check 时马上得到判定」。
- 角色（权限）是**本机设定**，CLI 以当前设置的角色运行（受同一套守卫约束）。
- `cc annotations` 会切页扫描（约 37–40s）；`cc drill` 冷启动约 10–15s。
