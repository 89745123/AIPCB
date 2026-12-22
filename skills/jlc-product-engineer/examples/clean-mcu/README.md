# clean-mcu — 单页 MCU 对照示例（端口贴脚 + 短桩标签）

用最小的 8 件电路演示「参考图」里的 MCU 页画法：

- `MCU_DP/MCU_DN`：端口在 `U1.13/14` 左侧 75 处，**直线短桩**，导线不带可见标签（端口命名）；
- `LED_DIN_3V3`：端口贴 `U1.4` 左侧，直线短桩；
- `SW1/SW2`：1-2 脚用短导线 tie（GND），3-4 脚因直连会穿符号体（lint L004）改为短 stub + 标签；
- 3V3：R1/R2 tie 上放 3V3 电源符号，U1.2 与 C6/C7 tie 用同名标签；
- GND：`U1.40` 放 GND 电源符号，U1.1/U1.41/C8.1/SW1/SW2/C6-C7 用同名标签；
- EN：U1.3 / R1.2 / C8.2 / SW2.3 / SW2.4 短 stub + 标签；BOOT 同理；
- 无长线、无跨页总线、无标签堆叠；`clean` 按真实 symbol/位号/值文字/端口名放位。

## 文件

- `3_MCU.png`：当前成品截图；`before/3_MCU-old.png`：旧画法截图（U 形远路）。
- `design.json` / `design-final.json` / `wiring.json` / `label-anchors.json`。
- `project/`：构建后工程（可打开）。
- `verification.json`：验证记录。

## 复现

```powershell
node scripts\pke.js wire  --design examples\clean-mcu\design.json --spec examples\clean-mcu\wiring.json
node scripts\pke.js build --design examples\clean-mcu\design.json --dir examples\clean-mcu\project --schematic-only --force
node scripts\pke.js clean --project examples\clean-mcu\project --spec examples\clean-mcu\label-anchors.json
node scripts\pke.js audit --project examples\clean-mcu\project
node scripts\pke.js final --design examples\clean-mcu\design.json
```

## 验证结果（本机 4.1.128）

| 检查 | 结果 |
| --- | --- |
| `pke check` | OK（0 error / 0 warning） |
| `pke audit` | OK（17 打印标签、3 端口、2 电源符号、0 堆叠/重叠/压字） |
| lint-layout | 0 error / 13 L010 warning（stub 端点） |
| ERC（design-final） | 0 error / 0 warning |
| 客户端 sch-drc | 0 error / 3 warn（单页 breakout 端口 `SHOWDANDLING $1N*`，非连接错误） |

说明：单页示例的 3 个端口没有配对页，客户端 DRC 会报 3 条 `SHOWDANDLING` warning；
5 页完整板（`examples/esp32s3-led-clean/`）的端口成对出现，DRC 为 0/0/0。

## 更新

- 纯标签防重叠修复：本示例此前 `GND@475,480 / 3V3@475,470 / EN@465,460` 三个纯标签在 10 单位间距上
  重叠；`clean` 改用保守标签框（高 16）与硬性不重叠候选后重新 `clean`，`audit` 0 error
  （17 标签 / 3 端口）；`3_MCU.png` 已用客户端重新截图。
