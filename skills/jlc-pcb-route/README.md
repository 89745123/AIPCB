# jlc-pcb-route — 两点关系驱动的 PCB 布线 skill

把用户的想法做成一套**可复核的两点 PCB 布线方法 + 工具**：

> “把两点的位置关系提出来，然后拉出来一点打过孔，90度尽量少走，可以先竖下来再使用一个45度过渡，高速信号线电源线这种就放在顶层或者底层。”

用户后续两张示范图已作为**默认风格的设计依据**：

- **图1**：长竖线 → 短 45° 倒角 → 长横线（不是大斜线）→ 对应 `C-VH`。
- **图2**：密集板里成排走线用 45° 倒角/45° 扇出、顶层/底层分层 → 对应 `C-*` 模板、`NE/NW/SE/SW` 45° 扇出、top/bottom 分工。

默认 `style: "chamfered"`；旧的大对角线族（V45/45H/…）保留，但只在 `--style diagonal` 或旧风格下生成。它不是全自动布线器：**plan 的拓扑/waypoints/分支由工程师/agent 编写，router 负责逐对 relation → escape/扇出 → chamfer 模板/通道回退 → via → 本地校验，并给出可解释的 `routed.json` / `report.json`**。GND 铺铜与最终 DRC 仍在 EasyEDA 客户端完成。

### 像示范图那样的 EDA 风格预览（红=顶层、蓝=底层、金=焊盘、灰=过孔）

![ESP32-S3 示例 EDA 风格预览：顶层红/底层蓝、45° 倒角/扇出、29 routes](examples/esp32s3-led/board-eda.png)

### 审核用类别配色图（红=high_speed、蓝=power、绿=signal；底层虚线）

![ESP32-S3 示例审核图：类别配色、真实焊盘与禁铜区](examples/esp32s3-led/board.png)

> 两张图都来自 `examples/esp32s3-led/`（同一份 routed/report）；`board-eda.png` 用于对照示范图，`board.png/svg` 保留为审核图（类别配色、底层虚线）。**实际完成范围、验证状态与数字以 report/routed 为准**；示例覆盖全部信号网络，5V/3V3 未布、GND 未铺铜（见 `incompleteNets`）。

## 快速开始

前置：Node.js ≥ 18（无 npm 依赖）；可选 Python + Pillow 用于 PNG/SVG/EDA 渲染。以下命令在**技能根目录**执行；在本仓库中技能目录是 `skills/jlc-pcb-route/`。

```powershell
# 1) 看命令/字段
node scripts/route.js help

# 2) 两点关系（用真实焊盘）
node scripts/route.js relation --input examples/esp32s3-led/input.json --from U1.14 --to R3.2

# 3) 跑示例 plan（默认 style=chamfered；写入 routed/report + 审核图）
node scripts/route.js run --input examples/esp32s3-led/input.json `
  --plan examples/esp32s3-led/plan.json `
  --out examples/esp32s3-led/routed.json --report examples/esp32s3-led/report.json `
  --svg examples/esp32s3-led/board.svg --png examples/esp32s3-led/board.png

# 4) EDA 风格预览（对照示范图：红顶层/蓝底层/45°倒角/扇出）
python scripts/render_eda.py --input examples/esp32s3-led/input.json `
  --routed examples/esp32s3-led/routed.json --out examples/esp32s3-led/board-eda.png

# 5) 独立复核（run/pair 产物内嵌 plan，默认沿用；也可加 --plan）
node scripts/route.js verify --input examples/esp32s3-led/input.json `
  --routed examples/esp32s3-led/routed.json --report verify-report.json --json

# 6) 单对试布（不写 --out-dir 时只打印 JSON；可强制 C-* / 旧 V45* 模板、45° 扇出、chamfer）
node scripts/route.js pair --input examples/esp32s3-led/input.json `
  --net MCU_DP --from R3.2 --to U1.14 --out-dir _pair_out --png --svg

# 7) 合成两点用例 / 渲染 / 测试
node scripts/demo.js --out examples/pair-cases
node tests/run.js

# 可选：package.json 里的便捷脚本（等价入口）
npm test
npm run board          # run --png --svg 生成示例 routed/report/审核图
npm run render:board   # 仅重渲染审核图 board.png/svg
npm run render:eda     # 仅重渲染 EDA 风格图 board-eda.png
npm run demo           # 生成 pair-cases（含 contact sheet）
```

> 渲染需要本机 Python + Pillow（`DSH_PYTHON` 可指定解释器）；没有 Pillow 时 `run` 只跳过图，不影响 `report.ok`。`run/pair/verify` 在本地校验失败或存在 `failures` 时退出码为 1。`--style chamfered|diagonal|vertical-first|shortest|strict-vertical-first`；`--chamfer 25` 可调倒角。

## 示例输出

| 证据 | 看什么 |
|---|---|
| [`examples/esp32s3-led/board-eda.png`](examples/esp32s3-led/board-eda.png) | EasyEDA 风格对照图（1600×927；暗底、顶层红/底层蓝、焊盘金、过孔灰、禁布区斜线）；像用户示范图2 |
| [`examples/esp32s3-led/board.png`](examples/esp32s3-led/board.png) / [`board.svg`](examples/esp32s3-led/board.svg) | 审核用类别配色图（1700×958；红=high_speed、蓝=power、绿=signal、底层虚线）+ 真实焊盘/禁铜区 |
| [`examples/esp32s3-led/report.json`](examples/esp32s3-led/report.json) | **验证数字的唯一出处**：`ok`、`summary`（routes/tracks/vias/length/bends/byClass/byPattern/byRelation/byLayer）、`verification`、`failures` |
| [`examples/esp32s3-led/routed.json`](examples/esp32s3-led/routed.json) | 每条 route 的 `relation`、`pattern`、`layer`、`layerPaths`、`bends`、`escape`、`viaCount`；`tracks/vias` 可直接映射到 design.json；内嵌 `plan` |
| [`examples/esp32s3-led/plan.json`](examples/esp32s3-led/plan.json) | 示例计划：全部信号网络；`incompleteNets: ["5V","3V3","GND"]`；DP/DN 主干 waypoints（`dp_ser`/`dn_ser`）与 45° 扇出 ties；USB-C D− 底层合并例外 |
| [`examples/pair-cases/`](examples/pair-cases/) | 10 个合成两点用例（`cases/<case>/`）+ `summary.json` + `contact-sheet.png`（1600×1687）；**10/10 ok** |
| [`tests/run.js`](tests/run.js) | 回归测试：几何/relation/chamfer 模板/倒角/waypoint/45° 扇出/旧 diagonal/via/HS detour/escape/校验反例/真实板 29 路/pair-cases/CLI。**已运行：`327 passed, 0 failed`（`node tests/run.js`）** |

**重要口径**：

- **验证数字以 `examples/esp32s3-led/report.json` 为准**；下面引用当前落盘快照（`generatedAt` 以文件为准）。重跑/修改后请直接看文件；若 `ok=false`，先按 `verification.errors` / `failures` 修复。
- **当前快照**：`ok=true`、`failures=0`、`errors=0`；**29 routes / 37 tracks / 7 vias**；长度 **8586.80 mil ≈ 218.10 mm**；折角 **90°×2、45°×75、135°×1**；仅 2 条 `POLICY_EXCEPTION`（`dn_merge`/`dn_esd`，USB-C D− 合并/延伸走底层）。全部信号网络（含 EN/BOOT）`connected`；`5V/3V3` 为 `incomplete`，GND 为 `external-pour`。
- **90°/135° 解释**：90° 仅 `dp_merge`（USB-C D+ 同侧合并不便斜出，C-VH 1×90+2×45）与 `led_sig0`（R7.2 出线，C-VV 1×90+2×45）；135° 仅 `en_c8`（C-VH，出口转折 1×135）；其余全部 45°/直线。EN/BOOT 7 条全部 0 via、0×90°（`en_c8` 有 135°×1）。`bends` 是对整条 track（含 stub）的实测。
- 示例**不是整板全布**：全部信号网络已布（含 EN/BOOT），5V/3V3 留待干线/分支扩展；GND 由客户端铺铜，router 不布 GND。实际范围以 `plan.json` 的 `incompleteNets` 与 `report.json` 的 `connectivity` 为准。
- 示例是“真实板数据 + 本地校验 + 渲染”；**客户端 DRC/Gerber/BOM/CPL/铺铜连通没有在打包流程里执行**，不能据本地 `ok` 宣称生产签核。

### pair-cases 最终 10 例（`summary.json` 10/10 ok）

| case | pattern | layer | vias | bends | length (mil) |
|---|---|---|---|---|---|
| 01 straight-same-row | straight-H | L1 | 0 | 0 | 800 |
| 02 straight-same-column | straight-V | L1 | 0 | 0 | 500 |
| 03 vertical-then-45（示范图1） | **C-VH** | L1 | 0 | 2×45 | 735.36 |
| 04 horizontal-then-45 | **C-HV** | L1 | 0 | 2×45 | 735.36 |
| 05 via-jump-signal | straight-H | L2 | 2 | 0 | 800 |
| 06 highspeed-detour | detour-H | L1 | 0 | 4×45 | 986.4 |
| 07 escape-blocked | straight-H | L2 | 2 | 0 | 786.57 |
| 08 power-wide（40 mil） | **C-VV** | L1 | 0 | 4×45 | 943.14 |
| 09 highspeed-top | **C-VV** | L1 | 0 | 4×45 | 930.71 |
| 10 bottom-layer-hs | **C-VV** | L2 | 0 | 4×45 | 880.71 |

## 文件地图

```text
jlc-pcb-route/
  SKILL.md                     技能入口：7 步工作流、chamfer/legacy 模板、层策略、CLI、plan/waypoints 写法、护栏、限制
  README.md                    本文件
  package.json                 包元数据（name/version/bin；scripts: test/demo/board/render:board/render:eda/render:cases）
  references/
    routing-method.md          形式化方法：relation/escape/45°扇出、C-*/diagonal 模板公式、waypoints、代价、层策略、DRC/回退、多焊盘、校验、限制
    integration.md             回写 design.json / EasyEDA：映射、构建、U1 过孔、GND 铺铜、DRC/导出流程与坑、整板计划
  scripts/
    route.js                   CLI：relation | run | pair | verify | help
    demo.js                    合成两点用例生成（cases + contact sheet）
    lib/
      model.js                 输入模型/网络策略/端点/45° exit
      geom.js                  2D 几何/折角/间距基础
      templates.js             relation、C-* 倒角模板、旧 diagonal 模板、waypoints/倒角、detour
      router.js                默认 chamfered、pass 1/1b/2/3、waypoints、层/via/代价、提交
      clearance.js             间距/板边/禁铜/过孔 DRC（router 与 verify 共用）
      verify.js                独立校验、连通/策略/完整性、report 汇总
    render_board.py            审核用 PNG/SVG（类别配色、底层虚线）
    render_eda.py              EDA 风格预览（暗底、顶层红/底层蓝；board-eda.png）
    render_cases.py            pair-cases contact sheet
    render_lib.py              渲染公共库
  examples/
    esp32s3-led/               真实板示例：build-example.js、input.json、plan.json、routed.json、report.json、board.png/svg、board-eda.png
    pair-cases/                合成用例：cases/<case>/（input/plan/routed/report）+ summary.json + contact-sheet.png
  tests/run.js                 规则/几何/回归测试
  templates/
    input.schema.json         input.json 的 JSON Schema（rules.chamfer、pad exit NE/NW/SE/SW 等）
    plan.schema.json          plan.json 的 JSON Schema（style 枚举、chamfer、waypoints、escape 45° 等）
```

> 以上文件均已落盘；`board*.png/svg`、`pair-cases/`、`tests` 输出属于**生成物/证据**，重跑会更新；`__pycache__` 等临时文件不属于交付内容。

## 仓库位置与使用

本包位于仓库 `skills/jlc-pcb-route/`。仓库内另附两个整板案例：

- `examples/esp32s3-led-board/`：本 skill 的**整板布线案例**（95 tracks / 37 vias、29 路信号、GND 铺铜规则、Gerber/BOM/CPL 与 DRC 记录）。
- [`docs/case-esp32s3-led/`](../../docs/case-esp32s3-led/README.md)：最终**同一工程**（SYSTEM 框图 + 5 页新画法原理图 + PCB）与客户端实拍/验证。
- [`docs/official/easyeda-cli/`](../../docs/official/easyeda-cli/README.md)：官方 EasyEDA Pro CLI 教程与坐标/Source API 参考（引脚/焊盘几何、PCB 单位与层号约定）。

在本目录验证：

```powershell
node tests/run.js
node scripts/route.js relation --input examples/esp32s3-led/input.json --from U1.14 --to R3.2
```

- 若要作为 DSH 技能加载，按现有 DSH skill 安装方式复制或链接到用户 skills 目录；本包不自动安装，也不修改已安装 skill。
- 仓库根 `README.md` 列出本技能、327 项离线测试与整板案例。

## 状态与限制（诚实版）

**已实现**

- **默认 chamfered 风格**：长竖/长横 + 短 45° 倒角（`C-VH` 竖→短45→横、`C-HV`、`C-VV`、`C-HH`）；`chamfer` 默认 25 mil（rules/plan/route 可覆盖）；`L_*` 仅回退；旧 diagonal 族仅在 `--style diagonal`/旧风格下生成。
- **45° 焊盘扇出**：`exit`/`escape.dir` 支持 `NE/NW/SE/SW`；自动 pass 1b 尝试指向目标的短/45° 拉出并按总代价择优；显式 `escape.dir` 锁定方向/extra。DP/DN tie 为 2×45°、0×90°、99.16 mil。
- **waypoints 干线**：H/V 骨架的每个 90° 拐角自动切 45° 倒角（`chamferPolyline`）；`dp_ser` 4×45°、0×90°、620.38 mil；`dn_ser` 3 个 waypoints、6×45°、0×90°、742.84 mil。
- 两点关系（`relation`）、escape/扇出、通道 detour 回退、焊盘出口 via（同网同位置复用、每网络/每 route 预算与例外）、层/线宽策略、独立 `verify`、`report`/`routed`、PNG/SVG/EDA 渲染、pair-cases、测试。
- 示例覆盖全部信号网络：USB/MCU、8 级 LED 链、CC1/CC2、LED_DIN_3V3、LED_D5V、EN、BOOT；`5V/3V3` 与 GND 铺铜留给下一步；EN/BOOT 7 条全部 0 via、0×90°。

**未做 / 限制**

- **不是全自动布线器**：拓扑、waypoints、干线/分支、顺序、例外由工程师/agent 编写；没有通用 A* 网格绕障（只有平行通道 detour）、没有自动推挤/拆线重布、没有自动布局。
- **waypoints 是固定骨架**：不走 C-*/L 自动替换；被挡时调整 waypoints/escape/层或拆 route；非 90° 拐角不自动倒角，由 DRC 判。
- **无路径中段 via**：只在焊盘 escape 端点打孔；坐标节点不自动打孔；高密度/需要中段换层的板可能 `ROUTE_FAIL`。
- **不接收既有铜障碍 / 不建模铺铜**：`input.json` 只有 pads/board/keepout/rules/nets；router 不会避让旧线；GND 连通/孤岛/铺铜间距/回流不在本地校验内；已有铜的板需从干净基线重布或按网络替换旧线（见 `references/integration.md` §1.1）。
- **不把器件 body/庭院当障碍**：只避开 pads、已布铜、keepout；走线可能从模块/连接器本体下方穿过；需要时用 keepout 挖空或人工约束。
- **“少 90°”不等于“绝对 0 个 90°”**：默认模板拐角是 45° 倒角，但同侧合并/出口转折仍可能产生 90°/135°（当前示例 90°×2、135°×1）；`report.json` 的 `bends{90,45,135}` 对整条折线如实统计。
- **差分/阻抗/等长**：不自动耦合布线、不等长、不做阻抗计算；2 层 1.6 mm 在 JLC 不做受控阻抗；USB 2.0 FS 只是工程近似（名义 CPWG 约 90 Ω）；平行靠 waypoints，扇出靠 escape，不是差分引擎。
- **无完整 DRC**：异网 pad–pad、pad 到板边/禁铜、body、丝印、槽孔、钻孔间距、铺铜/孤岛等由 easyeda-eprj3/客户端 DRC/人工负责；本板有已知 D010 槽孔假阳性、U1 12 个散热 via 伪 pad、铺铜 y-inset <150 mil 不填充等坑，见 `references/integration.md`。
- **示例不是整板**：全部信号网络已布，5V/3V3 尚未全布；GND 外部铺铜；实际以 `report.json` / `incompleteNets` 为准。**客户端 DRC/Gerber/BOM/CPL 未在文档流程中执行**。
- 输入工艺值（6/6/12/12/6/45、chamfer 25、24/12 via、线宽）来自本板 `research/rules.md`；换板需按 JLC 工艺/电流/叠层重新确认。

更完整的字段、公式、代价与边界见 [`references/routing-method.md`](references/routing-method.md)；回写与已知坑见 [`references/integration.md`](references/integration.md)。
