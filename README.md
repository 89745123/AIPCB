# AIPCB · 许愿式画板 / WishPCB Agent

**参赛话题：#嘉立创EDA AI生态热身赛**

许愿式画板：自然语言驱动的多 Agent PCB 设计 Skill 工作流，接入嘉立创 EDA CLI / `.eprj3`，目标覆盖需求解析、系统框图、选型、BOM、布局布线建议与 AI 纠错闭环。

> **当前真实进度**：已经落地并可复现的是「通用标准原理图绘制」Skill——`skills/jlc-schematic/`。从自然语言许愿到选型、BOM、PCB 布局布线和制造文件的后续阶段仍在路线图中。详见下文和[目标验收表](docs/acceptance.md)。

![LDO 3.3V 示例：功能框、真实器件、规范连线与 A4 标题栏](skills/jlc-schematic/examples/ldo-3v3/screenshot.png)

## 目标用户与使用场景

- **硬件 / 嵌入式工程师**：把供电、传感器、控制等电路需求快速整理为带功能块、规范连线和真实符号的标准原理图。
- **电子相关学生与创客**：用低门槛方式完成“从需求到原理图”的练习，并查看可核验的校验结果。
- **需要评审硬件方案的团队**：统一功能框、网络名、标题栏和验证口径，降低人工绘图差错和沟通成本。

项目要解决的问题：手工绘制和整理标准原理图耗时、风格和检查口径不统一；同时希望把“自然语言许愿 → 需求确认 → 方案与选型 → 原理图 → PCB → 制造文件”的过程做成可验证、可追溯的 Skill 工作流。当前仓库先交付这条链路中已经验证过的原理图阶段。

## 当前进度

| 能力 | 状态 | 位置与说明 |
|---|---|---|
| 通用标准原理图绘制 | 已实现 | `skills/jlc-schematic/`：功能块外框、真实符号/引脚/参数、电源符号、端口、导线、网络名与 A4 标题栏 |
| 离线规则测试 | 已实现，8 项全部通过 | `skills/jlc-schematic/test/run.js` |
| `.eprj3` 构建与 validate / ERC / lint / 客户端原理图检查 | 已实现（需要外部 EDA 环境） | `skills/jlc-schematic/scripts/schematic.js`；依赖见“环境要求” |
| 自然语言需求理解与确认 | 部分 | 由 Agent 按 `SKILL.md` 将需求整理为 `design.json`；仓库中没有独立的需求解析模块 |
| 系统框图、选型、BOM、PCB 布局布线建议 | 规划中 | 当前仓库未包含 |
| AI 纠错闭环 | 部分 | 当前包含原理图阶段的规则检查、重复网络名整理与标签收尾；跨阶段自动纠错闭环未包含 |

## 仓库结构

```text
AIPCB/
├── README.md
├── LICENSE
├── .gitignore
├── docs/
│   └── acceptance.md
└── skills/
    └── jlc-schematic/
        ├── SKILL.md
        ├── README.md
        ├── package.json
        ├── scripts/
        ├── references/
        ├── examples/
        └── test/
```

## 环境要求

- Node.js 18 或更高版本（最近一次离线测试环境为 Node.js v24.21.0）；
- 进行离线单元测试不需要 `npm install`，也不需要嘉立创 EDA 客户端；
- 端到端生成 `.eprj3` 原理图还需要：
  - 已安装 `easyeda-eprj3` 技能（本仓库不包含它的源码）；
  - 本机运行嘉立创 EDA 专业版，或存在可用的 `lceda-pro` 会话；
- 目前离线测试在 Windows 环境验证，其他操作系统尚未验证。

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

3. 离线测试不需要安装 npm 依赖。
4. 端到端运行前，按 `easyeda-eprj3` 的说明安装该技能，并启动嘉立创 EDA 专业版；若技能未在默认位置，可在运行时通过 `--eprj3 <目录>` 指定。

## 运行命令与复现说明

### 离线单元测试（无需 EDA，可直接复现）

在仓库根目录执行：

```bash
cd skills/jlc-schematic
node test/run.js
```

预期退出码为 0，逐项打印 `通过  <案例名>`，最后一行：

```text
全部通过：8 项
```

### 查看入口帮助

```bash
node scripts/schematic.js --help
```

预期退出码为 0，显示用法、选项以及“本命令不生成 PCB”的范围说明。

### 端到端 LDO 示例（需要 EasyEDA 环境）

```bash
node scripts/schematic.js --design examples/ldo-3v3/design.json --dir <工程目录>
```

目标工程已存在时加 `--force` 重建。示例电路的设计与说明见 [`examples/ldo-3v3/README.md`](skills/jlc-schematic/examples/ldo-3v3/README.md)。

已在技能文档中记录的预期结果：

```text
器件 5 个；功能块/外框 1 个；网络 3 个；导线 19 段
validate：0 错误 / 0 警告
ERC：0 错误 / 0 警告（3 个网络）
lint：100/100（0 错误 / 0 警告）
客户端原理图检查：0 致命 / 0 错误 / 0 警告
页面：A4，带图框和标题栏
```

## 可运行的测试案例与预期结果

`skills/jlc-schematic/test/run.js` 包含 8 个可运行的测试案例，已达到并超过“至少 3 个”的要求。在 `skills/jlc-schematic/` 目录执行 `node test/run.js`，各案例及预期结果如下：

| 编号 | 测试案例 | 预期结果 |
|---|---|---|
| 1 | `功能框自动包围所有器件，且设计检查通过` | 通过 |
| 2 | `缺少功能块或缺少外框会报错（F000/F001）` | 通过 |
| 3 | `未归入任何功能块的器件会报错（F003）` | 通过 |
| 4 | `同一网络重复显示名字会报错（L001）` | 通过 |
| 5 | `明显绕远的导线会报错（W001）` | 通过 |
| 6 | `多个功能块共享网络时，外框不会互相撑大` | 通过 |
| 7 | `路径长度与中点计算正确` | 通过 |
| 8 | `唯一入口的帮助信息可用` | 通过 |

以上案例均为离线测试，不依赖 EDA 客户端；最后一行应为 `全部通过：8 项`。

## 目标验收表

完整表见 [docs/acceptance.md](docs/acceptance.md)。摘要：

| 立项目标 | 当前验收结果 | 证据 |
|---|---|---|
| 通用标准原理图绘制 | 已实现 | 8 项离线测试、LDO 示例、`examples/ldo-3v3/screenshot.png` |
| 至少 3 个可运行测试案例 | 已实现（8 项） | `test/run.js` 与上文预期结果 |
| 自然语言许愿到选型、BOM、PCB 与制造的完整流程 | 未完成，仅原理图阶段落地 | 见“当前限制”和“路线图” |

## 当前限制

- 当前仓库只包含原理图绘制阶段；还没有实现选型、BOM、系统框图、PCB 布局布线和制造文件生成。
- 8 个离线测试验证的是本 Skill 的规则与入口，不能替代嘉立创 EDA 客户端中的真实渲染、ERC 和 DRC 检查。
- 端到端构建依赖仓库外的 `easyeda-eprj3` 技能和嘉立创 EDA 专业版环境，不是完全自包含的离线流程。
- AI 生成的器件、引脚连接和网络命名需要工程师复核；本工具不能替代电气安全与可制造性评审。

## 路线图

- [x] 通用标准原理图绘制 Skill（`jlc-schematic`）
- [x] 离线规则测试与 LDO 示例
- [ ] 需求澄清、确认与验收关口
- [ ] 系统框图
- [ ] 器件选型与 BOM
- [ ] PCB 布局、布线与规则检查
- [ ] 跨阶段验证与 AI 纠错闭环
- [ ] Gerber、BOM、贴片坐标、STEP 等制造文件

路线图中的项目是后续目标，不代表当前已经实现。

## 开发记录

项目按真实开发进度持续提交，提交历史见 [GitHub Commits](https://github.com/89745123/AIPCB/commits/main)。新增阶段、修复问题和补充文档按功能分别提交。

## 许可证

本项目采用 [MIT License](LICENSE)。

## 参赛话题

#嘉立创EDA AI生态热身赛
