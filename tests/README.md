# tests/cli · 现场验收用例（v0.20.0）

这 4 个用例在**真实客户端 + 真实工程**上跑，覆盖"建契约 → 持久化 → 恢复 → 失败路径 → 接口回归"，用于每次发版后的回归，也作为比赛要求的三类可运行测试案例。

## 前置条件

| 项 | 要求 |
|---|---|
| 客户端 | 嘉立创EDA 专业版（已在 4.1.126 / 4.1.128 上验证） |
| 扩展 | 已导入 `circuit-contract`（0.20.0 及以上） |
| 工程 | 客户端里已打开一个含器件的工程；默认用位号 `U4` |
| 命令行 | `lceda-pro` CLI 可执行（桌面版自带） |

## 一键运行

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests/cli/run.ps1 -Designator U4
```

显式指定会话：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests/cli/run.ps1 -SessionId <sessionId>
```

退出码：`0` 全通过；`1` 有用例失败；`2` 环境不满足（没会话/没扩展）。

## 用例清单

| 文件 | 验证什么 | 预期 |
|---|---|---|
| `01_selftest.js` | 建契约 → 写镜像 → 判定 | `locks=1`、`mirror.exists=true`、`pass=1 fail=0` |
| `02_restore.js` | 删掉扩展配置 → 从镜像恢复 | 恢复 1 条并自动回写配置 |
| `03_negative.js` | 注入指向不存在器件的契约 | 判定 `MISSING`，`fail>=1`，且自动清理 |
| `04_regress.js` | 文档激活 / 器件 / 网表 / PCB DRC | 全部可读，返回耗时 |

## 最近一次实跑（2026-12-09，客户端 4.1.128）

```
session  = b2acc951-…（New Project_2026-12-06_16-13-21）
extension = circuit-contract v0.2.7

[PASS] case1 create/mirror/judge  (2429 ms)
       target=U4 / NE555DR_C7593  locks=1  mirror.exists=true  pass=1 fail=0
[PASS] case2 restore from mirror  (1064 ms)
       beforeLocks=1 → afterDelete=0 → restored=1 → configRewritten=true
[PASS] case3 unresolved must FAIL (2755 ms)
       L-FAKE-999 status=MISSING  pass=1 fail=1
[PASS] case4 api regression       (2476 ms)
       comps=58  netlist=33/16 nets  drc state=failed total=1
result: all cases passed
```

## 说明

- 用例通过 `lceda-pro invoke --ext-uuid <uuid> --code-file ...` 在**扩展上下文**执行，因此能访问 `sys_Storage` / `sys_FileSystem`。
- 用例 3 会临时写入一条假契约，`finally` 里必定清理；即使断言失败也不会污染工程。
- 位号由 runner 注入（改写脚本里的默认值），避免 `--args` 在 PowerShell 下被转义破坏。


---

## 新增：CircuitContract CLI 端到端自测（2026-12-20，推荐）

旧的 4 个脚本是 v0.2.x 时代写的（默认位号 U4 在别的工程可能不存在，用 `-Designator <存在的位号>` 指定）。
新的 CLI 端到端自测不依赖位号：

```powershell
# 前置：客户端已打开工程且已装入 circuit-contract 扩展（v0.20.0+；当前 v0.24.0）
node tests/cli/05_cli_e2e.mjs
```

它通过 `cli/cc.mjs` 依次验证（实测 11 项全过，退出码 0）：

| # | 验证 |
|---|---|
| 1 | `guide` 返回 JSON 自描述（≥5 commands）|
| 2 | `status --json`：工程名、契约数（泰山派 29）|
| 3 | `check --json`：summary 输出；FAIL=0 / 未解析=0；rows 数 == 契约数；FAIL 行带 suggestion |
| 4 | `explain <第一条ID> --json` 能读 |
| 5 | `drill --json`：breakable == detected（26/26）；passedAfter == breakable；breakable + notApplicable == total |

最近实测（2026-12-20，v0.24.0，泰山派 4M）：

```
ok  guide 输出了命令列表 (14)
ok  status: 工程 泰山派4M（RK3588）开发板_2026-12-18 · 契约 29
ok  check: summary={"PASS":29,"WARN":0,"WAIVED":0,"FAIL":0,"UNRESOLVED":0,"SKIP":0}
ok  check: rows 数量 == 契约数 (29)
ok  explain: LK-0001 详情可读
ok  drill: summary={"total":29,"breakable":26,"detected":26,"notApplicable":3,"passedAfter":26}
全部通过：11 项（CircuitContract CLI e2e）
```
