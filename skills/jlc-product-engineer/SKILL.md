---
name: jlc-product-engineer
description: 面向嘉立创EDA专业版（EasyEDA Pro）的完整硬件产品工程 Skill：按阶段门禁完成需求澄清、团队协作确认、器件选型、系统框图、详细原理图、PCB、BOM/制造文件和增量改版；原理图默认使用「短桩 + 标签」干净走线（端口贴脚直连、短 tie/stub、同网多标签分散不叠放、电源符号、可选总线），支持标签审计、SHORT 接口映射、遮挡调整与客户端复核。Use when the user asks to plan or build a complete JLCEDA/EasyEDA Pro hardware project, create or revise an .eprj3 schematic/project, select parts, draw a system block diagram, coordinate a team, or complains about long/U-shaped wires, too many wires or junction dots, stacked/overlapping/duplicate net labels, missing block frames, SHORT net-tie interface maps, label occlusion, or incremental revisions. 当用户说「许愿一块…」时，也使用本技能，从需求澄清开始走完整产品工程流程。
---

# 嘉立创产品工程师（完整工程 Skill）

本 skill 把嘉立创EDA专业版 `.eprj3` 产品工程做成有**顺序门禁**的流程：需求未确认不选型，选型未确认不画框图，框图未确认不进入详细原理图，验证未通过不交付。它复用环境中已安装的 `easyeda-eprj3`、`easyeda-cli` 工具链；需求/选型账本、版式规则、干净走线、框图渲染和检查由本 skill 本地代码负责。

当用户说「许愿一块…」时，视为发起完整产品工程请求：从阶段 0 的需求澄清开始，不跳过阶段门禁。

> 官方 CLI / Source API 与坐标参考见仓库 [`docs/official/easyeda-cli/README.md`](../../docs/official/easyeda-cli/README.md)（官方教程原文 + 中文精简版）；直接驱动 EDA CLI 时也参考环境中已安装的官方 `easyeda-cli` 技能。读取真实引脚/焊盘几何或查询设计格式前先读它；引脚坐标以 `SCH_SourcePin.getGeometry()` 等真实几何 API 为准，不手算，实际行为以本机客户端 `--help` / `doc` 输出为准。

原理图默认使用 **“短桩 + 标签”**：

- 端口紧贴引脚外侧，用直线短桩连接，导线不再重复命名；
- 两脚短网络直接连接；多脚信号网络用短 tie/stub + 同名标签；
- 同网多个标签允许分散在各自短桩上，但禁止同坐标堆叠、文字重叠、压器件/压位号值文字/压端口名字；
- 电源网络每页至少 1 个电源符号，其余 stub 使用同名标签；只有明确选择 `busNets` 的电源网络才走物理总线。

本 skill 的源码在当前技能目录，只读取本地源码与用户指定的工作目录。未经用户明确允许，不写入其他目录，不自动修改已安装的 `~/.dsh/skills/*`。

## 强制工作流（逐阶段确认）

### 阶段 0：先问清楚需求（必须先做）

在选型、布局、建工程之前，必须先向用户提问并得到明确回答。可以把问题分两轮问，但不得在需求含糊时自行假设后开画。至少确认：

1. **产品功能与使用场景**：一句话构想、功能/性能目标、交互方式、待机/功耗、音频/显示/通信等关键功能。
2. **供电与接口**：输入电源（USB-C/电池/适配器）、电压电流、充电与电源路径、需要哪些接口及各自用途。
3. **机械/结构约束**：板框尺寸、安装孔、接口位置、按键/屏幕/麦克风/扬声器位置、连接器朝向、锁定位置、外壳限制。
4. **成本/数量/供应**：目标数量、单位成本上限、必须国产/指定品牌、是否必须上 PCBA。
5. **制造与工艺**：层数、板厚、线宽/间距/过孔能力、阻抗/差分要求、是否需要贴片。
6. **交付范围与门禁**：只要系统框图？还是原理图、PCB、BOM、Gerber、STEP、网表、装配图全要；每个阶段是否需要用户确认后继续。
7. **已有资产与不可改动项**：已有 `.eprj3` 工程、已锁定器件/板框/网络/布局、参考图、必须保留的接口，以及哪些内容不得修改。

把确认后的需求写入 `product.json`（按 `schemas/product.schema.json`），包含 `project`、`requirements`、`metrics` 和 `constraints`（`collaboration` 在阶段 0.5 写入）。未确认的需求标记为待确认，不要伪造验收指标或锁定约束。

阶段门禁：**需求经用户确认后进入阶段 0.5；团队协作方式确认后进入阶段 1。** 即使用户先要“一张框图”，也至少确认要画哪些模块、名称、接口和电源关系。

### 阶段 0.5：团队协作确认与分工（必须先询问）

需求确认后、进入选型前，**必须询问用户是否开启团队协作**，告诉他协作可以提高效率准确率，并等待用户明确选择；不得默认开启，也不得把“未回复”当作同意。建议话术与完整流程见 `references/team-collaboration.md`：

```text
需求已确认。开始选型/实现前，请确认：是否开启团队协作（多 agent / 多人并行）？
如开启，请选择模式（agent-team / human-team / mixed），并确认或调整分工：
角色（可按项目合并）、各角色负责人、工作包/依赖、写入范围、验收与集成/验证负责人。
```

- **用户明确同意**：先给出角色与工作包分工方案（owner、`writeScopes`、`dependsOn`、`acceptance`、集成负责人、验证负责人），经用户确认后才开始并行工作；把结论写入 `product.json` 的 `collaboration`（schema 见 `schemas/product.schema.json`，格式示例见 `templates/collaboration.example.json` 与 `templates/product.example.json`）。
- **拒绝或未同意**：记录 `collaboration.enabled=false`、`mode:"single"`，按单人流程继续；不要反复追问。
- **团队执行纪律**：共享文件同一时刻只有一个写入者；工作包按依赖顺序推进；多 agent 时使用共享任务板记录 owner、写入范围、依赖；集成负责人必须复核合并后的真实文件与验证结果；验证尽量独立于实现；成员同样必须遵守阶段门禁、用户确认与受保护目录限制；阻塞/冲突及时上报，不得伪造验证结果。
- **不强制组队**：小项目可合并角色或保持单人；如分工没有实际收益，建议用户不启用。
- **阶段门禁**：开启团队时，分工方案经用户确认后才开始并行执行；关闭时直接进入阶段 1。

### 阶段 1：器件选型

需求确认后，再选择关键器件与接口方案。选型必须基于真实库数据或器件资料，不得凭记忆编造引脚：

**普通阻容封装先问用户（强制）**：如果用户尚未给出普通电阻/电容的封装，选型前必须先问用户希望统一使用的封装（默认推荐 R/C 共用一个，也可由用户明确分别指定 R/C，例如 0603 / 0402 / 0805）；**用户只给一个封装时，普通电阻和普通电容都使用该封装**；确认后普通阻容只按电路需要改数值/精度/耐压等，不得逐颗自由换封装。**采样/分流电阻（current-sense）、功率电阻、安规/高压电容、精度/温漂/ESR 敏感等关键件不套用该默认封装**，仍按原设计或关键参数要求选型并注明原因；若指定封装无法满足耐压/功率/精度，先向用户报告，不得静默换封装。将用户确认结果写入 `product.json` 的 `passivePackagePolicy`，完整规则与示例见 [`references/passive-selection.md`](references/passive-selection.md)。

- 用已安装的 `easyeda-eprj3` 工具链查询系统库：`node scripts/eda.js search --q "<型号>"`、`--lcsc <Cxxxx>`、`node scripts/eda.js pins --lcsc <Cxxxx>` 核对引脚/封装；系统库器件在 `design.json` 中用 `"ic"`（可选 `"lcsc"`）引用，严禁手写真实芯片引脚冒充官方符号。
- 给每个功能块选定主器件，记录 LCSC 编号、封装、关键参数、成本、替代料及未选原因，写入 `product.json` 的 `selection` 数组；同时写清选型依据与对应需求编号。
- 选型时同时确认电源树、接口电平和外设地址/总线冲突，必要时用本地计算或规格书证据补充指标（`metrics` 中的计算检查）。
- 阶段门禁：**普通阻容封装策略和关键选型经用户确认后才进入阶段 2。** 若用户改变选型，返回源头同步需求与框图，不要只改一个型号。

### 阶段 2：仿照参考图画系统框图（架构先行）

 **架构必须先行**在详细原理图之前，先输出一张和参考图同风格的系统框图页面，用来确认模块划分、电源树、总线/信号去向和外部接口。使用本地框图链路：
 **不强制系统框图**小项目可询问用户；使用或不使用系统框图。要告诉用户系统框图可以方便理解，不要反复追问。
 **强制合并**系统框图要和原理图强制合并不要分为两个工程，且系统框图排原理图第一张
```bash
node scripts/render-blockdiagram.js --spec <diagram.json> \
  --dir <project> --force
```
 确认后原生合并（推荐；不需要本地临时脚本；框图页作为第 1 页）：
```bash
# 方式 A：渲染 + 合并一步完成（不给 --dir 时中间框图工程用临时目录并在合并后清理）
node scripts/render-blockdiagram.js --spec <diagram.json> \
  --merge --into <原理图/PCB 工程目录> --sheet SYSTEM --zindex 0.5
# 方式 B：已有独立框图工程时，原生合并进目标工程（幂等，可重复执行）
node scripts/pke.js merge-block --project <原理图/PCB 工程目录> \
  --block <框图工程目录> --sheet SYSTEM --zindex 0.5
# 方式 C：构建时直接合并（构建完成后合并；之后 build --force 会保留该页）
node scripts/pke.js build --design design.json --dir <工程目录> --force \
  --merge-block <框图工程目录> --block-sheet SYSTEM
```

- 规格（`blockdiagram-spec/v1`，示例见 `examples/esp32s3-audio-block/diagram.json`）用像素坐标记录外框、块、黑/红连线、开口 chevron 箭头、图标和文字；渲染器统一缩放并居中到 A3 原理图页。
- 输出是**原理图页上的原生可编辑图形**（RECT/POLY/CIRCLE/ARC/TEXT），不是位图，也不是电气网表；不要复制参考图像本身。
- 合并会改写复制页的 owner/client/schematic 引用与 `SCH_PAGE` zIndex、更新目标 `.eprj3` manifest；同名页幂等替换，不重复；目标工程可以同时含原理图页与 PCB（框图、原理图、PCB 在同一工程，框图排第 1 页）。
- 绘制顺序固定为：虚线外框 → 模块框 → 连线 → 箭头 → 图标/符号 → 文字。
- 参考图与文字冲突时以参考图为准并标明差异（例如参考图上的 `1.85 inch` 不要擅自改成 `1.65 inch`）。
- 框图中的红/黑线色、箭头方向、接口文字和电源分支必须与确认过的需求/选型对应。
- 阶段门禁：**框图经用户确认后才进入阶段 3。** 修改架构时先更新规格、重新渲染并重新确认，不要绕过框图直接进入详细原理图。

### 阶段 3：详细原理图与完整工程

框图确认后，按需求、选型和框图实现真实的 `.eprj3` 工程（不实现 PCB 时明确只交原理图）：

1. 写 `design.json`：使用真实符号/引脚、真实网络、电源符号/端口和显式几何，描述原理图与（如要求）PCB；用 `build.js --geometry` 核对引脚坐标与地/电源方向。
2. 用本 skill 的干净走线/标签工作流收口版式（**默认：短桩 + 标签**，规则见 `references/clean-wiring-and-labels.md`）：
   - `node scripts/pke.js wire --design design.json --spec wiring.json`：贴脚端口直连、2 脚短网络直连、相邻同网脚短 tie、其余引脚短 stub + 标签；电源网络每页至少 1 个电源符号、其余 stub 同名标签；`busNets` 可显式让某个电源网络走物理总线。`wiring.json` 字段见参考文档。
   - `node scripts/pke.js build --design design.json --dir <project> --schematic-only --force`：polish + check + `easyeda-eprj3` 构建；按需补模块框，并检查 `W001/W002/W003`。**`--force` 重建前会快照工程中不属于 design 的额外页（如已合并的 SYSTEM 框图），构建后自动恢复到最前面**（`--no-preserve-pages` 关闭）；也可用 `--merge-block <框图工程>` 在构建后立即合并。
   - `node scripts/pke.js fix-nc --project <project> --refs D8.2`：客户端自动 NC 漏掉输出型引脚时补 `noConnected`（按实际项目需要）。
   - `node scripts/pke.js clean --project <project> --spec label-anchors.json`：构建后按成品真实几何自动放置每条链的标签（同网多标签各就各位），修正 `PORT_IN/OUT` 朝向与名字侧；使用保守标签框（16 高）与硬性不重叠选择，**纯标签在 10 单位引脚间距上也不会叠字**。
   - `node scripts/pke.js audit --project <project>`：检查标签堆叠、重叠（保守标签框）、压器件、压位号值文字、压端口名字、端口朝向与短桩；必须 0 error。
   - `node scripts/pke.js final --design design.json`：生成带显式 NC 的 `design-final.json`，供 ERC / netlist audit 使用。
   - `node scripts/pke.js postprocess` 与 `interface-map` 保留用于兼容旧工程；新设计不要用“同名标签叠到同一坐标”的旧风格。
3. 规则：器件在功能块框内；端口紧贴引脚、单段直线短接且不在导线上重复命名；导线短而直接、正交且端点精确落在引脚；多脚信号网/电源网使用短 stub + 标签（或电源符号）；同网多标签禁止同坐标堆叠/文字重叠；不要为“每网一条物理链”把 EN/BOOT/电源拉成跨页长线；地网络用 `kind: "down"` 标准地符号；不得用 `--allow-*` 把有错误的工程伪装成完成。
4. 需要完整工程时，继续实现 PCB、BOM、Gerber、钻孔/PnP、STEP、网表/装配图等交付物。复用 `easyeda-eprj3` 的 `build.js`、客户端 `invoke`/`doc` 能力与 `easyeda-cli` 文档；先确认板框、层数、线宽/间距/阻抗、禁止区和制造能力，再作布局布线。任何本地检查通过不等于客户端已通过；按阶段跑 ERC、lint、netcheck、DRC、客户端 DRC/网表/渲染复核。
5. 交付前核对：`validate 0 errors 0 warnings`、ERC、意图/极性检查、原理图↔PCB 网表、本地 DRC 和报告的已知限制；BOM/制造文件必须实际存在、可打开并和设计一致。
6. 阶段门禁：**用户确认原理图/交付物后才算当前阶段完成。** 未执行的检查要如实写明，禁止声称已验证。

### 阶段 3 补充：短接标识接口映射与遮挡/压字调整（旧风格兼容）

以下规则用于兼容已有的 SHORT 接口映射工程，适用于任意板子和网络名：

1. **网络分层**：引脚侧保持 `sourceNet`；功能网络（`PWR_EN`、`SENSOR_SCL`、`LCD_TE` 等）是独立的 `targetNet` 端口；每行用一个 EasyEDA 内置 `SHORT` 特殊符号把两侧短接。不要把源网络直接改名，也不要用普通端口代替短接。
2. **任意接口表**：用 `scripts/lib/interface-map.js` 或 CLI `scripts/interface-map.js`，传入 `groups[].rows[] = { sourceNet, targetNet, tied? }`，得到 `parts/place/wires/ports/rows`；重复的 `sourceNet` 自动生成组内竖线总线，`tied:false` 直接暴露同名端口。用 `templates/interface-map.example.json` 起步。
3. **两阶段构建**：`easyeda-eprj3` 的构建器不直接接受内置 `SHORT`；先以两脚 raw 菱形占位（默认 `NT1..`），构建前执行 `node --require scripts/net-tie-preload.cjs <easyeda-eprj3>/scripts/build.js ...`；占位阶段可用 `--allow-sch-drc`（暂态 `MISSFOOTPRINT`）。随后执行 `pke postprocess`（`placeholderPattern`）换成内置 `SHORT`；**最终客户端 DRC 必须重跑至 0 fatal / 0 error**，不要保留占位符或把占位阶段的报告当作最终结果。最终 ERC 用去掉临时 NT 的设计视图（如 `design-final.json`），并按网表核对 flags/引脚/NC。
4. **遮挡/压字调整（旧风格）**：没有电源/端口符号的网络，PNG 即使 `valueVisible=false` 仍可能绘制 NET 名称；不要额外加同名 TEXT，直接移动真实 NET ATTR 的 `x/y/rotation`。端口/电源网络的隐藏标签由符号代替，不要搬到图上；GND 等可隐藏。旧工程可用 `labelLayout` 规则移动/隐藏/合并重叠标签；新设计默认改用 `wire + clean + audit`，不再把同名标签叠到同一坐标。处理完必须重新渲染并目检；L010 短引线端点悬空是已知 warning，要如实报告，不得宣称 0 warnings。完整规则、spec 字段与实测数据见 `references/interface-map-and-occlusion.md`。

### 阶段 4：保留锁定约束的增量改版

用户追加或变更需求时：

- 先在 `product.json` 中记录变更与受影响需求/指标/约束；需要结构化变更单时按 `schemas/change.schema.json` 写 `changes/CR-xxx.json`。
- 列出已锁定约束（板框、连接器位置、关键器件、网络、不可改焊盘等），保留未授权变更的器件、板框、布线和铜箔；能在原工程上做记录级局部编辑就不要重建整板。
- 普通阻容封装策略只适用于未锁定的普通阻容；采样/分流电阻、功率电阻、安规/高压电容等关键件沿用原设计/原封装，未获用户明确确认不得因为“统一封装”而替换。
- 受影响模块重新选型/重画框图，未受影响模块保持不动；改完重新跑本阶段全部相关检查（电气规则、可制造性、受影响指标），并对照基线确认锁定项没有变化。
- 团队协作模式下，先更新 `product.json` 的 `collaboration.workPackages/roles`（新增/关闭受影响的包、调整 owner/依赖/写入范围），再让用户确认受影响分工；成员变化或关闭团队时同步更新并结清未完成/未验证内容。
- 只有用户明确批准后，才把新版本或新内容写入指定发布位置或用户指定的其他目录；默认先在普通工作目录产出供审阅的版本。

## 当前本地工具与文件

```text
scripts/pke.js                 # doctor / wire / polish / check / build / fix-nc / clean / audit / final / merge-block / postprocess
scripts/lib/sch.js             # 模块框、标签旗标整理、W001/W002/W003 与标签规则
scripts/lib/clean-wiring.js    # 标签风格走线规划：端口贴脚、短 tie/stub、电源符号、busNets
scripts/lib/clean-postprocess.js # 构建后：按成品几何自动放标签、端口朝向修正、标签审计
scripts/lib/blockdiagram-merge.js # 框图页原生合并 + build 前额外页快照/恢复
scripts/client-fix-nc.js       # 客户端 API 补 NC（fix-nc 使用）
scripts/lib/interface-map.js   # 通用接口表：任意 sourceNet/targetNet/分组/几何 → 短接占位/端口/总线
scripts/interface-map.js       # 通用接口表 CLI（--spec map.json → fragment.json）
scripts/lib/project-postprocess.js # 构建后处理：SHORT 替换、标签遮挡调整、值/型号、分组框
scripts/net-tie-preload.cjs    # 两脚占位短接的构建 preload（去除隐藏位号带）
scripts/lib/eprj3.js           # 调用已安装 easyeda-eprj3 几何/构建
scripts/lib/sch-graphics.js    # 原理图页原生图形：矩形/折线/圆/弧/文字/箭头
scripts/render-blockdiagram.js # 参考框图规格 → 可编辑 A3 原理图页
                               # --merge --into <工程>：原生并入已有原理图/PCB 工程并排第 1 页
examples/esp32s3-audio-block/  # 系统框图规格示例
examples/esp32s3-audio-mcu/    # 短接接口映射/遮挡调整/两阶段构建示例（历史风格）
examples/esp32s3-led-clean/    # 干净走线/标签风格：5 页 ESP32-S3 LED 控制板（含前后对比/项目/验证）
examples/clean-mcu/            # 单页 MCU 对照示例（端口贴脚直连、SW tie、短桩+标签）
references/clean-wiring-and-labels.md # 新设计默认规则：短桩+标签、实测客户端行为、工具链
references/assets/             # 参考图（好/坏对照）
references/interface-map-and-occlusion.md # 短接标识与压字调整规则
references/team-collaboration.md # 阶段 0.5：团队协作询问、分工、执行纪律
references/passive-selection.md # 阶段 1：普通阻容默认封装询问、复用与关键件例外
schemas/product.schema.json    # 需求/指标/约束/选型账本
schemas/change.schema.json     # 增量变更单
templates/interface-map.example.json # 与具体项目无关的接口表模板
templates/collaboration.example.json # 开启团队协作时的分工/工作包示例
test/run.js                    # 规则、入口、框图、接口映射、干净走线与文档测试
```

常用命令：

```bash
node scripts/pke.js doctor
node scripts/pke.js wire --design design.json --spec wiring.json
node scripts/pke.js polish --design design.json
node scripts/pke.js check --design design.json --json
node scripts/pke.js build --design design.json --dir <project> --schematic-only --force
node scripts/pke.js fix-nc --project <project> --refs D8.2
node scripts/pke.js clean --project <project> --spec label-anchors.json
node scripts/pke.js audit --project <project>
node scripts/pke.js final --design design.json
node scripts/pke.js postprocess --project <project> --spec postprocess.json
node scripts/interface-map.js --spec templates/interface-map.example.json --out fragment.json
node scripts/render-blockdiagram.js --spec diagram.json --dir <project> --force
node test/run.js
```

## 版式细则（阶段 3 的原理图规则）

1. **器件必须在模块框内**：`sch.frames` 的键是 `blocks` 的 1-based 序号；块内器件的符号外框与引脚必须落在框内，未分配块的器件报 `F003`。
2. **走线要短且直接**：默认“短桩 + 标签”；两脚网络（含端口）绕远报 `W002`（超过曼哈顿距离 20）；多脚网络绕远报 `W001`（超过 `max(40, 0.5×MST)`）；1 引脚 + 1 端口必须单段直线且不超过 `--max-port-gap`（默认 120），否则 `W003`。不要用 U 形长线把端口绕到引脚。
3. **标签规范**：每个网络每页至少一个干净名字；有电源符号/端口的导线不再带可见标签；同网多标签允许但必须落在不同坐标、文字框不重叠、不压器件/位号值文字/端口名字；严禁把同名标签叠到同一坐标（`audit` 报 `L-STACK/L-OVERLAP/L-ONPART/L-TEXT/L-SYMOVERLAP`）。`L010` 悬空 stub 端点是标签风格的已知 warning，需如实报告。
4. **模块内分行**：先按信号流分区、紧凑排列，再连线；导线避免穿过无关符号体，端点必须精确到 `build.js --geometry` 的引脚坐标；`clean` 后重新渲染并目检。

## 检查码

| 代码 | 含义 |
| --- | --- |
| `F000` | 有器件但没有声明功能块 |
| `F001` | 块缺少有效的 `sch.frames` 外框 |
| `F002` | 器件超出所属模块框 |
| `F003` | 器件没有分配进任何模块 |
| `F004` | 器件被重复分配到多个模块 |
| `L001` | 名字符号同坐标叠放；或接触端口/电源符号的导线上仍带可见标签 |
| `L002` | 网络没有可见名字标记 |
| `L003` | 某条导线链既无可见标签也未接端口/电源符号（警告） |
| `W001` | 多脚网络绕远：导线长大于 `max(40, 0.5×MST)`（允许总线树开销） |
| `W002` | 两脚网络绕远：导线长大于曼哈顿距离 + 20 |
| `W003` | 端口未贴脚/非单段直线，或端口距引脚超过 `--max-port-gap`（默认 120） |
| `audit` | 成品级：`L-STACK/L-OVERLAP/L-ONPART/L-TEXT/L-SYMOVERLAP/PORT-ORIENT/PORT-STUB/PORT-WIRE` |

## 约束与声明

- 本 skill 的**完整工程**目标包含需求澄清、选型、系统框图、详细原理图、PCB、BOM/制造文件、验证和增量改版；任何阶段都不允许“跳步”或伪造验证结果。
- 本地检查能证明的是本 skill 规则与离线记录层面的结论；客户端 DRC、铺铜、叠层/阻抗、SI/PI、3D 装配、生产公差等必须用嘉立创EDA客户端或制造流程复核，不能把本地通过冒充投产通过。
- 需求、选型和锁定约束是源头；用户变更需求后要同步回账本、框图和工程，不要保留过期阶段产物。
- `pke clean` 可以重复执行，但每次 `clean` 后必须重新渲染、目检并对标签审计；不能用删除器件或网络来规避检查。
- 纯标签防重叠：`clean` 采用保守标签框（16 高 × 6.2×字符+8 宽）并硬性选择不重叠候选；`audit` 用同尺寸检查 `L-OVERLAP`；极密集处标签会被错开（沿/旁/端外），仍需目检客户端截图。
- 框图/原理图/PCB 必须同工程：原生 `render-blockdiagram --merge --into`、`pke merge-block`、`pke build --merge-block` 均可合并，框图页排第 1 页；`pke build --force` 会快照并恢复不属于 design 的额外页（`--no-preserve-pages` 关闭）。合并仅搬移/改写页面文件与 manifest，不改 PCB 铜与网表。
- 只有用户明确批准后，才允许把新版本或交付物写入当前技能目录之外的位置，或安装到用户技能目录。

## 测试

在技能根目录执行：

```bash
node test/run.js
```

完整测试包含 20 项，使用内置 RES 示意设计，不调用 EDA 客户端；逐项打印 `ok - <案例名>`，最后一行应为 `20 test(s) passed`。示例工程中的系统库器件、`wire` / `build`、客户端 DRC 和网表检查仍需要嘉立创 EDA 专业版环境；不能因为离线测试通过就把未执行的客户端检查写成已通过。
