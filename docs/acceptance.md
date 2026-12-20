# AIPCB 目标验收表

- 更新时间：2026-12-20
- 验收对象：`main` 分支
- 仓库地址：<https://github.com/89745123/AIPCB>
- 判定原则：只把已有代码、文档或可复现输出能够证明的内容标为“已实现”；路线图中的能力标为“未实现”或“规划中”。

## 验收环境

| 项目 | 环境与结果 |
|---|---|
| 离线单元测试 | Windows + Node.js v24.21.0；`node test/run.js` 共 8 项，全部通过 |
| 端到端原理图 | 需要外部 `easyeda-eprj3` 技能与嘉立创 EDA 专业版；仓库内记录了 LDO 示例的验证结果 |
| 复现入口 | [README.md](../README.md) 的“安装步骤”“运行命令与复现说明” |

## A. 立项目标验收

| 编号 | 立项目标 | 验收标准 | 当前结果 | 证据或说明 |
|---|---|---|---|---|
| A1 | 自然语言驱动的许愿式流程 | 用户用自然语言描述需求，系统确认约束后进入后续硬件设计阶段 | 部分完成 | Agent 可按 `jlc-schematic/SKILL.md` 将需求整理为 `design.json`；仓库中没有独立的需求解析和确认模块 |
| A2 | 通用标准原理图绘制 | 功能块外框、真实符号/引脚/参数、规范连线、电源符号、端口、网络名、A4 图框与标题栏 | 已实现 | [`skills/jlc-schematic/SKILL.md`](../skills/jlc-schematic/SKILL.md)、[LDO 示例截图](../skills/jlc-schematic/examples/ldo-3v3/screenshot.png) |
| A3 | 原理图工程可构建、可校验 | 生成 `.eprj3`，完成 validate、ERC、lint 与客户端原理图检查 | 已实现（需要外部 EDA 环境） | [`scripts/schematic.js`](../skills/jlc-schematic/scripts/schematic.js)；预期结果见 [README.md](../README.md) |
| A4 | 系统框图 | 生成可编辑的系统框图 | 未实现 | 当前仓库未包含 |
| A5 | 器件选型 | 基于真实系统库选型并可追溯 | 未实现 | 当前仓库未包含 |
| A6 | BOM | 输出与设计一致的物料清单 | 未实现 | 当前仓库未包含 |
| A7 | PCB 布局布线建议 | 在 `.eprj3` 上完成布局、布线与规则检查 | 未实现 | 当前仓库未包含 |
| A8 | AI 纠错闭环 | 检查发现的问题能跨阶段回写并形成闭环 | 部分完成 | 原理图阶段有规则检查、网络名整理与标签收尾；跨阶段闭环未实现 |
| A9 | 可制造交付 | 输出 Gerber、BOM、贴片坐标、STEP 等 | 未实现 | 当前仓库未包含 |

## B. 参赛交付要求

| 编号 | 要求 | 当前状态 | 证据或后续动作 |
|---|---|---|---|
| B1 | GitHub 公开仓库 | 满足 | 仓库当前为公开仓库 |
| B2 | 中文 README | 本次补充后满足 | [README.md](../README.md) |
| B3 | 目标验收表 | 本次补充后满足 | 本文档 |
| B4 | 至少 3 个可运行测试案例，并写明安装、运行命令和预期结果 | 满足（8 个案例） | [README.md](../README.md) 的测试案例表；[`test/run.js`](../skills/jlc-schematic/test/run.js) |
| B5 | 复现说明 | 离线测试可直接复现；端到端需要外部 EDA 环境 | [README.md](../README.md) 的安装与复现说明；不包含 `easyeda-eprj3` 源码 |
| B6 | 从项目启动起保留真实、连续的 Commit 或 PR 记录 | 进行中 | 见 <https://github.com/89745123/AIPCB/commits/main>；后续改动按功能拆分提交 |
| B7 | 项目演示视频及统一参赛话题 | 待录制 | 视频简介须原样保留 `#嘉立创EDA AI生态热身赛`；录制后建议把链接补充到 README |
| B8 | GitHub README 保留统一参赛话题 | 满足 | 根 [README.md](../README.md) 已原样保留 `#嘉立创EDA AI生态热身赛` |
| B9 | 开源许可证 | 已添加 | [LICENSE](../LICENSE)，采用 MIT License |

## 结论

- 当前可以作为“通用标准原理图绘制 Skill”的可运行交付：中文说明、验收表、安装与运行命令、8 个离线测试案例和 LDO 示例均已具备。
- 当前还不能宣称已经完成“自然语言许愿 → PCB 全流程”：选型、BOM、系统框图、PCB 布局布线和制造文件阶段仍在路线图中。
- 待办：录制符合要求的演示视频并补充参赛话题；继续按阶段提交真实开发记录。
