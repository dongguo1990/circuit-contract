# G4 · LLM 契约提案（自然语言 → 契约提案）实测记录（2026-12-20）

> 模型：DeepSeek `deepseek-flash`（用户自己的 API Key，已存于本机 cc:llm）
> 端点：https://api.deepseek.com/chat/completions · 超时 120000ms

## 流程

1. 设置页 LLM：服务商下拉选 DeepSeek → 自动填端点 + 模型下拉（deepseek-v4-pro / deepseek-flash）→ 填 API Key（password 框，可「清除 Key」）→ 保存
2. 契约页点「LLM 提案…」→ 输入一句描述 → `llmPropose(text)`
3. LLM 返回 JSON proposals → **白名单校验**（类型 identity/presence/relation/note；位号必须存在；表达式走 validateExpr；identity 的 expect 由系统用当前器件填全量字段）
4. 面板显示复选框 → 人工勾选 → `applyLlmProposals` 写成 **advisory** 契约（provenance.how='nl'）

## 实测（v0.26.2，2026-12-20）

输入：`C5 的容值不能改；C5 和 C4 的值应相等；U48 的型号必须保留`
（约 6.4s）

| 提案 | type | designator | expect | confidence |
|---|---|---|---|---|
| C5 的容值不能改 | identity | C5 | device=CL05A106MQ5NUNC, footprint=C0402, supplierId=C15525, value=10uF, params={Tolerance:±20%, Temperature Coefficient:X5R} | 0.95 |
| C5 与 C4 容值应相等 | relation | C5 | expr: C5 == C4 | 0.9 |
| U48 的型号必须保留 | identity | U48 | device=ESD5341N-ES, footprint=DFN1006-2L-RD, supplierId=C5199191 | 0.85 |

`applyLlmProposals` → 32 条（LK-0030/31/32 advisory）→ `runCheck`：

```
PASS 32 / WARN 0 / FAIL 0 / UNRESOLVED 0 / SKIP 0
  LK-0030 identity C5 PASS
  LK-0031 relation PASS（C5 == C4 成立）
  LK-0032 identity U48 PASS
```

删除 3 条 LLM 契约 → **PASS 29**。

## 真实模型暴露并已修的格式问题

- v0.26.0：DeepSeek 的 relation 提案**没有 subject** → 被校验器以“缺少 subject”丢弃（1/2）。
  修：relation 允许省 subject，designator 从 expr 推断（v0.26.1）。
- v0.26.1：identity 的 expect 只填 device/footprint → 判定 `WARN: 契约未约定参数值（旧契约）`。
  修：identity expect 从当前器件补全 supplierId/value/params（v0.26.2）→ 32 条全 PASS。
- 扩展宿主没有 `AbortController` → `LLM 提案失败：AbortController is not a constructor`。
  修：改成 Promise.race + setTimeout（v0.25.1，llm.ts 同样修）。

## 安全 / 边界

- 默认关闭；未启用/未填端点不会发请求
- LLM 只提议案：不直接落库；默认 advisory；人工勾选确认
- 白名单校验（类型/位号/表达式），恶意或不合格提案被丢弃并给原因
- API Key 只在 `cc:llm` 本机扩展配置；输入框 type=password；有「清除 Key」→ `clearLlmKey()`
- mocks 测试：`build-tools/test-llm-proposals.mjs` 14 项通过（不需要 key）


## 保留下来（2026-12-20 晚）

按用户要求，这 3 条 LLM 提案**不再删除**，作为工程的一部分保留：

- `LK-0030 identity C5`（advisory）：C5 的容值不能改
- `LK-0031 relation C5`（advisory）：C5 == C4
- `LK-0032 identity U48`（advisory）：U48 的型号与封装均不得变更

→ 工程当前 **32 条契约**（29 条手工 + 3 条 LLM advisory），`runCheck` = **PASS 32 / WARN 0 / FAIL 0 / 未解析 0 / SKIP 0**。
→ `runDrill` = total 32 / breakable **29** / detected **29** / notApplicable 3 / passedAfter 29
（3 条 LLM advisory 被改坏后是 WARN 而非 FAIL，同样被检出，修复后 PASS）。
→ 演示视频 v0.26.2（6:16，21 页）新增「LLM 提案 · DeepSeek 实测」页与「还有这些新能力」页，并把演示数从 29 更新为 32。
