# CircuitContract 检查报告

- 工程：泰山派4M（RK3588）开发板_2026-12-18
- 时间：2026-12-19 08:13:51
- CircuitContract 版本：0.15.1
- 契约数：26

## 汇总

| PASS | WARN | FAIL | 未解析 | SKIP |
|---|---|---|---|---|
| 26 | 0 | 0 | 0 | 0 |

## 逐条结果

| 状态 | 契约 | 类型 | 对象 | 说明 |
|---|---|---|---|---|
| PASS | LK-0001 | envelope | PCB | 外包络 118.75×83.44 mm 在容差内 |
| PASS | LK-0002 | mounting-hole | PCB | 安装孔 10 个（孔径 3.2/3.2/2.3/2.3/2.3/2.3/2.3/2.3/2.3/2.3，孔位一致） |
| PASS | LK-0003 | stackup | PCB | 叠层 12 层铜（总 29 层，板厚 1.6 mm） |
| PASS | LK-0004 | trace-width | PCB | 线宽区间 0.089~1.524 mm |
| PASS | LK-0006 | length-match | PCB | 长度差 0.0mm ≤ 容差 5mm（DDR_CH0_DM1_B=15.7mm，DDR_CH0_DQ14_B=15.7mm） |
| PASS | LK-0007 | safety-spacing | PCB | DRC 未报告间距类违规 |
| PASS | LK-0008 | identity | C5 | C5: 约束 value 一致（参数值 10uF）；未约束 device,footprint,supplierId,params |
| PASS | LK-0009 | presence | C4 | C4 存在（CL05A106MQ5NUNC，10uF） |
| PASS | LK-0010 | note | C5 | 注记：演示：布局与丝印保持现状 |
| PASS | LK-0011 | relation | C5+C4 | C5 == C4 → 成立（C5=1.00e-5, C4=1.00e-5） |
| PASS | LK-0012 | length-budget | VDD2H_DDR_S3 | 网络 VDD2H_DDR_S3 长度 10209.8 mil 在预算内 |
| PASS | LK-0013 | impedance | PCB | 估算阻抗 34.7Ω（约定 34.7Ω，近似微带模型） |
| PASS | LK-0014 | topology | VDD_CPU_BIG1_MEM_S0 | 端点集合一致 |
| PASS | LK-0015 | membership | VDD_CPU_BIG1_MEM_S0 | 网络 VDD_CPU_BIG1_MEM_S0 成员一致（6 个端点） |
| PASS | LK-0016 | decoupling | VDD_CPU_BIG1_MEM_S0 | 网络 VDD_CPU_BIG1_MEM_S0 去耦电容 3 个 ≥ 要求 3 |
| PASS | LK-0017 | pin-assignment | C5 | C5 的 2 个引脚归属一致 |
| PASS | LK-0018 | placement | U48 | U48 位置 (-741.3, -153.54) mm 未移动（容差 0.5mm） |
| PASS | LK-0019 | diff-pair | PCB | 差分对偏斜 0.0 mil ≤ 10 mil |
| PASS | LK-0020 | geometry-budget | PCB | 过孔 3477 个，最长网络 164390 mil（在预算内） |
| PASS | LK-0021 | drc-baseline | PCB | DRC 违规 0 条 ≤ 允许 0 |
| PASS | LK-0005 | identity | U48 | U48: 型号/封装/参数一致（型号 ESD5341N-ES，封装 DFN1006-2L-RD，料号 C5199191） |
| PASS | LK-0022 | interface | CN2 | CN2 的 29 个引脚定义一致 |
| PASS | LK-0023 | power-tree | PCB | 电源轨 5 条均存在（域间直连未校验） |
| PASS | LK-0024 | module | PCB | 模块成员存在 5/5 |
| PASS | LK-0025 | attested | PCB | 已验证戳：owner（演示：attested） |
| PASS | LK-0026 | claim | PCB | 知识断言：演示：claim |

## 契约清单

| ID | 类型 | 强度 | 对象 | 理由 | 来源 |
|---|---|---|---|---|---|
| LK-0001 | envelope | hard | PCB | 测试：envelope 不可变更 | selection |
| LK-0002 | mounting-hole | hard | PCB | 测试：mounting-hole 不可变更 | selection |
| LK-0003 | stackup | hard | PCB | 测试：stackup 不可变更 | selection |
| LK-0004 | trace-width | hard | PCB | 测试：trace-width 不可变更 | selection |
| LK-0006 | length-match | hard | PCB | 演示：DDR_CH0_DM1_B 与 DDR_CH0_DQ14_B 长度差 ≤ 5mm | selection |
| LK-0007 | safety-spacing | hard | PCB | 安规间距测试：DRC 判定 | selection |
| LK-0008 | identity | hard | C5 | 演示：只约束参数值（型号/封装变化不报错） | selection |
| LK-0009 | presence | hard | C4 | 演示：该器件不得被删除 | selection |
| LK-0010 | note | advisory | C5 | 演示：仅记录意图，不参与自动判定 | selection |
| LK-0011 | relation | hard | C5+C4 | 演示：C5 和 C4 的值应相等（同为 10uF） | selection |
| LK-0012 | length-budget | soft | VDD2H_DDR_S3 | 演示：网络 VDD2H_DDR_S3 长度不超过 15315 mil（当前 10209.8 mil） | selection |
| LK-0013 | impedance | soft | PCB | 演示：特征阻抗约 34.7Ω（微带近似） | selection |
| LK-0014 | topology | hard | VDD_CPU_BIG1_MEM_S0 | 演示：网络 VDD_CPU_BIG1_MEM_S0 的连接集合不得变化 | selection |
| LK-0015 | membership | hard | VDD_CPU_BIG1_MEM_S0 | 演示：网络 VDD_CPU_BIG1_MEM_S0 的成员集合不得变化（6 个端点） | selection |
| LK-0016 | decoupling | soft | VDD_CPU_BIG1_MEM_S0 | 演示：VDD_CPU_BIG1_MEM_S0 至少保留 3 个去耦电容 | selection |
| LK-0017 | pin-assignment | hard | C5 | 演示：C5 的 2 个引脚网络归属不得变化 | selection |
| LK-0018 | placement | hard | U48 | 空间锚定：U48 位置不可移动 | selection |
| LK-0019 | diff-pair | hard | PCB | 演示：diff-pair | selection |
| LK-0020 | geometry-budget | hard | PCB | 演示：geometry-budget | selection |
| LK-0021 | drc-baseline | hard | PCB | 演示：drc-baseline | selection |
| LK-0005 | identity | hard | U48 | 恢复：测试误删后重建 | selection |
| LK-0022 | interface | hard | CN2 | 演示：interface | selection |
| LK-0023 | power-tree | hard | PCB | 演示：power-tree | selection |
| LK-0024 | module | hard | PCB | 演示：module | selection |
| LK-0025 | attested | attested | PCB | 演示：attested | selection |
| LK-0026 | claim | advisory | PCB | 演示：claim | selection |
