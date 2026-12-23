# 案例：ESP32-S3 + WS2812B×8 控制板 — 系统框图 + 原理图 + PCB 同一工程

本目录是最终落地案例，演示三件事同时成立：

1. **系统框图、原理图、PCB 在同一个 `.eprj3` 工程**：`../../projects/esp32s3-led/` 第 1 页 `SYSTEM` 框图 → 第 2–6 页新画法干净原理图（`1_USB_IN`、`2_LDO_3V3`、`3_MCU`、`4_LED_SHIFT`、`5_LED_CHAIN`）→ `PCB1` 最终 2 层 PCB；
2. **新画法纯标签不重叠**：`clean`/`audit` 保守标签框（高 16、宽 `6.2×字符数+8`）+ 硬性不重叠选择，55 个打印标签 0 重叠；
3. **框图原生合并 + `pke build --force` 保留页面**：`render-blockdiagram --merge --into` / `pke merge-block` / `pke build --merge-block`；真实 `build --force` 重建后仍为 `SYSTEM@0.5 → 5 页原理图`（见 `verification/build-preserve.txt`）。

> PCB 布线使用 [`skills/jlc-pcb-route/`](../../skills/jlc-pcb-route/README.md)（两点关系 → chamfered / 45° 扇出 / waypoint / via）与 GND 大面积铺铜；PCB 布线的整板过程、脚本与制造文件见
> [`skills/jlc-pcb-route/examples/esp32s3-led-board/`](../../skills/jlc-pcb-route/examples/esp32s3-led-board/README.md)。
> 原理图规则与工具见 [`skills/jlc-product-engineer/`](../../skills/jlc-product-engineer/README.md)。

## 最终工程（`projects/esp32s3-led/`）

- 打开：嘉立创 EDA 专业版 → `../../projects/esp32s3-led/clean-led.eprj3`（folder 格式）。
- 页序：`SYSTEM@0.5 → 1_USB_IN@1 → 2_LDO_3V3@1.2 → 3_MCU@1.4 → 4_LED_SHIFT@1.6 → 5_LED_CHAIN@1.8`；`pcb/PCB1.epcb2` 与整板案例中的最终 PCB 逐字节一致。
- 器件/网络：40 器件、21 网络；新画法原理图与 PCB 网表一致（`netcheck OK — 127 pins ↔ 170 pads`）。
- SYSTEM 框图：5 大模块（USB-C/5V 母线 → LDO → ESP32-S3 主控含按键子框 → 3.3V→5V 电平转换 → WS2812B×8）+ 电源/信号/GND 流向 + 图例；纯图形、无电气网络、无标题栏（`render-blockdiagram` 输出）。
- PCB：95 段 track / 37 via、三块搭接大面积 GND 铺铜、EP 互连、20 缝合过孔；客户端 DRC 余 16 条 Safe Spacing（12＝U1 官方 WROOM 散热 via × EP 互连短线；4＝J1 槽孔区域）；No Connection/Netlist/Via Size/Physical=0。

## 验证（实测）

| 检查 | 结果 | 证据 |
|---|---|---|
| `pke audit`（6 页） | **OK**：55 标签、8 端口、0 堆叠/重叠/压字/朝向/短桩 | `verification/audit.txt` |
| 原理图 ↔ PCB 网表 | **OK — 127 pins ↔ 170 pads** | `verification/netcheck.txt` |
| PCB 未改动 | 与整板 PCB 哈希一致（`../../projects/esp32s3-led/pcb/PCB1.epcb2`） | `verification/checksums.sha256` |
| 客户端 DRC | 16 条封装类 Safe Spacing；其余 0（沿用最终 PCB 结果） | `skills/jlc-pcb-route/examples/esp32s3-led-board/pcb/drc.json` |
| 原生合并/保留端到端 | `pke build --force` → `merge-block` → `pke build --force`：`preserved extra page(s): SYSTEM@0.5`，`clean` 后 audit OK、页序不变 | `verification/build-preserve.txt` |
| 技能测试 | `jlc-product-engineer` **20 passed**；`jlc-pcb-route` **327 passed**；`jlc-schematic` **8 passed** | 各 `test(s)/tests/run.js` |
| 客户端截图 | 6 页原理图（含 SYSTEM）+ 5 张 PCB 2D/3D 实拍 | `screenshots/` |

## 目录内容

| 路径 | 内容 |
|---|---|
| `../../projects/esp32s3-led/` | **最终合并工程**（`clean-led.eprj3`、`sch/Schematic1/` 6 页、`pcb/PCB1.epcb2`） |
| `diagram.json` | 系统框图规格（A3、5 模块 + 按键子框 + 图例，31 KB） |
| `../../projects/esp32s3-led-block/` | 独立框图渲染中间工程（已并入 `projects/esp32s3-led`，非第二交付工程） |
| `design.json` / `design-final.json` | 带 PCB 的最终设计 / 网表契约（95 tracks / 37 vias） |
| `design-schematic.json` + `wiring.json` + `label-anchors.json` | 新画法原理图设计/走线规格 |
| `screenshots/` | `01-SYSTEM.png` … `06-5_LED_CHAIN.png` + `pcb-*.png`（客户端实拍） |
| `verification/` | `audit.txt`、`netcheck.txt`、`build-preserve.txt`、`checksums.sha256` |
| 制造文件（Gerber/BOM/CPL/DRC/报告） | [`skills/jlc-pcb-route/examples/esp32s3-led-board/pcb/`](../../skills/jlc-pcb-route/examples/esp32s3-led-board/pcb/) |

## 复现要点

```powershell
# 在 skills/jlc-product-engineer 下
node scripts\pke.js audit --project ..\..\projects\esp32s3-led
# 框图原生合并（交付工程即用此方式生成）
node scripts\render-blockdiagram.js --spec ..\..\docs\case-esp32s3-led\diagram.json `
  --merge --into ..\..\projects\esp32s3-led --sheet SYSTEM --zindex 0.5
# 或合并已有框图工程（幂等）
node scripts\pke.js merge-block --project ..\..\projects\esp32s3-led `
  --block ..\..\projects\esp32s3-led-block
# 构建保留：改 design 后 --force 重建不会丢 SYSTEM（日志见 verification/build-preserve.txt）
node scripts\pke.js build --design design.json --dir <工程> --schematic-only --force
```

## 已知限制

- SYSTEM 页无标题栏；合并页 `@Project Name` 仍为 `esp32s3-led-block`（当前不显示，不阻塞）。
- 框图是纯图形、不是电气网表；`lint-layout` 可能把框图 RECT 当模块框报 `L005` 类误报（建议 lint 跳过无 COMPONENT/PIN/WIRE 的纯图形页）。
- PCB DRC 16 条封装类 Safe Spacing、天线侧向净空、AMS1117/C4/5V 峰值/470 µF/C9/USB 90 Ω 等工程风险未因合并消失（见整板案例 README）；**未投板/未实测**。
- 合并后若在客户端重大改版/重建，需重跑 `validate / ERC / lint / netlist / audit / sch-drc`；本地通过不等于投产通过。
