# esp32s3-led-board — 用 `jlc-pcb-route` 完成的整板布线案例（ESP32-S3 + WS2812B×8）

这是 `jlc-pcb-route` 的**整板落地案例**（100×55 mm / 2 层 / 1.6 mm / 40 器件 / 21 网络），
验证「两点关系 → chamfered 走线 / 45° 扇出 / waypoints / 过孔」能直接接到真实工程、GND 铺铜与导出。

> 完整交付（**SYSTEM 框图页 + 5 页新画法原理图 + 最终 PCB 同一工程**、Gerber/BOM/CPL、客户端实拍、验证记录）见
> [`../../../../docs/case-esp32s3-led/`](../../../../docs/case-esp32s3-led/README.md)。

## 结果摘要

| 项 | 结果 |
|---|---|
| 最终铜 | **95 段 track / 37 个 via**：信号 39/9 + 5V 32/4 + 3V3 12/4 + GND 12/20 |
| 信号 route（skill 输出） | **29 条**（DP/DN 2 条 waypoint 主干 + 27 条 chamfered）；折角 **90°×2、45°×75、135°×1**；长度 ≈ 8586.8 mil；仅 2 条 USB-C D− 底层例外 |
| 5V/3V3 | 5V 40/32/22 mil（26 pad 全连）、3V3 24 mil（9 pad 全连）——沿用已验证电源干线，信号绕开它们重新选路 |
| GND | 三块互相搭接的大面积铺铜（主体 `(20,20)-(3917,1850)`、右上 `(1122,1840)-(3917,2145)`、左上 `(20,1840)-(315,2145)`，两层）+ 20 缝合过孔 + U1 EP 9 pad 互连 |
| 本地校验 | skill `verify` 0 error / 2 条已声明 USB-C D− 例外；本板合并验证 `logs/final-merged.json`：ok=true、0 error、5V/3V3/全部信号 connected、GND external-pour |
| 网表 | `netcheck` OK（127 pins ↔ 170 pads；去掉 U1 12 个 PAD_NET 伪 pad，保留物理散热 via） |
| 客户端 DRC | **16 条 Safe Spacing**：12＝U1 官方 WROOM 封装 0.4/0.25 mm 散热 via × EP 互连短线；4＝J1 槽孔区域；No Connection=0 / Netlist=0 / Via Size=0 / Physical=0 |
| 导出 | Gerber 15 文件、BOM（PCB/原理图各 10 行）、CPL 40 件、2D/3D 截图 5 张（`pcb/`） |
| 测试 | `node tests/run.js` → **327 passed / 0 failed**（含本板 29 路信号） |

## 目录内容

| 路径 | 内容 |
|---|---|
| `design.json` | 最终设计（信号新布线 + 电源/GND + 完整 `sch`/`pcb`） |
| `design-v1-legacy.json` | 第一代旧设计备份（89 段/37 via；5V/3V3/GND 来源） |
| `plan/integrate-routing.js` | 用本 skill 的 `examples/esp32s3-led` 信号，在 5V/3V3 作为障碍下重新选路并合成 `design.json` |
| `plan/finalize-board.js` | 客户端内：DRC 规则（铺铜直连 / via size 0.39/0.24 / Pad↔Via 0.04）+ 三块搭接 GND 铺铜 + 重铺 + DRC |
| `plan/strip-u1-padnets.js` | 去 U1 12 个 PAD_NET 伪 pad（保留物理 via；netcheck 用） |
| `plan/pads.json` / `plan/routes.js` | 170 真实焊盘（J1 大 pad 已按 footprint 修正）/ 旧手写布线（电源/GND 来源） |
| `logs/final-merged.json` | 信号+电源+GND 合并后的 verify 输出（0 error、2 例外） |
| `logs/build-v3.json` | 工程构建报告 |
| `pcb/` | Gerber/BOM/CPL/截图/`drc.json`/`manufacturing-report.json`/`design-final.json`/`final-merged.json`/`routed-signals.json` |

## 复现

```powershell
cd skills/jlc-pcb-route
node tests/run.js                                  # 327 passed
node examples/esp32s3-led-board/plan/integrate-routing.js   # 生成 examples/esp32s3-led-board/design.json
# 构建 + 客户端铺铜/规则 + 网表 + 导出（需 easyeda-eprj3 与 EDA 客户端；命令见 docs/case-esp32s3-led/README.md）
```

说明：`integrate-routing.js` 读取本 skill 的 `examples/esp32s3-led/{input,plan,routed}.json`；
`finalize-board.js` 通过 `eda.js run` 在客户端会话内执行（规则/铺铜持久化在工程里）。
`build --force` 会清空铺铜与规则，必须重跑 `finalize-board.js`。

## 已知边界（诚实版）

- 保留 U1 官方封装 12 个散热 via → DRC 余 16 条 Safe Spacing（见上）；若追求 0 DRC 需改 U1/J1 封装。
- 天线禁铜按模块外形 `x 325..1093, y 1855..2165`（≈ 8.25..27.75 mm、y≥47.1 mm），侧向 15 mm 净空未满足；工程内未画 keepout region。
- 工艺/电气风险未因布线完成而消失：AMS1117 散热/C4 10 µF、5V 峰值 0.65 A > USB 500 mA、470 µF 热插拔、C9 封装与 BOM 行、USB 2 层无受控 90 Ω 等；**未投板/未实测**。
- 本 router 只做**两点关系 + 计划**的 chamfered 走线；不是全自动布线器，复杂拓扑/既有干线避让需 plan 与集成脚本。
