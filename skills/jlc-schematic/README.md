# 通用标准原理图绘制 · jlc-schematic
#嘉立创EDA AI生态热身赛
这是一个**通用**的标准原理图绘制技能：把任意电路需求或参考图，在嘉立创EDA专业版里
画成带功能块外框、规范连线与可验证的 `.eprj3` 原理图。它不是固定画某一个电路的技能，
也不包含 PCB、BOM、选型报表或团队流程；电路完全由输入决定。

![LDO 示例：功能框把器件框在里面，带 A4 图框和标题栏](examples/ldo-3v3/screenshot.png)

## 唯一功能

**把电路画成标准原理图**，具体包括：

- 按功能划分功能块；**每个功能块自动生成一个外框，所有器件都在框内**；
- 使用真实符号、真实引脚和真实参数，器件归入功能块；
- 规范的电源符号、端口、导线、网络名和 A4 标题栏；
- 构建 `.eprj3` 并完成 `validate`、ERC、lint、客户端原理图检查；
- 构建后自动整理重复网络名、显示器件参数值，必要时保留标签以保证电气正确。

## 示例（仅演示通用能力）

`examples/ldo-3v3` 是一个 5V → 3.3V 低压差线性稳压电路：输入排针 J1、输入电容 C1、
`XC6206P332MR`（系统库器件，LCSC `C2897477`）、输出电容 C2、输出排针 J2，
全部器件放在 `LDO 3V3` 功能框内。

这个示例只用于展示流程；**不是固定电路**。把 `design.json` 换成传感器、电源、
控制或任意其它电路，同一入口即可绘制。示例的电路说明见
[`examples/ldo-3v3/README.md`](examples/ldo-3v3/README.md)。

## 使用

前置条件：

- 已安装 `easyeda-eprj3` 技能（本技能会自动探测；也可用 `--eprj3` 指定）；
- 绘制系统库器件时需要本机运行嘉立创EDA专业版（或保持 `lceda-pro` 会话）。
- 官方 CLI 教程与坐标 API 参考：[`docs/official/easyeda-cli/README.md`](../../docs/official/easyeda-cli/README.md)（引脚/坐标以真实几何和本机客户端输出为准）。

选型补充：普通电阻/电容的封装若用户未指定，先问用户统一使用的封装；确认后普通阻容复用同一封装、只改数值；采样/分流电阻、功率/安规等关键件按原设计要求选型，不套用普通阻容默认封装。

在技能根目录运行唯一入口：

```bash
node scripts/schematic.js --design examples/ldo-3v3/design.json --dir <工程目录>
```

已有工程要重建时加 `--force`。工具会自动：

1. 解析器件引脚几何；
2. 给每个功能块生成外框，整理网络名；
3. 检查器件是否都在框内、网络名是否重复、导线是否绕远；
4. 构建仅原理图的 `.eprj3`；
5. 收尾：显示器件值、清理冗余网络标签；若影响连通性则自动回退保留标签；
6. 复核 `validate`、ERC、lint，并报告客户端原理图检查。

完整流程与边界见 [`SKILL.md`](SKILL.md)，设计文件与标准写法见
[`references/standard-schematic.md`](references/standard-schematic.md)。

## 已验证结果（LDO 示例）

```text
器件 5 个；功能块/外框 1 个；网络 3 个；导线 19 段
validate：0 错误 / 0 警告
ERC：0 错误 / 0 警告（3 个网络）
lint：100/100（0 错误 / 0 警告）
客户端原理图检查：0 致命 / 0 错误 / 0 警告
页面：A4，带图框和标题栏
```

## 文件

| 路径 | 说明 |
|---|---|
| `SKILL.md` | 技能入口：唯一流程、输入输出与范围边界 |
| `scripts/schematic.js` | 唯一入口：功能框 → 检查 → 构建 → 收尾 → 复核 |
| `scripts/lib/sch.js` | 功能框、网络名、导线规则 |
| `scripts/lib/sch-finish.js` | 构建后的通用收尾（标签与器件值） |
| `scripts/lib/eprj3.js` | 调用已安装的 `easyeda-eprj3` |
| `references/standard-schematic.md` | 设计文件字段、真实器件查询、几何与标准写法 |
| `examples/ldo-3v3/` | 通用流程示例（设计、说明、截图） |
| `test/run.js` | 规则单元测试 |

运行单元测试：

```bash
node test/run.js
```

预期最后一行：`全部通过：8 项`。
