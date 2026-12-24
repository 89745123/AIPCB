# AIPCB · 许愿式画板 / WishPCB Agent

**参赛话题：#嘉立创EDA AI生态热身赛**

许愿式画板：自然语言驱动的多 Agent PCB 设计 Skill 工作流，接入嘉立创 EDA CLI / `.eprj3`，覆盖需求解析、系统框图、选型、BOM、布局布线建议与 AI 纠错闭环。

> **当前真实进度**：三个 Skill——`skills/jlc-product-engineer/`（v1.4.0，完整产品工程工作流 + “短桩 + 标签”干净走线引擎 + 系统框图原生合并）、`skills/jlc-pcb-route/`（v1.0.0，两点关系驱动的 chamfered PCB 布线：45° 扇出 / waypoints / via / 校验与渲染）、`skills/jlc-schematic/`（v1.0.0，轻量标准原理图）。仓库已提供需求/选型/协作账本、阶段门禁、框图原生合并（框图页作为第 1 页并入原理图/PCB 同一工程，`build --force` 保留额外页）、纯标签防重叠、旧 SHORT 接口映射和增量改版流程；真实 `.eprj3` 构建、PCB/BOM/制造与客户端复核复用外部 `easyeda-eprj3` / `easyeda-cli` 与嘉立创 EDA 专业版。已验证整板案例：[`docs/case-esp32s3-led/`](docs/case-esp32s3-led/README.md)（框图+原理图+PCB 同工程）。详细分工与限制见[目标验收表](docs/acceptance.md)。

## 目标用户与使用场景

- **硬件 / 嵌入式工程师**：从需求、选型、系统框图一路推进到原理图、PCB 和制造文件；需要修复 AI 原理图中的端口绕远、同名标签叠放、满页长线等问题。
- **电子相关学生与创客**：用低门槛方式完成“从需求到原理图/PCB”的练习，并查看可核验的阶段结果。
- **需要评审硬件方案的团队**：统一功能框、网络名、标题栏、走线/标签和验证口径；多人协作时可按阶段门禁确认角色、工作包与写入范围。

项目要解决的问题：手工绘制和整理标准原理图耗时、风格和检查口径不统一；从需求、选型到原理图、PCB 和制造文件的链路容易出现信息断层；AI 生成的原理图也容易出现端口 U 形远路、标签堆叠、连线过多等版式问题。AIPCB 希望把这条链路做成可验证、可追溯、按阶段确认的 Skill 工作流。

## 仓库中的 Skill

| Skill | 版本 | 定位 | 主要入口 |
|---|---|---|---|
| `skills/jlc-product-engineer/` | 1.4.0 | **完整产品工程 Skill（推荐）**：阶段门禁的完整流程 + “短桩 + 标签”干净走线/标签引擎 | `scripts/pke.js`、`scripts/render-blockdiagram.js`、`scripts/interface-map.js` |
| `skills/jlc-pcb-route/` | 1.0.0 | **两点 PCB 布线 Skill**：两点关系 → 短 escape / 45° 扇出 → chamfered 长竖/长横+短 45° 倒角 / waypoints 自动倒角 → 必要时焊盘出口 via；校验、报告与审核/EDA 风格渲染 | `scripts/route.js` |
| `skills/jlc-schematic/` | 1.0.0 | **轻量标准原理图 Skill**：只做通用标准原理图绘制 | `scripts/schematic.js` |

## 最短使用方式：许愿一块

在已安装并启用本仓库 Skill 的 Agent 对话中，直接说：

```text
许愿一块 ESP32-S3 灯板。
```

`jlc-product-engineer` 会把它当作完整产品工程请求，从需求澄清开始推进，不需要再写技能名或“从需求开始”。

## 干净走线 + 干净标签

针对 AI 原理图常见问题，完整产品工程 Skill 默认采用以下画法：

- **端口**：紧贴引脚外侧，直线短桩（默认 75，≤120）；导线不带可见标签，由端口承担名字。
- **2 脚短网络**：最短直线/L 线直连。
- **多脚信号网络**：相邻同网脚短 tie；其余每脚短 stub + 同名标签。
- **电源网络**：每页至少 1 个电源符号，其余 stub 用同名标签；只有明确选择 `busNets` 的电源网络才走物理总线。
- **标签**：同网多标签允许分散摆放，禁止同坐标堆叠、文字重叠、压器件、压位号/值文字或压端口名字；纯标签采用保守标签框（16 高）并硬性不重叠，10 单位引脚间距也不叠字。

| 旧画法（端口 U 形远路、标签叠放、长线多红点） | 新画法（端口贴脚直连、短桩 + 标签） |
| --- | --- |
| ![旧画法示例](skills/jlc-product-engineer/examples/clean-mcu/before/3_MCU-old.png) | ![新画法示例](skills/jlc-product-engineer/examples/clean-mcu/3_MCU.png) |

规则和客户端实测行为见 [`skills/jlc-product-engineer/references/clean-wiring-and-labels.md`](skills/jlc-product-engineer/references/clean-wiring-and-labels.md)。

## 当前进度

| 能力 | 状态 | 位置与说明 |
|---|---|---|
| 完整产品工程工作流与阶段门禁 | 已实现为 Skill 流程 | `skills/jlc-product-engineer/SKILL.md`：需求确认、团队协作确认、选型、系统框图、详细工程、验证与增量改版 |
| 需求 / 选型 / 协作账本与模板 | 已实现 | `skills/jlc-product-engineer/schemas/`、`templates/`、`references/team-collaboration.md` |
| 普通阻容选型策略 | 已实现为选型规则 | 选型前先问用户普通 R/C 默认封装，普通阻容统一复用各自封装并按需改值；采样/分流电阻、功率/安规等关键件按原设计/关键参数确认；见 `skills/jlc-product-engineer/references/passive-selection.md` |
| 官方 CLI 教程与坐标参考 | 已收录 | `docs/official/easyeda-cli/`：官方 CLI for AI 原文 + 中文精简版；引脚/焊盘坐标用真实几何 API（如 `getGeometry()`），以本机 `--help` / `doc` 为准 |
| 干净走线 + 短桩/标签 + 成品标签审计 | 已实现 | `scripts/pke.js` 的 `wire / clean / audit`；保守标签框 + 硬性不重叠，纯标签在 10 单位引脚间距也不叠字；`examples/clean-mcu/`、`examples/esp32s3-led-clean/` |
| 系统框图渲染与原生合并 | 已实现 | `scripts/render-blockdiagram.js`：A3 可编辑图形；`--merge --into`、`pke merge-block`、`pke build --merge-block` 把框图页作为第 1 页并入原理图/PCB 工程；`pke build --force` 保留额外页 |
| PCB 两点布线（chamfered / 45° 扇出 / waypoint / via） | 已实现 | `skills/jlc-pcb-route/`：`route.js relation/run/pair/verify` + `report.json` + `routed.json` + 审核/EDA 渲染；327 项离线测试；整板 29 路信号案例 |
| GND 铺铜脚本与客户端 DRC 规则调优 | 已实现（脚本） | 整板案例 `plan/finalize-board.js`：三块搭接大面积 GND 铺铜、直连/散热 via 规则；铺铜与 DRC 以 EasyEDA 客户端为准 |
| 通用标准原理图（轻量技能） | 已实现 | `skills/jlc-schematic/`：功能块外框、真实符号/引脚/参数、电源符号、端口、导线、网络名与 A4 标题栏 |
| 接口映射、SHORT 短接、遮挡/压字后处理 | 已实现（兼容旧工程） | `scripts/interface-map.js`、`scripts/lib/project-postprocess.js`、`scripts/net-tie-preload.cjs` |
| 真实 `.eprj3` 工程构建与客户端校验 | 复用外部工具链 | 调用已安装的 `easyeda-eprj3`；真实工程/PCB/制造与客户端检查需要嘉立创 EDA 专业版环境 |
| PCB 布局布线、BOM、Gerber/STEP 等制造文件 | 信号布线已实现为 `jlc-pcb-route`；GND 铺铜/DRC/制造导出复用客户端与外部工具链，整板案例已产出制造文件 | `skills/jlc-pcb-route/`、`docs/case-esp32s3-led/`、`skills/jlc-pcb-route/examples/esp32s3-led-board/pcb/` |
| AI 纠错闭环 | 部分 | 已有规则检查、构建后处理、标签审计、阶段门禁与增量改版约束；跨阶段自动纠错闭环尚未完成 |
| 测试 | 已实现 | 完整产品工程 20 项、轻量原理图 8 项、PCB 布线 327 项；覆盖原生框图合并/页面保留、纯标签防重叠、chamfer/45°/via/waypoint/真实板 29 路，可离线复现 |

## 仓库结构

```text
AIPCB/
├── README.md
├── LICENSE
├── .gitignore
├── docs/
│   ├── acceptance.md
│   ├── case-esp32s3-led/      # 整板案例文档/截图/验证（工程在 projects/）
│   └── official/
│       └── easyeda-cli/       # 官方 CLI 教程（坐标/Source API，AI/工程师参考）
├── projects/                  # 可打开的 EDA 工程（放在最外层，便于直接打开/验证）
│   ├── esp32s3-led/           # 最终 ESP32-S3 板：SYSTEM + 5 页原理图 + PCB 同工程
│   ├── esp32s3-led-block/     # ESP32-S3 系统框图（中间产物）
│   ├── esp32c3-min/           # ESP32-C3 最小系统：SYSTEM + 原理图（旧规则历史案例）
│   └── esp32c3-min-block/     # ESP32-C3 系统框图（中间产物）
└── skills/
    ├── jlc-product-engineer/      # 完整产品工程 + 干净走线/标签引擎
    ├── jlc-pcb-route/             # 两点 PCB 布线（chamfered/45° 扇出/waypoint/via）
    └── jlc-schematic/             # 轻量通用标准原理图技能
```

## 环境要求

- Node.js 18 或更高版本（已验证环境为 Node.js v24.21.0）；
- 已有 `easyeda-eprj3`（默认 `~/.dsh/skills/easyeda-eprj3`，也可用 `--eprj3 <dir>` 或环境变量 `JLC_EPRJ3_SKILL` 指定）；
- 官方 CLI 教程与坐标 API 参考：[`docs/official/easyeda-cli/README.md`](docs/official/easyeda-cli/README.md)（CLI 由嘉立创EDA专业版客户端内置，本仓库只收录教程，不分发可执行文件）；
- 完整产品工程的 20 项自动测试使用内置 RES 示意设计与本地工程副本；轻量 `jlc-schematic` 的 8 项测试与 PCB 布线的 327 项测试同样离线（渲染可选 Python + Pillow）；
- 运行示例工程（含系统库 `ic` 器件）的 `wire` / `check` / `build` / `fix-nc`，或进行真实工程构建、客户端复核、网表检查、截图时，需要启动嘉立创 EDA 专业版（CLI 4.1.94+；已验证 4.1.128）；
- 离线测试不需要 `npm install`；
- 当前离线测试在 Windows 环境验证，其他操作系统尚未验证。

## 安装步骤

1. 安装 Node.js 18 或更高版本，并确认：

   ```bash
   node --version
   ```

2. 获取仓库（Git 克隆或下载 ZIP 解压）：

   ```bash
   git clone https://github.com/89745123/AIPCB.git
   cd AIPCB
   ```

3. 离线测试不需要安装 npm 依赖，也不需要编译。
4. 端到端运行前，按 `easyeda-eprj3` 的说明安装该技能，并启动嘉立创 EDA 专业版；如需直接使用官方 CLI/Source API，可按[官方 CLI 教程](docs/official/easyeda-cli/README.md)及官方 `easyeda-cli` Skill 安装；若未在默认位置，可在运行时通过 `--eprj3 <目录>` 指定。
5. 把需要的 Skill 目录配置到 Agent 的 Skill 路径即可使用；完整工程建议从 `skills/jlc-product-engineer/` 进入，只需明确电路的标准原理图时使用 `skills/jlc-schematic/`。

## 官方 CLI 与坐标参考

嘉立创EDA专业版桌面客户端内置官方 CLI。本仓库收录了官方教程与中文精简版，方便 AI 与工程师查询真实引脚/焊盘几何、Source API、等待屏障和导出流程：

- [官方教程原文（英文）](docs/official/easyeda-cli/cli-for-ai.md)
- [中文精简版](docs/official/easyeda-cli/cli-for-ai.zh-CN.md)
- [阅读说明与坐标要点](docs/official/easyeda-cli/README.md)
- 官方 `easyeda-cli` Skill 仓库：<https://github.com/easyeda/easyeda-cli-skill>（Apache-2.0）

关键坐标口径：原理图单位为 10 mil、原点在左下、Y 向上、A4 为 1170 × 825；PCB 单位为 mil、`layerId 1` 为顶层、`11` 为板框层；引脚坐标必须用 `SCH_SourcePin.getGeometry()` 等真实几何 API 读取，不要手算。官方文档可能滞后，实际以本机 `--help`、`doc api`、`doc format` 为准；CLI 本体随桌面客户端安装，本仓库不分发可执行文件。

## 运行命令与复现说明

### 轻量原理图技能：离线测试（无需 EDA，可直接复现）

```bash
cd skills/jlc-schematic
node test/run.js
```

8 项规则测试逐项打印 `通过  <案例名>`，最后一行应为：

```text
全部通过：8 项
```

### 完整产品工程技能：离线测试（无需 EDA 客户端）

```bash
cd skills/jlc-product-engineer
node test/run.js
```

完整测试共 20 项，使用内置 RES 示意设计与本地工程副本；预期逐项打印 `ok - <案例名>` 并以如下内容结束：

```text
20 test(s) passed
```

### 干净走线示例的最小复现

在 `skills/jlc-product-engineer/` 目录执行（需要 EDA 客户端）：

```bash
node scripts/pke.js wire --design examples/clean-mcu/design.json --spec examples/clean-mcu/wiring.json
node scripts/pke.js build --design examples/clean-mcu/design.json --dir examples/clean-mcu/project --schematic-only --force
node scripts/pke.js clean --project examples/clean-mcu/project --spec examples/clean-mcu/label-anchors.json
node scripts/pke.js audit --project examples/clean-mcu/project
```

预期 `audit` 结束为 `audit: OK`（17 个打印标签、3 个端口、2 个电源符号、0 error）。5 页完整板的完整命令与已验证数据见 [`examples/esp32s3-led-clean/README.md`](skills/jlc-product-engineer/examples/esp32s3-led-clean/README.md)。

### 整板案例：框图 + 原理图 + PCB 同一工程

- 工程文件（最外层）：[`projects/esp32s3-led/clean-led.eprj3`](projects/esp32s3-led/clean-led.eprj3) — 同一 `.eprj3` 内含第 1 页 `SYSTEM` 框图、5 页新画法干净原理图（55 标签 0 重叠）、最终 PCB（95 tracks / 37 vias、三块搭接 GND 铺铜）；同目录另有 `design.json`/`design-final.json`/`diagram.json`（网表比对/框图规格），截图与验证在 `docs/case-esp32s3-led/`。
- 案例文档与验证：[`docs/case-esp32s3-led/`](docs/case-esp32s3-led/README.md) — `pke audit` OK、`netcheck` OK（127 pins ↔ 170 pads）、`build --force` 保留 SYSTEM 页；客户端 DRC 余 16 条封装类 Safe Spacing（No Connection/Netlist/Via Size/Physical=0）。
- 布线过程与制造文件：[`skills/jlc-pcb-route/examples/esp32s3-led-board/`](skills/jlc-pcb-route/examples/esp32s3-led-board/README.md) — 29 路信号（90°×2、45°×75、135°×1）、5V/3V3 干线、GND 铺铜脚本、Gerber 15 文件/BOM/CPL/2D-3D 截图/`drc.json`。客户端实拍见案例 `screenshots/`。
- 另一 AI 历史案例：[`projects/esp32c3-min/`](projects/esp32c3-min/README.md) — ESP32-C3 最小系统 2 页同工程（`SYSTEM` 框图 → `1_ESP32C3_MIN` 原理图）。**旧规则历史案例，不作为当前验证通过案例**：工程文件原样保留（未重跑 clean），当前规则 audit 有 10 条纯标签 `L-OVERLAP`，详见其 README；框图中间工程在 `projects/esp32c3-min-block/`；工程总表见 [`projects/README.md`](projects/README.md)。

### 轻量原理图示例：端到端 LDO（需要 EasyEDA 环境）

```bash
cd skills/jlc-schematic
node scripts/schematic.js --design examples/ldo-3v3/design.json --dir <工程目录>
```

技能文档记录的预期结果：

```text
器件 5 个；功能块/外框 1 个；网络 3 个；导线 19 段
validate：0 错误 / 0 警告
ERC：0 错误 / 0 警告（3 个网络）
lint：100/100（0 错误 / 0 警告）
客户端原理图检查：0 致命 / 0 错误 / 0 警告
页面：A4，带图框和标题栏
```

## 可运行的测试案例与预期结果

### A. 完整产品工程：20 项测试

在 `skills/jlc-product-engineer/` 目录执行 `node test/run.js`。预期每项打印 `ok - ...`，最后输出 `20 test(s) passed`。

| 编号 | 测试案例 | 预期结果 |
|---|---|---|
| A1 | `geometry resolves schematic parts and pins` | ok |
| A2 | `pre-polish design reports missing frame and duplicate net names` | ok |
| A3 | `polish encloses every part and keeps one clean label per chain` | ok |
| A4 | `wire detour threshold is enforced` | ok |
| A5 | `CLI help is available` | ok |
| A6 | `block diagram spec maps completely inside the A3 page` | ok |
| A7 | `block diagram renderer help is available` | ok |
| A8 | `interface-map label planning collapses shared-bus labels and clears the rail/GND` | ok |
| A9 | `interface-map groups preserve order and MCU example files are present` | ok |
| A10 | `postprocess CLI help is available` | ok |
| A11 | `generic label rules work on arbitrary nets and collapse duplicated bus labels` | ok |
| A12 | `interface-map helper is board-agnostic and adds buses/direct rows` | ok |
| A13 | `interface-map CLI accepts a generic map template` | ok |
| A14 | `team-collaboration gate assets and workflow step are present` | ok |
| A15 | `uniqueWireLength counts retraced segments once; bends are counted` | ok |
| A16 | `clean wiring: port stubs adjacent, same-net labels, W002/W003` | ok |
| A17 | `build -> audit catches PORT-ORIENT; clean passes; stacked/overlapping labels are caught` | ok |
| A18 | `clean wiring docs, examples and contest topic are present` | ok |
| A19 | `pure labels: conservative box catches 10-unit stacking; clean spreads them without overlap` | ok |
| A20 | `native block-diagram merge: --merge/--into makes SYSTEM page first, idempotent; build preservation restores it` | ok |

### B. 轻量原理图技能：8 项离线测试

在 `skills/jlc-schematic/` 目录执行 `node test/run.js`。预期每项打印 `通过  <案例名>`，最后输出 `全部通过：8 项`。

| 编号 | 测试案例 | 预期结果 |
|---|---|---|
| B1 | `功能框自动包围所有器件，且设计检查通过` | 通过 |
| B2 | `缺少功能块或缺少外框会报错（F000/F001）` | 通过 |
| B3 | `未归入任何功能块的器件会报错（F003）` | 通过 |
| B4 | `同一网络重复显示名字会报错（L001）` | 通过 |
| B5 | `明显绕远的导线会报错（W001）` | 通过 |
| B6 | `多个功能块共享网络时，外框不会互相撑大` | 通过 |
| B7 | `路径长度与中点计算正确` | 通过 |
| B8 | `唯一入口的帮助信息可用` | 通过 |

### C. PCB 布线技能：327 项离线测试

在 `skills/jlc-pcb-route/` 目录执行 `node tests/run.js`。预期逐项打印 `ok - ...`，最后输出 `327 passed, 0 failed`。覆盖：几何/两点关系、chamfer 模板与倒角、waypoints、45° 扇出、旧 diagonal 风格、via/网络预算、高速 detour、escape、校验反例、真实板 29 路信号、pair-cases 与 CLI。

```text
===== 327 passed, 0 failed =====
```

仓库同时包含 20 项完整工程测试、8 项轻量离线测试和 327 项 PCB 布线离线测试，超过“至少 3 个可运行测试案例”的要求。

## 目标验收表

完整表见 [docs/acceptance.md](docs/acceptance.md)。摘要：

| 立项目标 | 当前验收结果 | 证据 |
|---|---|---|
| 完整产品工程工作流与阶段门禁 | 已实现为 Skill 流程；真实构建/PCB/制造依赖外部工具链 | `jlc-product-engineer/SKILL.md` |
| 普通阻容默认封装策略 | 已实现为选型规则；采样/分流电阻等关键件不套用默认封装 | `skills/jlc-product-engineer/references/passive-selection.md` |
| 干净走线、标签审计与系统框图原生合并 | 已实现 | 20 项测试、`examples/clean-mcu/`、`examples/esp32s3-led-clean/`、`scripts/lib/blockdiagram-merge.js` |
| PCB 两点布线（chamfered/45°/waypoint/via）与整板案例 | 已实现 | `skills/jlc-pcb-route/`（327 项测试）、`docs/case-esp32s3-led/` |
| 通用标准原理图（轻量技能） | 已实现 | 8 项离线测试、LDO 示例 |
| 至少 3 个可运行测试案例 | 满足：完整工程 20 项；轻量原理图 8 项；PCB 布线 327 项 | 各 `run.js` 与上文预期结果 |
| PCB 布局布线、BOM、制造文件 | PCB 布线/GND 铺铜/规则已有 Skill 与脚本；BOM/Gerber/STEP 导出与客户端 DRC 仍复用外部 EDA 工具链，另提供整板案例导出文件 | `jlc-pcb-route/`、`docs/case-esp32s3-led/` |
| 官方 CLI 教程与坐标参考 | 已收录官方教程与中文精简版；CLI 本体由客户端提供 | `docs/official/easyeda-cli/` |

## 当前限制

- PCB 信号布线已实现为 `jlc-pcb-route`（两点/计划驱动，不是全自动 A* 布线器）；GND 铺铜、规则调优与 DRC 依赖 EasyEDA 客户端/API，BOM/CPL/Gerber/STEP 导出仍复用外部 `easyeda-eprj3` / `easyeda-cli` 工具链与客户端。整板案例的 16 条客户端 DRC 为 U1 官方封装散热 via 与 J1 槽孔区域的局部 Safe Spacing（网表/连通为 0）；天线侧向净空、AMS1117 散热、5V 峰值等工程风险需在下一版/投板前处理。
- 需求确认、团队协作与选型通过 Skill 流程、账本模板和 Agent 交互完成；仓库没有独立的需求解析 UI 或自动多 Agent 调度器。
- 标签 + 短桩画法会产生 **L010**（stub 端点悬空，warning）；门禁要求 lint 0 error，但必须如实报告 L010 数量，不能宣称 0 warnings。
- 单页样例中只在一页出现的端口会产生客户端 `SHOWDANDLING $1N*` warning；多页成对端口的完整板为 0 warnings。
- 客户端自动 NC 会漏掉部分输出型引脚；需要按实际项目使用 `pke fix-nc` 补齐后重新跑 DRC。
- 旧 `SHORT` 接口映射仍需两阶段构建和后处理，最终以客户端 DRC/网表为准。
- 本地检查不能替代客户端 DRC、铺铜、叠层/阻抗、SI/PI、3D 装配与生产公差验证；未执行的检查必须如实说明。
- AI 生成的器件、引脚连接和网络命名需要工程师复核；本工具不能替代电气安全与可制造性评审。
- 当前离线测试在 Windows 环境验证，其他操作系统尚未验证。

## 开发记录

项目按真实开发进度持续提交，提交历史见 [GitHub Commits](https://github.com/89745123/AIPCB/commits/main)。新增阶段、修复问题和补充文档按功能分别提交。

## 演示视频发布简介

录制演示视频时，请在发布话题或简介中完整保留以下参赛话题：

#嘉立创EDA AI生态热身赛

可直接使用下面这句简介：

> 用 AI 在嘉立创EDA专业版完成从需求到标准原理图/PCB 的完整流程：功能块加框、真实器件、短桩+标签干净走线、选型/框图/接口映射/审计与团队协作，并在每一步如实校验。 #嘉立创EDA AI生态热身赛

## 许可证

本项目采用 [MIT License](LICENSE)。`docs/official/easyeda-cli/` 收录的 EasyEDA/嘉立创EDA 官方教程版权归其原作者所有；官方 `easyeda-cli` Skill 为 Apache-2.0，使用时遵循其各自许可。

## 参赛话题

#嘉立创EDA AI生态热身赛
