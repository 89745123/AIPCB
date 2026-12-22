# esp32s3-led-clean — 干净走线/标签风格（5 页完整示例）

ESP32-S3 + USB-C + AMS1117 + 74AHCT1G125 + WS2812B×8 的 5 页原理图，用
`wire → build → fix-nc → clean → audit` 流程生成。

- `before/`：旧画法工程截图（端口 U 形远路 / 标签叠放 / 长线+红点多）。
- `after/`：新画法截图（端口贴脚直连、短桩+标签、SW 1-2 tie、电源符号+标签、LED 链总线）。
- `design.json`：器件、摆放、生成后的 wires/flags/ports/frames。
- `wiring.json`：端口、`busNets`（仅 LED_CHAIN 的 5V/GND）、`flagPins`、`stubLengths`（J1=45）。
- `design-final.json`：显式 NC 的 ERC/netlist-audit 视图（不是 build 输入）。
- `label-anchors.json`：规划锚点/器件值；`clean` 会按成品几何重新逐链放标签。
- `project/`：构建后的完整工程（可打开/复核）。
- `netlist-audit.json`、`verification.json`：验证记录。

## 与旧版的布局差异

- `J1` 保持原方向（引脚在左、标签在左）；`J1` stub 用 45 以避开引脚号文字。
- `R3/R4` 右移 20（`x=490`），给 `USB_DP/USB_DN` 标签留出 SMB 与端口空间。
- `MCU_DP/MCU_DN` 端口在 `U1.13/14` 左侧 75 处直线短接；
  `LED_DIN_3V3`、`LED_SIG0` 端口同法贴脚；LED_CHAIN 的 `LED_SIG0` 端口贴 `D1.DIN`。
- 5V/GND：
  - USB 页：5V 符号在 C1/C3/C9 电源轨（`C9.2`），GND 符号在 `U4.2`；其余 5V/GND 脚用同名标签；
  - LDO 页：3V3 在 `U2.2`、5V 在 `U2.3`、GND 在 C4/C5 tie；
  - MCU 页：3V3 在 R1/R2 tie、GND 在 `U1.40`；
  - LED_SHIFT：5V 在 `U3.5`、GND 在 `U3.1`；
  - LED_CHAIN：5V/GND 走 `busNets` 物理树 + 各一个电源符号。
- 其余多脚信号（EN/BOOT/USB_DP/DN/CC1/CC2…）用短 stub/tie + 同名标签；同网标签分散、
  不叠放；`clean` 按真实 symbol 本体/位号/值文字/端口名字放位。

## 复现

```powershell
# 在技能根目录运行；客户端需保持运行（几何/构建/截图需要）
node scripts\pke.js wire  --design examples\esp32s3-led-clean\design.json --spec examples\esp32s3-led-clean\wiring.json
node scripts\pke.js build --design examples\esp32s3-led-clean\design.json --dir examples\esp32s3-led-clean\project --schematic-only --force
node scripts\pke.js fix-nc --project examples\esp32s3-led-clean\project --refs D8.2
node scripts\pke.js clean --project examples\esp32s3-led-clean\project --spec examples\esp32s3-led-clean\label-anchors.json
node scripts\pke.js audit --project examples\esp32s3-led-clean\project
node scripts\pke.js final --design examples\esp32s3-led-clean\design.json
```

## 验证结果（本机 EasyEDA Pro 4.1.128）

| 检查 | 结果 |
| --- | --- |
| `pke wire` + `pke check` | OK（0 error / 0 warning） |
| `pke audit` | OK：55 个打印标签、8 个端口、0 堆叠/重叠/压器件/压文字/压端口 |
| lint-layout | 0 error / 39 L010 warning（标签 stub 端点；已知） |
| validate | 0 error / 0 warning |
| ERC（design-final，--no-pcb） | 0 error / 0 warning |
| netlist audit | spec 40 parts / matches built；netcheck OK；mechanical OK |
| 客户端 sch-drc | 0 fatal / 0 error / 0 warn（先 `fix-nc D8.2`；未补时报 1 warn） |
| 客户端 netlist | 40 parts / 162 pins / 21 nets |
| 渲染 | `after/1_USB_IN.png` … `5_LED_CHAIN.png` |

说明：`L010` 来自 stub/tie 端点无负载（参考图同样有悬空短桩）；门禁要求 0 error，但必须
如实报告 L010 数量。LED_CHAIN 的 5V/GND 为总线，其余页为标签+符号混合风格。

## 更新

- **纯标签防重叠**：`clean`/`audit` 改用保守标签框（高 16、宽 `6.2×字符数+8`）并硬性选择不重叠
  候选；本示例已重新 `clean`，55 个打印标签 0 重叠（此前 J1/U1 相邻 10 单位引脚上的纯标签会叠字），
  `after/1_USB_IN.png` … `5_LED_CHAIN.png` 已用客户端重新截图。
- **系统框图规格**：新增 `diagram.json`（5 模块 + 按键子框 + 图例，A3），可用
  `render-blockdiagram.js --spec diagram.json --merge --into <工程>` 原生并入本工程（第 1 页 `SYSTEM`）；
  合并后的完整交付（SYSTEM + 5 页原理图 + PCB）见仓库 `docs/case-esp32s3-led/`。
