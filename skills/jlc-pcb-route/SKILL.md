---
name: jlc-pcb-route
description: >-
  规则驱动的两点 PCB 布线技能（EasyEDA Pro / 嘉立创EDA 专业版）：提取两焊盘的相对位置关系（dx/dy、象限、出线方向、facing），先拉出短 escape stub，默认按用户示范的 chamfered 风格——长竖/长横走线 + 短 45° 倒角（C-VH/C-HV/C-VV/C-HH）、45° 焊盘扇出、waypoints 干线自动倒角——少走 90°；必要时在焊盘出口打过孔；高速信号线与电源线优先放顶层/底层（外层、顶层优先、少过孔/零过孔），支持把多焊盘网络拆成两点连接 + 干线/分支，并输出可复核的 routed/report。触发词：布线、走线、PCB routing、two-point route、拉出、打过孔、45度、90度、高速信号线、电源线、顶层底层、少走线、减少过孔、差分布线、主板走线、倒角、45度扇出、waypoint、长竖长横、两点位置关系、45° chamfer、45° fan-out、via minimization、outer layer、escape stub。当用户要求“把两点的位置关系提出来、拉出来一点打过孔、90度尽量少走、先竖下来再用一个45度过渡、像示范图那样长竖→短45°→长横、密集成排走线用45°倒角/扇出、高速/电源放顶层或底层”或要把两点布线方案落到 design.json / EasyEDA Pro 时使用。Rule-based two-point PCB routing for EasyEDA Pro / JLCEDA: relation extraction, escape/fan-out, chamfered orthogonal and legacy diagonal templates, vias, layer/via policy, waypoint trunks, verification and plan-to-routed. Not a full auto-router; GND pour and client DRC remain external.
---

# jlc-pcb-route — 两点关系驱动的 PCB 布线

> “布线的话我有一个想法……把两点的位置关系提出来，然后拉出来一点打过孔，90度尽量少走，可以先竖下来再使用一个45度过渡，高速信号线电源线这种就放在顶层或者底层。”
>
> 用户后续补充的两张示范图（**默认风格的设计依据**）：
> - **图1**：长竖线 → **短 45° 倒角** → 长横线（不是大斜线）——对应 `C-VH`。
> - **图2**：密集板里成排走线用 **45° 倒角 / 45° 扇出**、**顶层/底层分层**——对应 `C-VH/C-HV/C-VV/C-HH`、`exit/escape` 的 `NE/NW/SE/SW` 扇出、以及 top/bottom 分工。
>
> 本 skill 是这套想法的可执行版本：**先算两点关系，再从焊盘拉出 escape/45° 扇出，默认按 chamfered（长竖/长横 + 短 45° 倒角）选模板，必要时在焊盘出口打 via，最后用校验和报告说话。** 它是“可复核的两点布线器 + 计划方法”，不是全自动布线器。

## 何时使用

- 用户提出“布线/走线”、把两点位置关系提出来、拉出来一点打过孔、90° 尽量少走、先竖下来再一个 45° 过渡、像示范图那样“长竖→短 45°→长横”、密集成排走线/45° 扇出、高速/电源放顶层或底层、少走线/减少过孔、差分布线/主板走线等需求。
- 已有真实焊盘/板框/规则/网络分类（`design.json`、`plan/pads.json` 或 EasyEDA 数据），要把选定网络做成两点走线方案、生成 plan/routed/report、做本地校验或回写 `design.json`。
- 需要把多焊盘网络按“干线（可带 waypoints）+ 分支/坐标节点”拆开，或检查 45° 倒角/90°/via/层策略/keepout/连通是否满足约束。
- **不适用**：让工具自动完成整板布局 + 全自动多端布线；替代 GND 铺铜/回流/热/EMC/RF 设计；替代客户端 DRC/制造签核；需要自动差分对耦合/等长/阻抗签核的任务。

## 先看边界

| 做 | 不做 / 交给外部 |
|---|---|
| 两焊盘/两点关系分析（`relation`） | 器件摆放、封装选择、板框设计（由布局阶段决定） |
| 拉出 escape / 45° 扇出、默认 chamfered（C-*）与旧 diagonal 模板、waypoints 自动倒角、焊盘出口 via | 全自动多端布线、通用 A* 网格绕障（当前没有；有平行通道 detour 回退） |
| 高速/电源/信号的分层、线宽、过孔预算与例外 | GND 铺铜与连通性（EasyEDA 客户端铺铜；本地不建模铺铜） |
| 把多焊盘网络拆成两点连接 + 干线/分支 + waypoints（由工程师写 plan） | 差分对耦合布线、自动等长、阻抗计算/受控阻抗（2 层 1.6 mm 在 JLC 不做受控阻抗） |
| 本地校验：间距/板边/禁铜/线宽/折角/过孔环/连通/策略 | EasyEDA 客户端 DRC、Gerber/BOM/CPL、SMT/DFM、热/EMC/RF 签核 |
| 输出 `routed.json`、`report.json`、可选 PNG/SVG、pair-cases | 自动改 `design.json` 或自动构建工程（由工程师按 `references/integration.md` 合并） |

**一句话原则：本地 `report.json` 只是预检；最终以 EasyEDA 客户端 DRC + 真实铺铜/连通性为准。** 不要声称未实际跑过的客户端验证。

## 输入与输出

| 文件 | 作用 |
|---|---|
| `input.json` | 板框/层数/禁铜区、规则（含 `chamfer` 默认 25）、网络类别、网络策略、真实焊盘（`x,y,w,h,layer,net,exit`） |
| `plan.json` | 由工程师/agent 编写的**两点连接计划**：`routes[]`（可含 `chamfer`、`waypoints`、`escape`、`exception`）+ `incompleteNets[]`、`style`（默认 `chamfered`） |
| `routed.json` | 路由器产物：`tracks[]`、`vias[]`、`routes[]`（relation/pattern/layer/layerPaths/bends/escape/viaCount）、`plan`（内嵌）、`failures[]` |
| `report.json` | 汇总 + 独立校验：`ok`、`summary`、`verification`、`routes`、`failures`；**验证数字以此为准** |
| `board.png` / `board.svg` | 可选可视化；不参与判定 |
| `examples/pair-cases/` | 合成两点用例与 contact sheet；实际结果以生成文件为准 |

单位：**mil**（EasyEDA Pro PCB 数据），坐标 **x 向右、y 向上**；`layer: 1` = 顶层，`layer: 2` = 底层（2 层板）。mm 转 mil 用 ×39.3701。字段、公式、代价与边界见 [`references/routing-method.md`](references/routing-method.md)。

> 官方 CLI 的坐标/单位、Source API 与设计格式参考见仓库 [`docs/official/easyeda-cli/README.md`](../../docs/official/easyeda-cli/README.md)，也可参考环境中已安装的官方 `easyeda-cli` 技能；实际 CLI/API 行为以本机客户端 `--help` / `doc` 输出为准。

## 强制工作流

### 1. 收集输入：真实焊盘、规则、网络分类

- **焊盘必须来自真实几何**：成品 `design.json` / `plan/pads.json` / EasyEDA 的 `pcb_PrimitivePad`，不要凭封装名手写坐标。
- 从板级规则抄入 `rules`：`clearance`、`trackWidth`、`edgeClearance`、`minDrill`、`minRing`、`minAngle`、`viaDiameter`、`viaDrill`、`escapeExtra`（默认 20）、**`chamfer`（默认 25）**。
- 板级 `board.keepouts[]` 用矩形 `{name,x1,y1,x2,y2,layers}` 表示，至少覆盖天线禁铜区等“绝对不能有铜”的区域。
- 给每个要布的网络声明 `nets.<NET>`：`class`（`high_speed` / `power` / `signal`）、`width`、`minWidth`、`layerPolicy`、`preferLayer`、`maxVias`；必要时 `escapeExtra`、`chamfer`。
- 焊盘 `exit` 可写 `E/W/N/S` 或 **`NE/NW/SE/SW`**（45° 扇出）；不写时从“器件 bbox 中心向外”推导（仅基本方向）。示范图2 的 QFP 成排扇出用 45° exit/escape。
- 本仓库示例板（ESP32-S3 + 8×WS2812B，100×55 mm，2 层，3937×2165 mil）的采用值：规则 6/6/12/12/6/45，chamfer 25；过孔 24/12；5V 40/32/22 mil、3V3 24 mil、USB 12 mil、普通信号 10 mil；天线禁铜 x 8.25..27.75 mm、y ≥ 47.1 mm（315..1102 / 1831..2165 mil）。**具体以 `examples/esp32s3-led/input.json` 与 `research/rules.md` 为准。**

```powershell
# 在技能根目录；从仓库根目录运行时使用 skills/jlc-pcb-route/ 前缀
node scripts/route.js relation --input examples/esp32s3-led/input.json --from U1.14 --to R3.2
node scripts/route.js help
```

### 2. 两点关系分析（先关系，后走线）

`relation` 输出两点的 `dx/dy/dist/axis/relation/quadrant/delta/exits/facing/recommended/is45/direction`（字段见 `routing-method.md`）。判断要点：

- **主方向**：`vertical` / `horizontal` / `diagonal`；`delta` 的 `ax/ay` 决定 chamfered 下优先 `C-VH`（竖向为主）还是 `C-HV`（横向为主），以及 C-VV/C-HH 的形态。
- **出线方向与朝向**：`exits` 可能是 `E/W/N/S` 或 **`NE/NW/SE/SW`**；`facing.from/to` 为 +1 表示出口正对目标，0 为垂直，−1 为背向。背向/侧向时优先考虑改出口、45° 扇出或分段，不要硬套模板。
- **`recommended` 是旧 diagonal 族的指导序列**（V45/45H/…），由 `analyzeRelation` 给出，供 `relation`/人参考；**默认 chamfered 会按 C-VH/C-HV/C-VV/C-HH 重新按代价选**，不要拿 `recommended` 当默认模板清单。
- 象限只影响镜像；公式用 `ax=|dx|, ay=|dy|` 与 `sx/sy` 统一处理。

### 3. 选层、线宽、过孔策略

- **high_speed**：外层（2 层即 top/bottom，顶层优先），**默认 `maxVias: 0`**；除非连接器合并等明确例外，否则不得打孔。USB-C 的 D− 底层短接就是显式例外，必须写 `exception` 并在报告中记录。
- **power**：外层、顶层优先，默认 `maxVias: 4`（按网络计）；5V/3V3 主干先布、分支后布；线宽按板级规则/网络声明（示例板 5V 40/32/22、3V3 24）。
- **signal**：默认 `layerPolicy: any`、顶层优先、`maxVias: 4`；2 层板 `any` 即 top/bottom，4 层板可走内层；需要更严时设为 `top`/`outer`。
- **2 层板**：顶层和底层都是外层；顶层优先是为了少过孔、短路径和保持底层地/参考完整，**不是“底层不能走”**。示范图2 的“顶层/底层分层”在本板落地为：高速主段/扇出在顶层；DN 合并、CC1、LED_DIN 等按代价/连通放下层并带 via；GND 铺铜在底层。
- **过孔**：默认 24/12 mil；校验 `minDrill`、`minRing`、间距、板边、禁铜。**当前实现只支持在焊盘出口（escape 端点）打 via，不支持路径中段任意打孔**；需要中间换层时，用焊盘/THT 端点或拆成多段由工程师规划。
- **例外**：只给确实需要的单条 route 写 `exception` + 必要时 `maxVias`；校验器会记入 `policy.exceptions` 并给 `POLICY_EXCEPTION` warning，不能拿它掩盖普通违规。

### 4. 逐对布线：先拉出/扇出，再选模板/过孔

1. 写 `plan.json`（或先用 `pair` 试布）。每条 route 明确 `net/from/to`，需要时写 `width/layer/maxVias/pattern/escape/chamfer/waypoints/exception`。
2. **escape / 45° 扇出**：沿出口方向从焊盘中心到“焊盘边缘（沿该方向的边界）+ `escapeExtra`”处；支持 45° 方向。**pass 1b** 在默认出口之外，还会尝试指向目标的短 pull-out（`extra=base/2` 或 `0`）和 45° pull-out，按总代价择优；`plan.escape.dir` 显式指定时**锁定该方向/extra**，不自动改斜出。这就是图2 的 QFP 成排 45° 扇出。
3. **模板**：默认 `style: "chamfered"`，生成 `C-VH/C-HV/C-VV/C-HH`（长竖/长横 + 短 45° 倒角；`L_*` 仅回退）；`chamfer` 默认 25 mil（rules/plan/route 可覆盖）。旧的大对角线族（V45/45H/H45/45V/V45H45V/H45V45H）**只在 `--style diagonal` 或旧风格（vertical-first/shortest/strict-vertical-first）下生成**，默认不再生成。
4. **waypoints 干線**：route 可写 `waypoints: [[x,y],...]`（H/V 干线骨架）；router 在每个 90° 拐角自动切 45° 倒角（`chamferPolyline`，切角 ≤ 相邻边 45%），非 90° 角保留由 DRC 判；`pattern` 名为 `waypoint`。用于 DP/DN 等需要保持平行、又不想出现尖 90° 的主干（示例 `dp_ser`/`dn_ser`）。
5. 需要换层时，在焊盘出口端点放 via：焊盘层 → stub → via → 连接层 → … → via → stub → 焊盘层。两条 SMD 顶层焊盘走底层 = 2 个 via；`maxVias: 0` 会直接禁止。
6. 选模板后检查 `routed.json` 的 `pattern/bends/viaCount/length/cost/escape/layerPaths`；通道不够时先调 escape/扇出/模板/waypoints/分段/层，**不要手工放宽 `clearance`**。
7. 多焊盘网络拆成干线 + 分支，见下文“如何写 plan”。

### 5. 校验：DRC、连通、策略、完整性

```powershell
# run 自动校验并写 report；也可独立复核（routed.json 内嵌 plan，默认沿用）：
node scripts/route.js verify --input examples/esp32s3-led/input.json ^
  --routed examples/esp32s3-led/routed.json --report verify-report.json --json
```

必须逐项看：

- **连通**：被布网络焊盘是否同一连通组；GND 标 `external-pour`；部分网络在 `plan.incompleteNets` 中声明后只记 warning。
- **间距/板边/禁铜**：不同网络 pad–track、track–track、via–pad/track/via，同层/全层（via 通孔全层）和板边 `edgeClearance`、矩形 keepout。
- **线宽**：`rules.trackWidth` 与网络 `minWidth` 为下限；功率网络在 plan 中显式写足线宽（`nets.width` 是默认值，不自动等于硬下限）。
- **折角**：只允许 45°/90°/135° 等合法折角；`minAngle` 以下报 `D012`；90° 按 class 计罚（`bend90`），45° 优先；`b135` 单独统计但按 `bend90` 计罚。
- **过孔**：钻孔 ≥ `minDrill`、环宽 ≥ `minRing`、位置不越界/不进 keepout/不压异网铜。
- **策略**：高速/电源外层、高速零 via（例外除外）、每网络/每 route via 预算；`report.verification.policy.exceptions` 逐条交代。
- **完整性**：`--strict` 时要求声明的未豁免网络全部有布线；完全未布的已声明网络记 `UNROUTED` warning，`incompleteNets` 仅供“故意只布一部分”的计划。
- **`report.json` 的 `ok` 才是本地通过条件**；`run`/`pair` 生成的 `routed.json` 内嵌 `plan`，独立 `verify` 默认沿用；复核旧版/外部 `routed.json` 才需要显式 `--plan`。

**重要**：本地校验是几何近似预检，不建模铺铜、不代替客户端 DRC；`D010` 槽孔等封装假阳性、铺铜间距/孤岛、真实参考地连续性都要以 EasyEDA 客户端为准。**90° “尽量少”不等于 0**：整条 track 含 pad 出口 stub，模板 45° 倒角之外仍可能因同侧合并/出口转折出现 90°/135°，一律以 `bends` 实测为准。

### 6. 导出到 `design.json` / EasyEDA

- 路由器**不会自动改** `design.json`。按 `references/integration.md` 把 `routed.tracks/vias` 合并进 `design.pcb.tracks/vias`：
  - track：`{net, layer, width, points:[[x,y],...]}`（去掉 `route` 字段）
  - via：`{net, at:[x,y], diameter, drill}`（去掉 `route` 字段）
  - 保留原有 `pcb.place`、`pcb.rules`、`pcb.mode: "routed"` 与已有走线；先备份。
- 用 `easyeda-eprj3` 的 `build.js --design ... --dir project --force --report ...` 构建；构建后按该板已知坑处理：删除 U1 封装自带的 12 个散热过孔 PAD_NET（整板案例脚本 `examples/esp32s3-led-board/plan/strip-u1-padnets.js`）、清空旧铺铜、铺 GND 矩形、netcheck、本地 DRC。
- 需要客户端 DRC/Gerber/BOM/CPL 时，使用可用的 `easyeda-eprj3` / 客户端导出工具或整板案例的导出说明；只使用自己的 headless 会话，**不要关闭/重启用户的 EDA**。
- 任何 `build --force` 都会清掉客户端铺铜；`GND` 是客户端铜皮，不在本 router 里。

### 7. 记录与交付

- 保存 `input.json`、`plan.json`、`routed.json`、`report.json`、渲染图；记录：布了哪些网络、哪些 `incompleteNets`、所有 `exception`、失败/回退、未做的验证（客户端 DRC、铺铜、RF/USB 实测）。
- README 引用 `report.json` 的真实数字并注明“以 report 为准”；测试结果以 `node tests/run.js` 实际输出为准（当前 327 passed / 0 failed）。
- 本技能配套的整板案例在 `examples/esp32s3-led-board/`（含 `pcb/` 制造文件），完整同工程交付（SYSTEM 框图 + 新画法原理图 + PCB）见仓库 `docs/case-esp32s3-led/`。

## 模板表：默认 chamfered（长竖/长横 + 短 45° 倒角）

**约定**：`Ea → Eb` 是两条 escape 端点之间的连接段（stub/扇出由 router 另加）；`dx=Eb.x−Ea.x`、`dy=Eb.y−Ea.y`，`ax=|dx|`、`ay=|dy|`，`sx=sign(dx)`、`sy=sign(dy)`；图以目标在右上为例，其它象限镜像。`c = chamfer`（默认 25 mil，可 plan/route 覆盖）；`TOL=0.75 mil`。

| 模板 | 几何（Ea→Eb） | 示意（非等比） | 折角 | 何时选 |
|---|---|---|---|---|
| `straight-V` / `straight-H` | 同列/同行直接连 | `S ───── T` | 0 | 已对齐；最优先 |
| **`C-VH`**（图1 形状） | 竖导引 `ay−c` → 短 45°（`c×c`）→ 横尾 `ax−c`；`c=min(chamfer, ax, ay)` | `S ↑ ┐↗─── T`（长竖→短 45→长横） | 2×45° | 竖向为主、默认 chamfered 主模板 |
| **`C-HV`** | 横导引 `ax−c` → 短 45° → 竖尾 `ay−c` | `S ──↗└↑ T` | 2×45° | 横向为主；H-first 有 +1 mil 风格罚 |
| **`C-VV`** | V 导引 → 45° → H 中段 → 45° → V 尾；`c=min(chamfer, ax/2, ay/2)` | `S V ↗ H ↗ V T` | 2–4×45° | 两端都需要竖直方向（如整排 LED 数据链） |
| **`C-HH`** | H 导引 → 45° → V 中段 → 45° → H 尾 | `S H ↗ V ↗ H T` | 2–4×45° | 两端都需要水平方向 |
| `L_HV` / `L_VH` | 纯 90° 拐角（无倒角） | `S ──┐ T` | 1×90° | 仅回退/强制；`bend90` 罚 12（高速 8） |
| `detour-H/V`、`detour-H90/V90` | 直连全被挡时沿平行通道绕行（45° 倒角或 90°） | `S V ↗ H ↗ V T` | 实测 | pass 3 自动回退，不属常规模板 |
| `waypoint` | 按 plan `waypoints` 的 H/V 骨架走；每个 90° 拐角自动切 45° 倒角 | `S V─H─V─H T`（拐角切 45°） | 每个 90°→2×45° | 手写干线骨架；DP/DN 平行主干 |
| via 变体（不是独立几何） | 焊盘层 stub → **via** → 连接层模板 → **via** → stub → 焊盘层 | `pad ─stub─● via ── connector ──● via ─stub─ pad` | 连接段折角不变 | 焊盘层与连接层不同、或强制底层；两 SMD 顶层焊盘走底=2 via |

- **chamfer 行为**：`c` 大于短边时会自动缩到 `min(chamfer, ax, ay)`（单角）或 `min(chamfer, ax/2, ay/2)`（双角）；`chamfer=0` 时只剩 `L_*`/直线；极端情况下 C-VH 会退化为 45° 斜线。
- **`C-VV`/`C-HH` 的 lead 分配**：默认对半，也可全导引/全尾；默认对半时通常 4×45°，lead=0 时更少；以 `routed.json` 的 `bends` 实测为准。
- **`C-VH` 不是“斜着走”**：长竖/长横是主体，45° 只是拐角处（默认 25 mil）的小倒角；这正是用户图1 的形状。旧的大对角线 `V45` 等已不是默认。
- **`escape`/45° 扇出不是模板**：它是焊盘到连接器之间的短拉出；`exit`/`escape.dir` 的 `NE/NW/SE/SW` 让连接器从焊盘斜向出线，与 C-* 模板组合出图2 的 QFP 成排扇出。

### 旧 diagonal 族（仅 `--style diagonal` / 旧风格）

> 默认 `style: "chamfered"` **不生成**下列模板。要复现早期“最大对角线”风格，用 `--style diagonal`（或旧 `vertical-first` / `shortest` / `strict-vertical-first`；旧风格的代价权重不同）。`V45H`/`H45V` 仅在此模式下作为族名/CLI 别名出现。

| 模板 / 实际落名 | 几何（Ea→Eb） | 折角 | 何时选（diagonal 模式） |
|---|---|---|---|
| `V45`（V45H 族，竖向为主） | 竖直导引 + 45° 到目标：`vLead=ay−ax`、`diag=ax` | 1×45° | 竖向为主，最大对角线 |
| `45H`（V45H 族，横向为主） | 45° + 水平尾：`diag=ay`、`hTail=ax−ay` | 1×45° | 横向为主；D-first |
| `H45`（H45V 族，横向为主） | 水平导引 + 45°：`hLead=ax−ay`、`diag=ay` | 1×45° | 横向为主；H-first +2 |
| `45V`（H45V 族，竖向为主） | 45° + 竖直尾：`diag=ax`、`vTail=ay−ax` | 1×45° | 竖向为主；D-first +1 |
| `V45H45V` | `s=min(ax/2,ay/2)`；ay>ax → `V→45→V`；ax>ay → `45→H→45`；ax=ay → 纯 45°（去重为 V45） | 2×45°（split；lead=0 时 1 个；对角 0 个） | 两端竖直、或一 45° 候选被挡 |
| `H45V45H` | 对称：ax>ay → `H→45→H`；ay>ax → `45→V→45` | 2×45°（同上） | 两端水平/对称绕行 |

- 旧族里 `V45H`/`H45V` 是族名/别名，不会出现在 `routed.pattern`：`V45H` 实际落 `V45`/`45H`，`H45V` 落 `H45`/`45V`；`--pattern V45H` 匹配 `{V45,45H}`，`--pattern H45V` 匹配 `{H45,45V}`，`--pattern straight` 匹配 `{straight-V,straight-H}`。
- diagonal 的 `V45H45V` 采用最大对角线，`hMid`/`vRem` 至少一个为 0，因此不存在“4 折角”形态；折角以实测为准。详细公式见 `references/routing-method.md`。

## 层策略 / 线宽 / 过孔预算

| 类别 | 默认线宽 | `layerPolicy` | 顶层优先 | 默认 `maxVias` | 说明 |
|---|---|---|---|---|---|
| `high_speed` | 12 mil | `outer` | 是（layer 1） | **0** | 外层、0 via；连接器合并等 exception 显式放开 |
| `power` | 24 mil | `outer` | 是（layer 1） | **4** | 外层、顶层优先；5V/3V3 可按网络覆盖宽度/预算 |
| `signal` | 10 mil | `any` | 是（layer 1） | **4** | 2 层：top/bottom（可分层）；4 层：可用内层；可收紧为 `top`/`outer` |

- 实际板级取值优先于默认值：示例板 `5V` 40/32/22 mil、`3V3` 24 mil、USB 12 mil、信号 10 mil；通过 `input.nets` 与 plan 的 `width` 明确写出；`minWidth` 是硬下限，`width` 是默认值。
- `maxVias` 是**每网络**总预算（带 `exception` 的 route 新建 via 单独计入并列出）；`--max-vias`/route `maxVias` 是单条 route 约束，不能绕过网络预算（除非该 route 有 `exception`）。同网同位置 via 复用，不重复计数；例外 route 建议先布。
- **顶层优先是软偏好**：所有允许层都评估并取全局最小代价；顶层通过 `layerPenalty`（高速 +25、其它 +4）占优，但底层若因更短/via 更少而更便宜，可能被选（示例 CC1、LED_DIN 即底层 + 2 via）。需要锁定层时显式 `layer:1/2`；`maxVias:0` 且两焊盘同层时只会用焊盘层。
- 2 层板：`outer = [1,2]`，两层都是外层；顶层优先是成本/布线策略，不是 DRC 规则。4 层板：`outer=[1,N]`；高速/电源不允许内层；`signal` 的 `any` 允许内层。
- GND 不走两点 router 的长线：由客户端铺铜 + 缝合过孔承担；如确需 GND 短线/过孔，必须显式规划并给足 `maxVias`/例外。

## 约束与已知边界（写文档/交付时必须带上）

1. **不是全自动布线器**：plan 拓扑（干线/waypoints/分支/坐标节点/顺序/例外）由工程师/agent 编写；router 只做逐条两点连接、模板、vias 与本地校验。
2. **没有通用 A* / 迷宫绕障，也没有路径中段任意 via**：回退手段是换出口/扇出、缩短 escape、换模板、平行通道 detour、换连接层（焊盘出口 via）、拆 plan；被完全挡住时返回 `ROUTE_FAIL`，不会偷偷输出违规线。`waypoints` 是固定骨架，不走 C-*/L 自动替换；被挡时调整 waypoints/escape/层或拆 route。
3. **不建模铺铜**：GND 连通/孤岛/回流、铺铜与走线间距必须客户端确认；本地 DRC 不能替代客户端 DRC。GND 铺铜的已知坑（3 个矩形、y 向 inset <150 mil 可能不填充、`--force` 会清铺铜、U1 12 个散热过孔伪 pad）见 `references/integration.md`。**输入也不含既有 tracks/vias 障碍**：在已布线的板上使用时应从干净基线重布，或按网络删除旧线后再加入；不能把子集结果直接叠加。
4. **2 层 1.6 mm 不做受控阻抗**：JLC 2 层不提供阻抗管控；USB 2.0 FS 只能按短、并行、同层、少换层的工程规则处理（本板名义 CPWG 约 90 Ω，不是保证值）。D+/D− 在 USB-C 处必须按 A6/B6、A7/B7 合并；本板 D+ 顶层短接、D− 底层 2 via 短接，属于显式例外；22 Ω 靠近 MCU。**差分主干用 waypoints 保持平行，DP/DN tie 用 45° 扇出，不自动耦合/等长**。
5. **天线禁铜**：x 8.25..27.75 mm、y ≥ 47.1 mm 无铜/无走线/无过孔（两层）；router 的 keepout 只能保证其覆盖的铜不进入，铺铜挖空与器件/丝印仍需布局/客户端确认。
6. **不改布局**：router 不移动器件、不换封装；通道不够时回布局阶段解决，不要靠放宽 DRC 或违规打孔硬塞。**不把器件 body/庭院当障碍**：只避开 pads/已布铜/keepout；走线可能穿过模块/连接器本体下方，必要时用 keepout 挖空或人工约束。
7. **“少 90°”不是“绝对 0 个 90°”**：默认 chamfered 用长竖/长横 + 短 45° 倒角；但同侧合并（如 `dp_merge`）、pad 出口转折（如 `led_sig0`）仍会出现 90°，出口接近方向不一致会出现 135°（如 `en_c8`）；全部按最终整条 track 的 `bends` 实测，并分别按 90°/45°/135° 报告。
8. **本地真值**：`verify` 独立于 router（不信任 route 元数据里的折角/长度），但仍是简化几何；最终 DRC/连通/制造以 EasyEDA 客户端和真实铺铜为准。**不要在未跑客户端时写“DRC 通过/已签核”。**

## CLI

在技能根目录执行；从仓库根目录运行时使用 `skills/jlc-pcb-route/` 前缀。

```powershell
node scripts/route.js help

# 两点关系
node scripts/route.js relation --input <input.json> --from <pad|"x,y"> --to <pad|"x,y">

# 单对试布（不写 --out-dir 时只打印 JSON）
node scripts/route.js pair --input <input.json> --net <NET> --from <pad|"x,y"> --to <pad|"x,y"> `
  [--layer 1|2] [--width N] [--max-vias N] `
  [--pattern auto|straight-V|straight-H|C-VH|C-HV|C-VV|C-HH|L_HV|L_VH|V45|45H|H45|45V|V45H45V|H45V45H|V45H|H45V] `
  [--escape-from E:20] [--escape-to W:20] [--exception "<reason>"] `
  [--style chamfered|diagonal|vertical-first|shortest|strict-vertical-first] [--chamfer 25] `
  [--out-dir <dir>] [--png] [--svg]

# 跑整份计划（推荐显式给 --out/--report）
node scripts/route.js run --input <input.json> --plan <plan.json> `
  --out <routed.json> --report <report.json> [--svg <board.svg>] [--png <board.png>] `
  [--style chamfered|diagonal|vertical-first|shortest|strict-vertical-first] [--chamfer 25] [--strict]

# 独立复核；run/pair 产物内嵌 plan，默认沿用；--plan 可显式覆盖/用于旧产物
node scripts/route.js verify --input <input.json> --routed <routed.json> `
  [--plan <plan.json>] [--report <verify-report.json>] [--strict] [--json]

# 合成两点用例 + 渲染（Pillow）
node scripts/demo.js --out <dir>
python scripts/render_board.py --input <input.json> --routed <routed.json> --out <board.png> [--svg <board.svg>]
python scripts/render_eda.py --input <input.json> --routed <routed.json> --out <board-eda.png> [--width 1600]
python scripts/render_cases.py --dir <cases> --out <contact-sheet.png>

# 回归测试
node tests/run.js
```

- **`--style`**：默认 `chamfered`（长竖/长横 + 短 45° 倒角；C-VH/C-HV/C-VV/C-HH；`L_*` 仅回退；H-first 软偏好 +1 mil）；`diagonal`（旧大对角线族；H-first +2 / D-first +1）；`vertical-first`/`shortest`/`strict-vertical-first` 是旧 diagonal 风格的不同权重（`shortest` 无风格罚；`strict-vertical-first` H+20/D+10）。**默认不生成 V45/45H/H45/45V/V45H45V/H45V45H。**
- **`--chamfer N`**：chamfered 倒角尺寸（默认 25 mil；可 plan/route `chamfer` 覆盖；0 则只剩 L/直线）。
- **`--pattern`**：`auto`（默认）按代价自动选；强制时用实际名/族别名。`C-*` 仅 chamfered；`V45*`/`H45*` 仅 diagonal/旧风格；`detour-*` 是 pass 3 自动回退；`waypoint` 由 plan `waypoints` 生成。几何退化时实际名会变，优先 `auto`；强制 pattern 后若 0 候选会记 `ROUTE_FAIL`。
- `pair` 只校验所选网络，不是整板；`run` 在 `--out <x.json>` 未给 `--report` 时默认写 `<x>.report.json`；`routed.json` 内嵌 `plan`；`--png/--svg` 需 Python+Pillow，失败只跳过渲染，不影响 `report.ok`；`run`/`pair`/`verify` 在 `verification.ok=false` 或存在 `failures` 时退出码 1。
- `--strict` 会把“已声明但完全未布”的网络（非 GND/非 incomplete）升级为 error；按需使用，不要用它掩盖缺计划。

## 如何写 `plan.json`（两点连接 + 多焊盘网络 + waypoints）

```jsonc
{
  "name": "esp32s3-led signals",
  "style": "chamfered",                 // 默认；可省略
  "chamfer": 25,                        // 可省略；规则/单 route 可覆盖
  "incompleteNets": ["5V", "3V3", "GND"], // 仅声明“故意只布一部分/外部处理”的网络
  "routes": [
    {
      "id": "dp_ser",
      "net": "USB_DP",
      "from": "U4.6",
      "to": "R3.1",
      "width": 12,
      "escape": { "from": { "dir": "N", "extra": 20 }, "to": { "dir": "S", "extra": 20 } },
      "waypoints": [[415.36, 1003.94], [246.06, 1003.94]]  // H/V 骨架；每个 90° 拐角自动切 45°
    },
    {
      "id": "dn_merge",
      "net": "USB_DN",
      "from": "J1.A7",
      "to": "J1.B7",
      "width": 12,
      "layer": 2,
      "maxVias": 2,
      "escape": { "from": { "dir": "W", "extra": 20 }, "to": { "dir": "E", "extra": 40 } },
      "exception": "USB-C D- A7/B7 bottom merge (connector exception)"
    },
    {
      "id": "5v-trunk",
      "net": "5V", "from": "J1.A4B9", "to": "C9.2",
      "width": 40, "layer": 1
    },
    {
      "id": "5v-branch-c1",
      "net": "5V", "from": "C1.2", "to": [312.5, 991.2],  // 坐标分支点，落在干线上
      "width": 32, "layer": 1
    }
  ]
}
```

**多焊盘网络分解方法**（由工程师/agent 完成，router 不自动生成拓扑）：

1. **先定干线**：选电流/信号主路径的 2 个端点（连接器→主电容→主芯片/总线），用一条两点 route；宽电源干线可拆成多段（如 J1→C9、C9→U2、C9→LED 排）。需要保持平行/避开尖 90° 时，给干线写 `waypoints`（H/V 骨架，如 DP/DN）。
2. **再定分支**：其余焊盘各写一条 `from: 焊盘` → `to: 干线上的坐标`（或干线焊盘）。同网同层铜在 0.75 mil 内视为连通（`TOUCH`），坐标点要落在干线中心线上；分支端点若是不同层焊盘，会在分支焊盘出口打 via 后接目标层。
3. **坐标端点**：`[x,y]` 是显式连接点（无 stub），其层 = route `layer`（强制时）或网络 `preferLayer`；坐标端点**不会**自动生成 via；要在干线中间换层，当前需用焊盘/THT 端点或拆成经过焊盘的路径。
4. **顺序**：router 串行布线，先布铜是后布障碍（同网忽略）。一般先高速/关键短线、宽电源主干，再补分支；失败就调整顺序/分段/waypoints，不要放宽规则。
5. **同网络重叠**：0.75 mil 内连通；不同网络间距按 `clearance`。分支点必须真正碰到干线铜，否则 `D004`。
6. **`incompleteNets`**：只用于“本轮故意只布一部分”的网络（如示例板 5V/3V3 未布、GND 外部铺铜）；这些网络连通不完整只记 `INCOMPLETE` warning、状态 `incomplete`。**不要**把普通漏布整网放进 `incompleteNets` 消错；`--strict` 下未声明且完全未布的网络会升级为 error。
7. **例外**：连接器合并/必须换层等写 `exception`；只对那一条 route 生效，并在 `report.verification.policy.exceptions` 与 README 中逐条解释。高速默认 `maxVias:0`；USB D− 底层合并：`layer:2` + `maxVias:2` + `exception`（两焊盘都在顶层 → 2 via）。同网同位置 via 会复用；让例外 route 先布、后续route 复用它创建的 via，避免复用 via 被记到非例外 route 上导致超预算。
8. **GND**：示例板 GND 由客户端 3 个矩形铺铜承担，不写入 router 长线；若 plan 里出现 GND 短线/过孔，校验仍会做 DRC/预算，`connectivity.GND` 固定标 `external-pour`。

**示例板 plan 的位置**：`examples/esp32s3-led/plan.json` 当前覆盖全部信号网络（USB/MCU、8 级 LED 链、CC1/CC2、LED_DIN_3V3、LED_D5V、EN、BOOT）；5V/3V3 留给后续干线/分支计划，GND 由客户端铺铜；`incompleteNets: ["5V","3V3","GND"]`。DP/DN 主干用 waypoints（`dp_ser`/`dn_ser`），DP/DN tie 用 45° 扇出（`dp_tie`/`dn_tie`，2×45°、0×90°、99.16 mil）；当前 29 routes / 37 tracks / 7 vias。实际完成范围、例外与验证数字**一律以 `examples/esp32s3-led/report.json` 和 `routed.json` 为准**。

## 护栏（必须遵守）

- **不要关闭/重启用户的 EDA 客户端**；不执行 `lceda-pro stop`、`session abort`、关闭用户窗口；需要客户端操作时只用自己的 headless 会话（`easyeda-eprj3` 或环境内已有的导出工具）。
- **不自动移动器件、不擅自改规则/板框/封装**；不覆盖 `design.json`，先备份；`build --force` 会清掉客户端铺铜，必须按 `integration.md` 重建/重铺。
- **不编造**：不写“测试通过/0 error/已验证”除非有 `report.json` 或实际命令输出；不写未读过的文件内容；客户端 DRC、Gerber、BOM、CPL、USB/RF 实测没做就明确写“未做”。
- **不越过范围**：不擅自改既有设计/工程或已安装 skill；仓库内案例见 `examples/esp32s3-led-board/` 与 `docs/case-esp32s3-led/`。
- **只做两点布线 + 计划**：不把 router 当全自动布线器/A* 绕障器；需要更复杂拓扑时拆 plan、改布局或人工规划。
- **异常留痕**：`exception`、`incompleteNets`、`ROUTE_FAIL`、width/layer 偏差、未做的客户端 DRC 都要进入 README/report 的解释里。
- **验证口径**：本地 `verify` 只作预检；铺铜/连通/最终 DRC 以 EasyEDA 客户端为准；2 层阻抗、USB 差分、天线净空是工程约束，不是 router 能签核的。

## 文件与证据地图

| 路径 | 内容 |
|---|---|
| `SKILL.md` | 本文件：流程、模板、策略、CLI、plan 写法、护栏、限制 |
| `README.md` | 快速开始、文件地图、示例入口、使用方式、状态与限制 |
| `package.json` | 包元数据（name/version/bin；scripts: test/demo/board/render:*） |
| `references/routing-method.md` | 形式化方法：relation 字段、escape/45° 扇出、chamfered 与 diagonal 模板公式、waypoints、代价、层策略、障碍、回退、多焊盘、校验、设计依据/限制 |
| `references/integration.md` | 回写 `design.json` / EasyEDA 的映射、构建/铺铜/DRC/导出流程与已知坑、整板计划 |
| `scripts/route.js` | CLI：`relation` / `run` / `pair` / `verify` / `help`；`scripts/demo.js` 生成合成用例 |
| `scripts/lib/{model,geom,templates,router,clearance,verify}.js` | 输入模型、几何、C-*/diagonal 模板、waypoints/扇出/回退、路由器、DRC、独立校验 |
| `scripts/render_board.py`, `scripts/render_eda.py`, `scripts/render_cases.py`, `scripts/render_lib.py` | 可选渲染：`render_board` 审核用类别配色图（board.png/svg）；`render_eda` EDA 风格预览（board-eda.png，对照示范图）；`render_cases` contact sheet；不影响判定 |
| `examples/esp32s3-led/` | 真实板选路示例：`input.json`、`plan.json`、`routed.json`、`report.json`、`board.png/svg`（审核图）、`board-eda.png`（EDA 风格预览）；**以 report 为准** |
| `examples/pair-cases/` | 10 个合成两点用例 + `summary.json` + `contact-sheet.png` |
| `tests/run.js` | 规则/几何/回归测试；运行：**327 passed, 0 failed**（以实际输出为准） |
| `templates/input.schema.json`、`templates/plan.schema.json` | input/plan 的 JSON Schema（含 `chamfer`、`waypoints`、45° exit、style 枚举） |

## 限制（必须在交付中写明）

- **不是全自动路由器**：拓扑与 plan（含 waypoints/分支/扇出/例外）由工程师/agent 编写；router 只处理两点连接、模板、via、通道 detour 与本地校验。没有通用 A* 网格绕障，没有路径中段任意过孔；多端网络需手工分解。
- **waypoints 是固定骨架**：不走 C-*/L 自动替换；被挡时调整 waypoints/escape/层或拆 route；非 90° 拐角不自动倒角，由 DRC 判。
- **via 能力有限**：只在焊盘 escape 端点打 via；via 数量受网络/单 route 预算与 exception 控制；高密度板可能因无法中段换层而失败，需要改 plan/布局或人工在客户端补线。
- **不建模铜皮/铺铜、不接收既有铜障碍**：input 只有 pads/board/keepout/rules/nets，不含既有 tracks/vias；GND 平面/孤岛/回流/铺铜间距/热焊盘不在本地判定内；客户端铺铜与 DRC 才是真值。已有铜的板需从干净基线重布或按网络替换旧线。
- **不把器件 body/庭院当障碍**：只避开 pads/已布铜/keepout；走线可能从模块/连接器本体下方穿过；需要时用 keepout 挖空或人工约束。
- **差分/阻抗/等长**：不自动耦合布线、不等长、不做阻抗计算；2 层 1.6 mm 的 USB FS 走线只是工程近似（名义 CPWG 约 90 Ω），需实测/评审；DP/DN 平行靠 waypoints/plan，45° 扇出靠 escape，不是差分引擎。
- **局部几何**：焊盘/禁铜/板框用矩形近似；不支持圆弧/泪滴/异形板框；`minAngle` 只查同层同网折角（45°/90°/135° 合法，风格偏好 45°）。
- **示例覆盖有限**：示例板当前覆盖全部信号网络（USB/MCU、LED 链、CC、LED_DIN/LED_D5V、EN/BOOT）；5V/3V3 尚未布，GND 由客户端铺铜。29 routes / 37 tracks / 7 vias；90°×2（`dp_merge`、`led_sig0`）、45°×75、135°×1（`en_c8`）；2 条 `POLICY_EXCEPTION`（`dn_merge`/`dn_esd`）；`en_c8` 的 135° 来自出口转折。数字以 `examples/esp32s3-led/report.json` 为准。
- **客户端验证未在文档流程中执行**：本包交付前是否跑过客户端 DRC/Gerber 以实际日志/报告为准；没有证据就写“未执行”。
