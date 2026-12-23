# esp32c3-min — ESP32-C3 最小系统：SYSTEM 框图 + 详细原理图（旧规则历史案例）

本目录是一份**旧规则历史案例**：由另一 AI 在 `jlc-product-engineer` 的「系统框图 + 原理图同工程」流程中生成，
现作为历史证据保留在仓库顶层 `projects/`，**不作为当前规则的验证通过案例**。

> **当前规则复核结论**：用当前 `pke audit`（保守标签框高 16）复核，本工程有 **10 条 `L-OVERLAP`**（旧规则下
> 10 单位引脚间距的纯标签重叠）。工程文件按要求**原样保留、未重跑 `pke clean`、未改动**；本目录的
> `verification.json` / `netlist-crosscheck.json` 等是**旧规则时期的历史记录**，不能当作当前规则通过依据。

## 工程（原样保留）

- 打开：嘉立创 EDA 专业版 → 打开 [`esp32c3-min.eprj3`](esp32c3-min.eprj3)（folder 格式；同目录 `sch/`、`pcb/` 必须一起保留）。
- **2 页，同一工程**：
  - 第 1 页 `SYSTEM`：A3 系统框图（USB-C 5V 输入 / 3.3V LDO 稳压 / ESP32-C3 主控 / 按键与电源指示 / 排针扩展 + 图例）；纯图形、0 电气网络、无标题栏；
  - 第 2 页 `1_ESP32C3_MIN`：A3 详细原理图（16 器件 / 10 网络 / 48 个网络标签 / 3 个电源符号 / 1 个总功能框；带标题栏“页 2 共 2”）。
- `pcb/` 为空：本案例只做原理图 + 框图，不含 PCB/BOM/制造文件。
- 工程文件（`.eprj3`、`.esch2`、`.ecfg`、`.evar`、`design*.json`、`wiring.json`、`label-anchors.json`）与源案例副本逐字节一致，未修改。
- 框图独立渲染中间工程（单页 `SYSTEM`）：[`../esp32c3-min-block/esp32c3-min-block.eprj3`](../esp32c3-min-block/esp32c3-min-block.eprj3)（非第二交付工程）。

## 当前规则复核（历史案例，非通过）

- 当前 `pke audit`（保守标签框 16 高）报 **10 条 `L-OVERLAP`**：`CC1/5V/GND`（x=130 附近）、`GND/3V3`（x=447.5）、`3V3/GND/UART_TX/UART_RX/EN/BOOT`（x=1305 附近）、`UART_TX/UART_RX`（x=1130）等；不是网表/连接错误。
- 这是已修复的**纯标签重叠**问题（规则见 `skills/jlc-product-engineer/references/clean-wiring-and-labels.md`）：旧产物按 10 单位标签高估算，当前规则按 16 单位并硬性不重叠。
- 按要求**不重跑 clean、不改工程**；若要在当前规则下复用，需要另取副本重跑 `clean`、重截页面并重做验证（会改变页文件与校验），本目录不包含该结果。
- 历史记录（旧规则时期）：`verification.json`、`netlist-crosscheck.json`（44 项断言）、`netlist-audit.json`、`client-netlist.json`、`logs/`、`tools/` 保留用于追溯；其中旧规则曾记录 audit 通过、lint 48 = 42 L010 + 6 L005（框图 RECT 被当 block frames 的已知误报）。
- `screenshots/` 为源案例的两页原始截图：[`SYSTEM.png`](screenshots/SYSTEM.png)、[`1_ESP32C3_MIN.png`](screenshots/1_ESP32C3_MIN.png)（哈希与源一致）。

## 检查命令

```powershell
# 在 skills/jlc-product-engineer 下执行（预期：10 条 L-OVERLAP，历史案例口径）
node scripts\pke.js audit --project ..\..\projects\esp32c3-min
```

通用流程与检查码见 [`skills/jlc-product-engineer/SKILL.md`](../../skills/jlc-product-engineer/SKILL.md)；
工程总表见 [`projects/README.md`](../README.md)。
