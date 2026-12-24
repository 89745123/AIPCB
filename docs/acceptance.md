# AIPCB 目标验收表

- 验收对象：`main` 分支
- 仓库地址：<https://github.com/89745123/AIPCB>
- 对照版本：`jlc-product-engineer` v1.4.0；`jlc-pcb-route` v1.0.0；`jlc-schematic` v1.0.0
- 判定原则：只把已有代码、文档或可复现输出能够证明的内容标为“已实现”；依赖外部工具链完成的部分单独标注；路线图中的能力标为“未实现”或“规划中”。

## 验收环境

| 项目 | 环境与结果 |
|---|---|
| 轻量原理图测试 | Windows + Node.js v24.21.0；`jlc-schematic` 的 8 项离线测试全部通过 |
| 完整产品工程测试 | Windows + Node.js v24.21.0；`jlc-product-engineer` 的 20 项测试全部通过（规则/合并/标签测试可离线；示例构建与客户端步骤需 EDA 环境）；示例工程实测数据见[README.md](../README.md)和 `examples/*/verification.json` |
| PCB 布线测试 | Windows + Node.js v24.21.0；`jlc-pcb-route` 的 **327 项离线测试**全部通过（`node tests/run.js`）；整板案例见[case-esp32s3-led](case-esp32s3-led/README.md) |
| 完整工程 / 制造 | 流程见 `SKILL.md`；真实构建、PCB、BOM/制造与客户端复核复用外部 `easyeda-eprj3` / `easyeda-cli` 工具链和嘉立创 EDA 专业版 |
| 复现入口 | [README.md](../README.md) 的“安装步骤”“运行命令与复现说明” |

## A. 立项目标验收

| 编号 | 立项目标 | 验收标准 | 当前结果 | 证据或说明 |
|---|---|---|---|---|
| A1 | 自然语言驱动的许愿式流程 | 用户用自然语言描述需求，系统确认约束后进入后续设计阶段 | 已实现为 Skill 流程 | [`SKILL.md`](../skills/jlc-product-engineer/SKILL.md) 的需求确认与阶段门禁；由 Agent 读取并执行 |
| A2 | 团队协作确认与分工 | 需求确认后询问是否开启协作，确认角色、工作包和写入范围 | 已实现为 Skill 流程与模板 | [`references/team-collaboration.md`](../skills/jlc-product-engineer/references/team-collaboration.md)、[`templates/collaboration.example.json`](../skills/jlc-product-engineer/templates/collaboration.example.json) |
| A3 | 需求、选型与变更账本 | 需求、指标、约束、选型依据和变更可追溯 | 已实现（含普通阻容默认封装询问与关键件例外） | [`schemas/product.schema.json`](../skills/jlc-product-engineer/schemas/product.schema.json)、[`schemas/change.schema.json`](../skills/jlc-product-engineer/schemas/change.schema.json)、[`templates/product.example.json`](../skills/jlc-product-engineer/templates/product.example.json)、[`references/passive-selection.md`](../skills/jlc-product-engineer/references/passive-selection.md) |
| A4 | 系统框图 | 仿照参考图生成可编辑的系统框图页面，并与原理图/PCB 同一工程（第 1 页） | 已实现（含原生合并） | [`scripts/render-blockdiagram.js`](../skills/jlc-product-engineer/scripts/render-blockdiagram.js) 的 `--merge --into`、`pke.js merge-block`、`pke build --merge-block`（`--force` 保留额外页）；[`scripts/lib/blockdiagram-merge.js`](../skills/jlc-product-engineer/scripts/lib/blockdiagram-merge.js)、`examples/esp32s3-audio-block/` |
| A5 | 干净走线与干净标签 | 默认“短桩 + 标签”；端口贴脚直连、短 tie/stub、电源符号/标签、禁止标签堆叠与压字（含纯标签防重叠） | 已实现 | `pke.js wire / clean / audit`；保守标签框（16 高）+ 硬性不重叠；[`references/clean-wiring-and-labels.md`](../skills/jlc-product-engineer/references/clean-wiring-and-labels.md)；[`examples/clean-mcu/verification.json`](../skills/jlc-product-engineer/examples/clean-mcu/verification.json)、[`examples/esp32s3-led-clean/verification.json`](../skills/jlc-product-engineer/examples/esp32s3-led-clean/verification.json) |
| A6 | 真实工程构建、validate / ERC / lint 与客户端校验 | 生成 `.eprj3` 并执行电气、版式和客户端检查 | 复用外部工具链 | 调用已安装的 `easyeda-eprj3` 与嘉立创 EDA 专业版；官方 CLI 教程见[官方 CLI 参考](official/easyeda-cli/README.md)；本仓库不包含客户端或工具链源码 |
| A7 | 接口映射、SHORT 短接与旧风格遮挡调整 | 任意网络/分组的接口表、短接占位与后处理 | 已实现本地工具；最终需客户端复核 | [`scripts/interface-map.js`](../skills/jlc-product-engineer/scripts/interface-map.js)、[`scripts/lib/project-postprocess.js`](../skills/jlc-product-engineer/scripts/lib/project-postprocess.js) |
| A8 | PCB 布局布线、BOM 与制造文件 | 在 `.eprj3` 上完成布局布线并输出 BOM、Gerber、STEP 等 | PCB 信号布线已实现（`jlc-pcb-route`）；GND 铺铜/DRC/导出复用客户端与外部工具链，整板案例已产出 Gerber/BOM/CPL | [`skills/jlc-pcb-route/`](../skills/jlc-pcb-route/README.md)、[`projects/esp32s3-led/`](../projects/esp32s3-led/clean-led.eprj3)、[`docs/case-esp32s3-led/`](case-esp32s3-led/README.md)、[`examples/esp32s3-led-board/`](../skills/jlc-pcb-route/examples/esp32s3-led-board/README.md) |
| A9 | AI 纠错闭环 | 检查发现的问题能跨阶段回写并形成闭环 | 部分完成 | 已有规则检查、标签审计、构建后处理、阶段门禁与增量改版约束；跨阶段自动闭环未完成 |
| A10 | 保留锁定约束的增量改版 | 需求变更时保留未授权改动的器件、板框、布线和铜箔并重新检查 | 已实现为流程与变更账本 | `SKILL.md` 阶段 4、[`schemas/change.schema.json`](../skills/jlc-product-engineer/schemas/change.schema.json) |
| A11 | 通用标准原理图（轻量技能） | 功能块外框、真实符号/引脚/参数、规范连线、电源符号、端口、网络名、A4 图框与标题栏 | 已实现 | [`skills/jlc-schematic/SKILL.md`](../skills/jlc-schematic/SKILL.md)、8 项离线测试、[LDO 示例截图](../skills/jlc-schematic/examples/ldo-3v3/screenshot.png) |
| A12 | PCB 两点布线 Skill | 两点关系 → 短 escape/45° 扇出 → chamfered 长竖/长横+短 45° 倒角 / waypoints 自动倒角 → 必要时 via；可复核报告与渲染 | 已实现；整板案例验证（29 路信号、GND 铺铜、客户端 DRC 记录） | [`skills/jlc-pcb-route/`](../skills/jlc-pcb-route/README.md)、327 项测试、[整板案例](../skills/jlc-pcb-route/examples/esp32s3-led-board/README.md)、[同工程交付](case-esp32s3-led/README.md)、[工程文件](../projects/README.md) |

## B. 参赛交付要求

| 编号 | 要求 | 当前状态 | 证据或后续动作 |
|---|---|---|---|
| B1 | GitHub 公开仓库 | 满足 | 仓库为公开状态 |
| B2 | 中文 README | 满足 | [README.md](../README.md) |
| B3 | 目标验收表 | 满足 | 本文档 |
| B4 | 至少 3 个可运行测试案例，并写明安装、运行命令和预期结果 | 满足：完整产品工程 20 项；轻量原理图 8 项；PCB 布线 327 项 | [README.md](../README.md) 的测试案例表；各 Skill 的 `test/run.js` / `tests/run.js` |
| B5 | 复现说明 | 轻量 8 项、完整产品工程 20 项与 PCB 布线 327 项测试均可直接离线复现（构建/客户端步骤需 EDA 环境）；整板端到端 `wire`/`build`、客户端复核与制造相关步骤需要外部 EDA 环境 | [README.md](../README.md)；官方 CLI 教程与坐标说明见 [docs/official/easyeda-cli/](official/easyeda-cli/README.md)；本仓库不包含 `easyeda-eprj3` / `easyeda-cli` 源码 |
| B6 | 从项目启动起保留真实、连续的 Commit 或 PR 记录 | 持续维护中 | 见 <https://github.com/89745123/AIPCB/commits/main>；后续改动按功能拆分提交 |
| B7 | 项目演示视频及统一参赛话题 | 待录制 | 视频发布话题或简介须原样保留 `#嘉立创EDA AI生态热身赛`；README 已提供可直接使用的发布简介 |
| B8 | GitHub README 保留统一参赛话题 | 满足 | 根 [README.md](../README.md) 已原样保留 `#嘉立创EDA AI生态热身赛` |
| B9 | 开源许可证 | 满足 | [LICENSE](../LICENSE)，采用 MIT License |

## 结论

- 当前具备三个可安装 Skill 的交付：完整产品工程 `jlc-product-engineer`（阶段门禁、需求/选型/协作账本、普通阻容默认封装策略与关键件例外、系统框图、干净走线/标签与审计、旧 SHORT 接口映射、增量改版流程）、PCB 两点布线 `jlc-pcb-route`（chamfered / 45° 扇出 / waypoint / via）和轻量标准原理图 `jlc-schematic`。官方 EasyEDA Pro CLI 教程与坐标/Source API 参考已收录于 `docs/official/easyeda-cli/`（CLI 本体仍由桌面客户端提供）。
- 仍需明确限制：PCB 信号布线已由 `jlc-pcb-route` 本地实现；GND 铺铜、BOM/CPL/Gerber/STEP 导出和最终客户端 DRC 仍依赖外部 EDA 工具链与客户端。跨阶段自动 AI 纠错闭环和多 Agent 自动调度尚未完成。
- 待办：录制符合要求的演示视频并补充参赛话题；继续按功能拆分真实提交，不要在临近提交时一次性覆盖整库。
