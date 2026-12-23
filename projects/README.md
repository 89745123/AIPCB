# projects/ — EDA 工程文件（放在仓库最外层，便于直接打开/验证）

这里集中放置**可打开的 `.eprj3` 工程**（`.eprj3` 索引 + 同目录 `sch/`、`pcb/`，folder 格式）。
对外交付、验收、给其他 AI 验证的工程统一放在这一层，不再埋进 `docs/.../xxx/yyy/` 或 `skills/.../examples/.../project` 的深层目录。

> 说明：**技能包自带的示例工程**仍在各 Skill 的 `examples/.../project/`（随技能测试/复现走，例如
> `skills/jlc-product-engineer/examples/esp32s3-led-clean/project/`）；**对外交付、验收、给其他 AI 验证的工程**在
> `projects/`。

## 工程清单

| 工程 | 打开文件 | 内容 | 状态 / 验证 |
|---|---|---|---|
| **ESP32-S3 + WS2812B×8 最终板** | [`esp32s3-led/clean-led.eprj3`](esp32s3-led/clean-led.eprj3) | **6 页原理图 + PCB 同一工程**：`SYSTEM@0.5` 框图 → `1_USB_IN` / `2_LDO_3V3` / `3_MCU` / `4_LED_SHIFT` / `5_LED_CHAIN`（新画法）；`pcb/PCB1.epcb2` 为最终 PCB（95 tracks / 37 vias、三块搭接 GND 铺铜） | `pke audit` OK（55 标签/8 端口/0 重叠）；`netcheck` OK（127 pins ↔ 170 pads）；`build --force` 保留 `SYSTEM@0.5`；客户端 DRC 16 条封装类 Safe Spacing（No Connection/Netlist/Via Size/Physical=0） |
| ESP32-S3 系统框图（中间产物） | [`esp32s3-led-block/esp32s3-led-block.eprj3`](esp32s3-led-block/esp32s3-led-block.eprj3) | A3 单页 `SYSTEM` 框图工程（`render-blockdiagram` 输出）；已并入 `esp32s3-led` 工程 | 非第二交付工程；逐条记录与 `diagram.json` 一致的审计见 `docs/case-esp32s3-led/` |
| **ESP32-C3 最小系统（旧规则历史案例）** | [`esp32c3-min/esp32c3-min.eprj3`](esp32c3-min/esp32c3-min.eprj3) | **2 页同一工程**：`SYSTEM` 框图 → `1_ESP32C3_MIN` 详细原理图；16 器件 / 10 网络 / 48 标签 / 3 电源符号；不含 PCB | **旧规则历史案例，不作为当前验证通过案例**：当前规则复核有 **10 条 `L-OVERLAP`**（纯标签重叠）；工程文件原样保留、未重跑 clean。详见 [`esp32c3-min/README.md`](esp32c3-min/README.md) |
| ESP32-C3 系统框图（中间产物） | [`esp32c3-min-block/esp32c3-min-block.eprj3`](esp32c3-min-block/esp32c3-min-block.eprj3) | A3 单页 `SYSTEM` 框图工程（5 模块：USB-C 5V / 3.3V LDO / ESP32-C3 主控 / 按键与指示 / 排针扩展）；已并入 `esp32c3-min` 工程 | 非第二交付工程；供验证 `render-blockdiagram` 输出 |

## 打开方式

- **嘉立创 EDA 专业版**：`文件 → 打开` → 选择上表对应 `.eprj3` 文件（folder 格式，必须连同同目录 `sch/`、`pcb/` 一起保留）。
- **命令行只读检查**（`easyeda-eprj3` 已安装；`<home>` 指本机用户目录）：
  ```powershell
  cd skills/jlc-product-engineer
  node scripts\pke.js audit --project ..\..\projects\esp32s3-led
  node "<home>/.dsh/skills/easyeda-eprj3/scripts/netcheck.js" --dir ..\..\projects\esp32s3-led --design ..\..\projects\esp32s3-led\design-final.json --quiet
  ```

## 与案例文档的关系

- `esp32s3-led` 的框图规格、客户端实拍、audit/netcheck/build-preserve 记录：`docs/case-esp32s3-led/`；PCB 布线过程与 Gerber/BOM/CPL：`skills/jlc-pcb-route/examples/esp32s3-led-board/`。
- `esp32c3-min` 是旧规则历史案例：`verification.json`、`netlist-crosscheck.json`、`screenshots/`、`logs/`、`tools/` 随工程保留，仅作历史追溯；当前规则复核为 10 条 `L-OVERLAP`（详见其 README）。
- 工程文件已从 `docs/case-esp32s3-led/` 移到 `projects/`；案例目录的 `verification/checksums.sha256` 已按新相对路径更新并复核。
