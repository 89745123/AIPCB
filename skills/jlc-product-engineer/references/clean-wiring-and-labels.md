# 干净走线与标签规则（clean wiring & labels）

这份规则针对 AI 生成原理图最常见的两类毛病：

1. **走线绕远**：例如 `MCU_DP/MCU_DN` 端口放在远处，再用 U 形长线绕到 U1 引脚 13/14；
2. **标签堆叠/线太多**：同名标签全被移到同一坐标（PNG 上像加粗/重叠），或者为了「每网
   一条物理链」把 EN/BOOT/电源全部拉成跨页长线，红点密布。

结论来自本机 EasyEDA Pro 4.1.128 的实测，样例见 `examples/esp32s3-led-clean/` 与
`examples/clean-mcu/`。

## 1. 目标画法（默认：标签 + 短桩）

| 网络类型 | 画法 | 说明 |
| --- | --- | --- |
| 端口网络（1 引脚 + 1 端口） | 端口贴引脚外侧，**直线短桩**（默认 75，≤120） | 导线不带可见标签，由端口承担名字；`MCU_DP/MCU_DN` 即此例 |
| 2 脚短网络（无端口/电源） | 最短直/L 线直连 | 例：`LED_SIG1..7`、`LED_D5V`、`CC1/CC2`；一条线一个标签 |
| 多脚信号网络（EN/BOOT/USB_DP…） | 对齐相邻的同网引脚先用短 tie 线相连；其余每脚一根短 stub + **同名网络标签** | 同网多个标签位于不同坐标是正常的；禁止同坐标堆叠、文字重叠、压器件/压文字/压端口 |
| 电源网络（默认） | 每页至少 1 个电源符号（跨页必需，GND 用 `down`），其余 stub 用同名标签 | 同页同名标签会并入电源符号网络（实测）；纯标签不能跨页 |
| 总线网络（可选 `busNets`） | 一网络一条物理树 + 一个电源符号，无导线标签 | 用于 WS2812B 排链的 5V/GND 这类结构化母线；普通页面不要默认用 |

**不要**为了省标签把 EN/BOOT/GND/3V3 全部拉成一条长树；也**不要**为了消标签把多个标签叠到
同一坐标。参考图（`references/assets/ref-mcu-good.png`、`ref-led-shift-good.png`、
`ref-usb-label-style.png`）就是「短桩 + 标签 + 少量电源符号」的风格。

## 2. 客户端行为（实测，决定规则的原因）

- **端口/电源符号所在的导线**：客户端不打印该导线的 NET 名（即使 `valueVisible=true`），
  由符号承担名字；把这条导线的 `label` 设 false 更稳妥。
- **不接触端口/电源符号的导线**：`valueVisible=false` **仍会**在 PNG 打印 NET 名；所以不能
  靠「隐藏标签」隐藏，必须保留一个可见标签并由 `clean` 放到干净位置（或让该链接触端口/旗标）。
- **同网多标签**：不同坐标的多个同名标签完全正常；缺陷是堆叠（同坐标）和文字框重叠。
- **同名标签 + 电源符号**：同页的 `GND/5V/3V3` 网络标签会并入该页的电源符号网络；
  跨页仍必须有电源符号或网络端口（build 会拒绝只有导线名的跨页网络）。
- **端口符号朝向**：`PORT_IN` 预设体/名字在热点左侧，`PORT_OUT/PORT_BI` 在右侧；
  easyeda-eprj3 对 IN 额外转 180°，`pke clean` 会按所接导线方向把 body/名字放到导线远侧
  （`MCU_DP/MCU_DN` 最终为 PORT_IN、rotation 0、Name 在 `x-45`、`RIGHT_MIDDLE`）。
- **Euler 物理链**：单网络一条导线对象、引脚都在链上，客户端网表和 DRC 都认可（回描段
  同网重叠）；但普通页面默认不用它，只在 `busNets` 使用。
- **标签字号与重叠**：导线 NET 名的实际渲染盒高于原先假设的 10 单位；
  10 单位引脚间距上直接并排的**纯标签**（无端口/电源符号替代名字）在客户端会叠字/贴在一起
  （J1、U1 等密集引脚区；截图 `NET1/NET2`、`NET3/NET4`）。`clean` 现用保守标签框
  （高 16、宽 `6.2×字符数+8`）并硬性选择不与已放标签重叠的候选（沿导线/旁侧 ±10..50/端外
  10..70，必要时错开），`audit` 以同尺寸报 `L-OVERLAP`；`examples/esp32s3-led-clean` 重新
  `clean` 后 55 个打印标签 0 重叠。仍建议目检客户端截图。
- **L010**：stub 端点没有负载/标签不算连接，lint 会报 `L010 wire endpoint ... touches nothing`
  （warning，不是 error）。参考图同样有这种悬空短桩；旧画法样本有 56 条。门禁要求 0 error，
  但必须如实报告 L010 数量，不能声称 0 warnings。
- **单页 breakout 端口**：单页样例里 3 个只在一页出现的端口会让 sch DRC 报
  `SHOWDANDLING $1N*`（warning）；多页成对端口则 0 warning。
- **自动 NC**：客户端自动 NC 会漏掉部分输出型引脚（如 WS2812B 的 D8.DOUT），
  `pke fix-nc --project <proj> --refs D8.2` 通过客户端 API 补 `noConnected`，之后 DRC 归零。
- **截图**：`eda.js screenshot` 多页时每个输出文件其实是 ZIP（内含全部页面 PNG），需解包
  取 `SCH_Schematic1_<n>-<sheet>_<date>.png`。
- **ERC/netlist 检查视图**：`pke final` 把 autoNC 引脚显式写为 `NC` 生成
  `design-final.json`，供 `erc.js` / `netlist.js --design` 使用（不是 build 输入）。

## 7. 框图 ↔ 原理图/PCB 原生合并

SKILL.md 要求系统框图为第 1 页且与原理图/PCB 同一工程；此前 `render-blockdiagram` 只输出独立
工程、`pke build --force` 会丢页，只能靠临时本地脚本 `merge-blockdiagram.cjs` 补齐。现原生支持：

- `render-blockdiagram.js --merge --into <工程> [--sheet SYSTEM] [--zindex 0.5]`：渲染后直接
  把框图页并入已有工程；不给 `--dir` 时中间框图工程用临时目录并在合并后清理（`--keep-block` 保留）。
- `pke merge-block --project <工程> --block <框图工程> [--sheet SYSTEM] [--zindex 0.5]`：
  合并已有框图工程；幂等，同名页替换不重复。
- `pke build --merge-block <框图工程>`：构建后立即合并；`pke build --force` 重建前快照工程中
  不属于 design 的额外页、构建后自动恢复并排最前（`--no-preserve-pages` 关闭）。
- 合并只改页面文件（owner/client/schematic 引用、`SCH_PAGE` zIndex）与 `.eprj3` manifest；
  目标工程可同时含原理图与 PCB，框图排第 1 页；不改 PCB 铜/网表。合并后应重跑
  `validate / ERC / lint / netlist / audit / 客户端 DRC`。

## 3. 工具链

```bash
# 1) 生成干净走线（端口贴脚、短 tie/stub、标签/电源符号分配）
node scripts/pke.js wire --design design.json --spec wiring.json [--out design.json] [--anchors label-anchors.json]
# 2) 构建（polish + check + easyeda-eprj3 build）
node scripts/pke.js build --design design.json --dir <project> --schematic-only --force
# 3) 补 NC（如有；按项目实际情况）
node scripts/pke.js fix-nc --project <project> --refs D8.2
# 4) 构建后清理：按成品几何自动放标签、修正端口朝向（每条链独立，支持同网多标签）
node scripts/pke.js clean --project <project> --spec label-anchors.json
# 5) 审计成品：堆叠/重叠/压器件/压文字/压端口/端口朝向/端口短桩
node scripts/pke.js audit --project <project>
# 6) ERC/netlist 视图与验证
node scripts/pke.js final --design design.json
node <easyeda-eprj3>/scripts/erc.js --dir <project> --design design-final.json --no-pcb
node <easyeda-eprj3>/scripts/validate.js --dir <project>
node <easyeda-eprj3>/scripts/lint-layout.js --dir <project>
node <easyeda-eprj3>/scripts/netlist.js --dir <project> --design design-final.json --audit netlist-audit.json
node <easyeda-eprj3>/scripts/eda.js sch-drc --dir <project>
node <easyeda-eprj3>/scripts/eda.js netlist --dir <project> --out client-netlist.json
```

`wiring.json` 字段：

```jsonc
{
  "ports": [{ "net": "MCU_DP", "kind": "IN", "pin": "U1.14", "side": "left", "gap": 75 }],
  "busNets": ["5|5V", "5|GND"],          // 仅这些网络走物理树+电源符号
  "flags": [{ "net": "5V", "kind": "up", "at": [600, 830], "sheet": 5 }],
  "flagPins": { "1|GND": "U4.2", "1|5V": "C9.2" }, // 标签式电源网络：该页的电源符号放在哪个 pin/簇
  "stubLengths": { "J1": 45 },            // 长引脚排（连接器）用更长 stub，避开引脚号文字
  "directMax": 160, "tieGap": 80, "portGap": 75, "maxPortGap": 120,
  "componentLabels": { "R1": "10k" }
}
```

- `ports[].pin` 必须是该网络在该页的引脚；`side` 缺省时按引脚相对器件本体的外侧自动判断。
- `flagPins` 的键是 `sheet|net`；值可以是单脚（在脚旁放电源符号）或 tie 簇中的一脚
  （在 tie 线上延伸放电源符号）。
- 每个电源网络每页必须有 1 个电源符号：`flagPins` 指定优先；未指定时自动选一个单脚簇。
- 普通 2 脚网络距离 ≤ `directMax` 时直连，否则退化为标签 stub。
- `stubLengths` 按器件 `ref` 覆盖 stub 起始长度（默认 25；J1 这类连接器建议 45）。

`label-anchors.json` 由 `wire` 写出（记录规划锚点与 `componentLabels`），`clean` 会按成品
几何（真实 symbol 本体、位号/值文字、端口/电源名字、已放标签）重新计算每条链的标签落点；
规划锚点不再作为硬约束。`clean` 输出的 `anchors` 以导线 primitive id 为键，可复现多条同网
标签各自的落点。

## 4. 检查码与门禁

| 代码 | 级别 | 含义 |
| --- | --- | --- |
| `W001` | error | 多脚网络绕远：导线长 > max(40, 0.5×MST 下界)（允许总线树开销） |
| `W002` | error | **两脚网络绕远**：导线长 > 曼哈顿距离 + 20（抓端口 U 形绕线） |
| `W003` | error | 1 引脚 + 1 端口不是单段直线短桩，或端口距引脚 > 120 / 未对齐 |
| `L001` | error | 同一坐标叠放多个名字符号；或接触端口/电源符号的导线上仍带可见标签 |
| `L002` | error | 网络没有任何可见名字标记 |
| `L003` | warning | 某条导线链既无可见标签也未接端口/电源符号 |
| `L010` | warn(lint) | stub/tie 端点悬空（标签 stub 的已知正常现象，见 §2） |

`pke audit` 额外检查（成品级）：
- `L-STACK` 同坐标标签堆叠（任何网络）；
- `L-OVERLAP` 标签文字框互相重叠；
- `L-ONPART` 标签压器件本体/位号/值文字；
- `L-SYMOVERLAP` 标签压端口/电源符号名字；
- `L-TEXT` 标签压器件位号/值文字（按真实 device name 估算）；
- `PORT-ORIENT` 端口 body 在导线一侧（朝向反了）；
- `PORT-STUB` 端口不是单段直线或距离过大；
- `PORT-WIRE` 端口没有导线。

门禁：`check` 0 error、`audit` 0 error、`validate` 0/0、`ERC` 0/0、`netlist audit` mechanical OK、
客户端 `sch-drc` 0 fatal/0 error；lint 允许 L010 warning 但必须报告数量；`L009`（压器件）
必须在 `clean` 后为 0。`pke wire/build` 退出码非 0 时不要继续声称完成。

## 5. 与旧 interface-map / collapse 的关系

`references/interface-map-and-occlusion.md` 描述的「多标签叠到同一锚点
（`collapseNetLabels`）」是历史做法：只在旧工程/旧示例中保留兼容，**新设计不要再用**。
新设计用 `wire + clean + audit`：同网标签分散在各 stub 上、各就各位，不叠放；需要物理
连通的长网络才用 `busNets`。旧 `examples/esp32s3-audio-mcu/` 仍按旧规则可复现，但请把它
当作历史示例。

## 6. 本仓库样例的实测结果

`examples/esp32s3-led-clean/`（40 件 / 5 页，标签风格 + LED_CHAIN 的 5V/GND 总线）：
- `pke wire` + `pke check`：OK（0 error / 0 warning）
- `pke audit`：OK（55 个打印标签、8 个端口；0 堆叠/重叠/压字）
- lint：0 error / 39 L010 warning（stub 端点）
- validate：0/0；ERC：0/0；netlist audit：mechanical OK
- 客户端 sch-drc：0 fatal / 0 error / 0 warn（先 `fix-nc D8.2`）
- 客户端 netlist：40 parts / 162 pins / 21 nets

`examples/clean-mcu/`（8 件 / 1 页）：`pke check` OK、`audit` OK（17 标签、3 端口、2 电源符号）、
lint 0 error / 13 L010、ERC 0/0、客户端 DRC 0 error / 3 warn（单页 breakout 端口
`SHOWDANDLING $1N*`）。
