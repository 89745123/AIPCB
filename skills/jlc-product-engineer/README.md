# 嘉立创产品工程师 · jlc-product-engineer

**参赛话题：#嘉立创EDA AI生态热身赛**

面向嘉立创EDA专业版（EasyEDA Pro）的完整硬件产品工程 Skill。它把需求澄清、团队协作确认、器件选型、系统框图、详细原理图、PCB/BOM/制造文件和增量改版串联成带阶段门禁的流程；原理图默认使用 **「短桩 + 标签」** 的干净走线画法。

本 skill 专注完整产品工程。同一仓库中的轻量 `jlc-schematic` 技能负责“只画一张通用标准原理图”的场景；本 skill 则从需求一路推进到工程交付，并在此过程中使用下文的干净走线规则。

## 最短使用方式：许愿一块

安装并启用本技能后，直接对 Agent 说：

```text
许愿一块 ESP32-S3 灯板。
```

本技能会把这句话当作完整产品工程请求，从需求澄清开始，依次推进团队协作确认、选型、系统框图、原理图和 PCB。不需要在句子里写技能名，也不需要额外写“从需求开始”。

## 适用场景

- 要把一个硬件想法、需求或参考工程推进为 `.eprj3` 原理图、PCB、BOM/制造文件和验证记录。
- 要修复 AI 原理图中常见的两类问题：① 端口走 U 形远路；② 同名标签叠到同一坐标，或为“每网一条物理链”拉出满页长线和大量红点。
- 需要跨页原理图、多网络标签、电源符号、短接接口映射、标签遮挡调整或保留锁定约束的增量改版。

## 干净走线 + 干净标签（默认）

| 网络类型 | 默认画法 |
| --- | --- |
| 端口网络（1 引脚 + 1 端口） | 端口紧贴引脚外侧，直线短桩（默认 75，≤120）；导线不带可见标签，由端口承担名字 |
| 2 脚短网络 | 最短直线/L 线直连（如 `LED_SIG`、`CC1/CC2`） |
| 多脚信号网络 | 相邻同网脚先用短 tie 连接；其余每脚短 stub + 同名标签 |
| 电源网络 | 每页至少 1 个电源符号（GND 用 `down`）；其余 stub 用同名标签；纯标签不能跨页 |
| 总线网络（可选 `busNets`） | 一个电源网络走一条物理树 + 一个电源符号，不额外放导线标签；仅用于明确需要物理母线的结构 |

规则要点：

- 同网多个标签允许分散在各自短桩上；**禁止同坐标堆叠、文字重叠、压器件、压位号/值文字、压端口名字**。
- **纯标签不重叠**：`clean` 采用保守标签框（16 单位高 × `6.2×字符数+8` 宽）逐链避让；10 单位引脚间距的相邻纯标签会被错开（沿/旁/端外多候选 + 硬性不重叠选择），`audit` 用同一尺寸报 `L-OVERLAP`。旧版按 10 单位高估计，J1/U1 相邻引脚的纯标签在客户端会重叠。
- `PORT_IN` / `PORT_OUT` 的朝向与名字侧由 `clean` 按所接导线方向修正。
- `audit` 检查 `L-STACK / L-OVERLAP / L-ONPART / L-TEXT / L-SYMOVERLAP / PORT-ORIENT / PORT-STUB / PORT-WIRE`。
- `check` 新增 `W002`（两脚网络绕远）与 `W003`（端口未贴脚、非直线、距离过大）。

| 旧画法（端口 U 形远路、标签叠放、长线多红点） | 新画法（端口贴脚直连、短桩 + 标签） |
| --- | --- |
| ![旧画法示例](examples/clean-mcu/before/3_MCU-old.png) | ![新画法示例](examples/clean-mcu/3_MCU.png) |

更多规则、`wiring.json` 字段与客户端实测行为见 [`references/clean-wiring-and-labels.md`](references/clean-wiring-and-labels.md)。

## 强制工作流

| 阶段 | 做什么 | 阶段门禁 |
| --- | --- | --- |
| 0 | 问清产品功能、供电/接口、机械约束、成本、工艺、交付范围和不可改动项，写入 `product.json` | 需求经用户确认 |
| 0.5 | 询问是否开启团队协作；需要时确认角色、工作包、写入范围、依赖和验收 | 团队模式与分工经用户确认 |
| 1 | 先问用户普通电阻/电容默认封装；再基于真实库或器件资料完成选型和关键件确认，记录 LCSC、封装、参数、成本和替代料 | 普通阻容封装策略与关键选型经用户确认 |
| 2 | 用 `render-blockdiagram.js` 仿照参考图生成 A3 系统框图；**原生合并**：`--merge --into <工程>` 把框图页作为第 1 页并入已有原理图/PCB 工程（或 `pke build --merge-block <框图工程>` 构建后合并）。**框图、原理图、PCB 必须在同一个 `.eprj3` 工程** | 框图经用户确认 |
| 3 | 写 `design.json` + `wiring.json`，走 `wire → build → fix-nc（如需）→ clean → audit → final`，再做 validate / ERC / lint / 网表 / 客户端复核；`pke build --force` 会**保留**已合并的额外页（如 SYSTEM） | 用户确认且验证通过 |
| 4 | 追加或变更需求时保留锁定约束，重新检查受影响项 | 变更与受影响分工经用户确认 |

任何阶段都不允许跳步或伪造检查结果。完整的输入输出、工具和边界见 [`SKILL.md`](SKILL.md)。

### 普通阻容封装策略（阶段 1）

- 选型前先问用户普通电阻、普通电容统一使用什么封装（可统一，也可分别指定 R/C）；用户确认后，普通阻容复用各自封装，只改数值/参数，不逐颗换封装。
- **采样/分流电阻（current-sense）、功率电阻、安规/高压电容、精度/温漂/ESR 敏感等关键件**不套用默认封装，仍按原设计/关键参数要求选型，并在账本中注明。
- 用户确认结果写入 `product.json` 的 `passivePackagePolicy`；完整规则、示例和门禁见 [`references/passive-selection.md`](references/passive-selection.md)。

## 当前提供的工具

- `scripts/pke.js wire`：按 `wiring.json` 生成干净走线（贴脚端口、短 tie/stub、电源符号、标签和可选 `busNets`），同时写出标签锚点。
- `scripts/pke.js polish` / `check` / `build`：补功能框、检查版式与走线（`W001/W002/W003`、`L001/L002/L003`）并调用 `easyeda-eprj3` 构建 `.eprj3`。
- `scripts/pke.js fix-nc`：通过客户端 API 为自动 NC 遗漏的输出型引脚补 `noConnected`。
- `scripts/pke.js clean`：按成品真实几何逐链放置标签，修正端口朝向，写器件值/型号。
- `scripts/pke.js audit`：检查成品标签堆叠、重叠（保守标签框）、压器件、压文字、端口朝向与短桩。
- `scripts/pke.js merge-block`：原生把已渲染的框图工程页（默认 `SYSTEM`）并入原理图/PCB 工程并排为第 1 页；幂等，可重复执行。
- `scripts/pke.js build --merge-block <框图工程>`：构建后立即合并框图并排第 1 页；`--force` 重建前会快照并自动恢复工程中不属于 design 的额外页（`--no-preserve-pages` 关闭）。
- `scripts/pke.js final`：生成带显式 NC 的 `design-final.json`，供 ERC / netlist audit 使用。
- `scripts/pke.js postprocess`、`scripts/interface-map.js`、`scripts/net-tie-preload.cjs`：旧 `SHORT` 短接接口映射和遮挡后处理，保留用于兼容旧工程。
- `scripts/render-blockdiagram.js`：把框图规格渲染为 A3 原理图页上的原生可编辑图形；`--merge --into <已有工程>` 一步完成渲染 + 原生合并（不给 `--dir` 时中间框图工程用临时目录并在合并后清理；`--keep-block` 保留）。
- `scripts/lib/blockdiagram-merge.js`：原生合并/快照/恢复实现（页面 owner/client/schematic 引用改写、`SCH_PAGE` zIndex 置前、manifest 排序；可合并进带 PCB 的工程）。

## 环境要求与安装

- Node.js 18 或更高版本；
- 已安装的 `easyeda-eprj3`（默认 `~/.dsh/skills/easyeda-eprj3`，也可用 `--eprj3 <dir>` 或环境变量 `JLC_EPRJ3_SKILL` 指定）；
- 官方 CLI 教程与坐标 API 参考：[`docs/official/easyeda-cli/README.md`](../../docs/official/easyeda-cli/README.md)（官方教程原文 + 中文精简版；CLI 由嘉立创EDA专业版桌面客户端内置，实际以本机 `--help` / `doc` 为准）；
- 运行示例工程（含系统库 `ic` 器件）的 `wire` / `check` / `build` / `fix-nc`，或需要真实工程构建、客户端复核、网表检查、截图时，需要本机运行嘉立创 EDA 专业版桌面客户端（CLI 4.1.94+；已验证 4.1.128）；如使用无头模式，可在客户端安装位置执行 `lceda-pro open --headless true`（具体参数以本机版本为准）；
- `node test/run.js` 的 20 项测试覆盖规则、框图合并/快照恢复、纯标签不重叠审计与干净走线；构建相关项使用内置 RES 示意设计；
- 本 skill 不要求 `npm install`。

```bash
git clone https://github.com/89745123/AIPCB.git
cd AIPCB/skills/jlc-product-engineer
```

## 快速开始（新设计默认流程）

```bash
# 0. 检查环境；示例含系统库器件，几何/构建/客户端复核需要 EDA 客户端可用
node scripts/pke.js doctor

# 1. 需求确认后填写 product.json（参考 templates/product.example.json）
# 2. 阶段 0.5：把是否开启团队协作及分工写进 product.json 的 collaboration
# 3. 选型前先问用户普通阻容封装；选型结果写进 product.json 的 passivePackagePolicy 与 selection

# 4. 系统框图（独立渲染确认；确认后原生合并进工程第 1 页）
node scripts/render-blockdiagram.js --spec examples/esp32s3-audio-block/diagram.json \
  --dir <工程目录>/blockdiagram/esp32s3-audio-block --force

# 5. 详细原理图：design.json（器件/摆放/坐标）+ wiring.json（端口/flagPins/busNets）
node scripts/pke.js wire --design design.json --spec wiring.json
node scripts/pke.js build --design design.json --dir <工程目录> --schematic-only --force
node scripts/pke.js fix-nc --project <工程目录> --refs D8.2     # 仅在自动 NC 漏脚时
node scripts/pke.js clean --project <工程目录> --spec label-anchors.json
node scripts/pke.js audit --project <工程目录>                  # 必须 0 error

# 5b. 将框图作为第 1 页原生并入原理图/PCB 工程（两种等价方式；同名页幂等替换）
node scripts/render-blockdiagram.js --spec examples/esp32s3-audio-block/diagram.json \
  --merge --into <工程目录> --sheet SYSTEM --zindex 0.5
# 或：构建时直接合并（之后 build --force 会自动保留该页）
node scripts/pke.js build --design design.json --dir <工程目录> --merge-block <框图工程> --force

# 6. 交付前验证（示例命令）
node scripts/pke.js final --design design.json
node <easyeda-eprj3>/scripts/erc.js --dir <工程目录> --design design-final.json --no-pcb
node <easyeda-eprj3>/scripts/validate.js --dir <工程目录>
node <easyeda-eprj3>/scripts/lint-layout.js --dir <工程目录>
node <easyeda-eprj3>/scripts/netlist.js --dir <工程目录> --design design-final.json --audit netlist-audit.json
node <easyeda-eprj3>/scripts/eda.js sch-drc --dir <工程目录>
node <easyeda-eprj3>/scripts/eda.js netlist --dir <工程目录> --out client-netlist.json
```

## 可运行的测试案例与预期结果

```bash
node test/run.js
```

测试共 20 项，使用内置 RES 示意设计与本地工程副本；逐项输出 `ok - <案例名>`，最后一行应为：

```text
20 test(s) passed
```

| 编号 | 测试案例 | 预期结果 |
| --- | --- | --- |
| 1 | `geometry resolves schematic parts and pins` | ok |
| 2 | `pre-polish design reports missing frame and duplicate net names` | ok |
| 3 | `polish encloses every part and keeps one clean label per chain` | ok |
| 4 | `wire detour threshold is enforced` | ok |
| 5 | `CLI help is available` | ok |
| 6 | `block diagram spec maps completely inside the A3 page` | ok |
| 7 | `block diagram renderer help is available` | ok |
| 8 | `interface-map label planning collapses shared-bus labels and clears the rail/GND` | ok |
| 9 | `interface-map groups preserve order and MCU example files are present` | ok |
| 10 | `postprocess CLI help is available` | ok |
| 11 | `generic label rules work on arbitrary nets and collapse duplicated bus labels` | ok |
| 12 | `interface-map helper is board-agnostic and adds buses/direct rows` | ok |
| 13 | `interface-map CLI accepts a generic map template` | ok |
| 14 | `team-collaboration gate assets and workflow step are present` | ok |
| 15 | `uniqueWireLength counts retraced segments once; bends are counted` | ok |
| 16 | `clean wiring: port stubs adjacent, same-net labels, W002/W003` | ok |
| 17 | `build -> audit catches PORT-ORIENT; clean passes; stacked/overlapping labels are caught` | ok |
| 18 | `clean wiring docs, examples and contest topic are present` | ok |
| 19 | `pure labels: conservative box catches 10-unit stacking; clean spreads them without overlap` | ok |
| 20 | `native block-diagram merge: --merge/--into makes SYSTEM page first, idempotent; build preservation restores it` | ok |

这 20 项测试覆盖几何、规则、入口、框图、原生合并/页面保留、接口映射、纯标签防重叠、干净走线、构建后审计和文档；其中本地文件/几何/合并测试离线可跑。示例工程中的系统库器件、真实客户端 DRC/网表等端到端步骤仍需要嘉立创 EDA 专业版环境。

## 已验证的样例

两个样例的完整命令见各自的 `README.md`；验证记录保存在 `verification.json`：

| 样例 | 规模 | `pke check` | `pke audit` | lint-layout（`clean` 后） | validate / ERC | 客户端 sch-drc | 客户端网表 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `examples/esp32s3-led-clean/` | 5 页、40 件、21 网 | 0 错误 / 0 警告 | 55 标签、8 端口、0 堆叠/重叠/压字 | 0 错误 / 39 L010 | 0/0；0/0 | 0 fatal / 0 error / 0 warn（先 `fix-nc D8.2`） | 40 件 / 162 脚 / 21 网 |
| `examples/clean-mcu/` | 单页、8 件、7 网 | 0 错误 / 0 警告 | 17 标签、3 端口、2 电源符号、0 错误 | 0 错误 / 13 L010 | validate 0/0；ERC 0/0 | 0 error / 3 warn（单页未配对端口） | 8 件 / 59 脚 / 7 网 |

- 详细结果与前置条件见 [`examples/esp32s3-led-clean/README.md`](examples/esp32s3-led-clean/README.md)、[`examples/clean-mcu/README.md`](examples/clean-mcu/README.md) 和两份 `verification.json`。
- `before/` 目录是用于对照的旧画法截图；`after/`（以及 `clean-mcu/3_MCU.png`）是新画法成品。
- 表中 lint 数字是 `pke clean` 之后的结果。`build` 刚完成、`clean` 之前还会出现 L009：`esp32s3-led-clean` 共 44 warning（39 L010 + 5 L009，score 82），`clean-mcu` 共 16 warning（13 L010 + 3 L009，score 68）；`clean` 后分别收敛为记录的 39 / 13 个 L010。复现时应按阶段如实记录。

## 文件索引

- `SKILL.md`：Agent 入口、阶段门禁、规则与检查码。
- `scripts/pke.js`：`doctor / wire / polish / check / build / fix-nc / clean / audit / final / merge-block / postprocess`。
- `scripts/lib/clean-wiring.js`、`scripts/lib/clean-postprocess.js`：标签风格走线规划、构建后标签落点与成品审计。
- `scripts/lib/sch.js`：功能框、标签规则与 `W001/W002/W003` 等检查。
- `scripts/render-blockdiagram.js`、`scripts/lib/sch-graphics.js`：系统框图规格与 A3 页面原生图形。
- `scripts/lib/blockdiagram-merge.js`：框图页原生合并、build 前额外页快照与重建后恢复。
- `scripts/lib/interface-map.js`、`scripts/interface-map.js`、`scripts/lib/project-postprocess.js`、`scripts/net-tie-preload.cjs`：旧 `SHORT` 接口映射与遮挡后处理（兼容保留）。
- `references/clean-wiring-and-labels.md`：新画法主规则、客户端实测行为、`wiring.json` 字段与工具链。
- `references/interface-map-and-occlusion.md`、`references/team-collaboration.md`：兼容规则与团队协作阶段参考。
- `references/passive-selection.md`：阶段 1 普通阻容默认封装询问、统一复用与采样电阻等关键件例外。
- `schemas/`、`templates/`：需求/选型/变更账本结构与模板。
- `examples/`：干净走线完整板、单页对照、系统框图和旧接口映射示例。
- `test/run.js`：本 skill 的 20 项测试。

## 已知限制

- 标签 + 短桩画法会产生 **L010**（stub 端点悬空，warning）；门禁要求 lint 0 error，但必须如实报告 L010 数量，不能宣称 0 warnings。
- 单页样例中只在一页出现的端口会产生客户端 `SHOWDANDLING $1N*` warning；多页成对端口的完整板为 0 warnings。
- 客户端自动 NC 会漏掉部分输出型引脚；需要按实际项目使用 `pke fix-nc` 补齐，再重新跑 DRC。
- 框图渲染结果是原理图页上的纯图形标注，没有引脚/网络连接；真实电气原理图仍需 `design.json` + `pke build` 流程。框图页现可原生并入同一工程（`--merge --into` / `pke merge-block` / `pke build --merge-block`），合并页排第 1 页；带 PCB 的工程同样适用。`pke build --force` 会快照并恢复不属于 design 的额外页（`--no-preserve-pages` 可关）；若重建前页面本身损坏/同名冲突，仍应查看 build 输出并复跑 `audit`。
- 纯标签防重叠用保守标签框（16 高）与硬性不重叠选择；极密集区可能把标签沿/旁/端外错开或略增离引脚距离，仍需目检截图；`audit` 只检查标签-标签/符号/文字/器件，不替代客户端视觉复核。
- 旧 `SHORT` 接口映射仍需“占位短接 → preload 构建 → `pke postprocess` 替换”的两阶段流程，最终以客户端 DRC/网表为准。
- `pke clean` 可以重复执行，但每次都应重新渲染并目检截图。
- 本地检查不能替代客户端 DRC、铺铜、叠层/阻抗、SI/PI、3D 装配与生产公差验证；未执行的检查必须如实说明。
- 完整 PCB、BOM、Gerber/STEP 等交付依赖已安装的 `easyeda-eprj3` / `easyeda-cli` 工具链和嘉立创 EDA 专业版；本仓库不包含这些外部工具链的源码。
- 用 `wire` / `build` / `clean` 重建的 `.esch2` 会受 EDA 版本和运行状态影响，可能与随包示例不是逐字节一致；最终以 `check` / `audit` / 客户端 DRC 和网表结果为准。
