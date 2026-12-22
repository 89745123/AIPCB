# ESP32-S3 MCU / 左侧短接接口映射示例

本示例是通用“短接接口映射 + 遮挡/压字调整”能力的一个实测实例；核心模块不依赖
ESP32-S3 或任何具体网名。示例取自一个 ESP32-S3 音频工程的 `Schematic1/MCU`
页，截图见 [`MCU.png`](MCU.png)。演示：

- U1（ESP32-S3-WROOM-1-N32R8，系统库同封装 WROOM-1 符号）与去耦/复位/I2C 上拉；
- 参考图左侧接口表用 **SHORT 短接标识** 把 `GPIOx/U0TXD/U0RXD` 接到功能网络端口；
- 构建后处理中的**遮挡/压字位置调整**（网络标签移位、共享总线标签合并、值/型号显示、分组框 POLY）。

本目录保留可复用的规格文件与截图：

| 文件 | 说明 |
|---|---|
| `port-layout.json` | 示例的 39 行映射表：`group`, `sourceNet`, `targetNet`, `tied`, `y` |
| `postprocess.json` | `pke postprocess` 的 spec（短接替换、标签布局、值/型号、分组框） |
| `gen-design.js` | 示例设计生成器：U1/无源器件是本例专有内容；接口表调用通用 `scripts/lib/interface-map.js` |
| `MCU.png` | 最终渲染（A4，左侧短接接口映射表 + U1 最小系统） |

## 关键数据

- **通用调用**：给 `layoutInterfaceMap({ groups, geometry })` 传任意
  `groups[].rows[] = { sourceNet, targetNet, tied? }`；它返回
  `parts/place/wires/ports/rows`。重复 `sourceNet` 自动生成组内竖线总线；
  `tied:false` 直接暴露目标网络（不生成 SHORT）。示例见
  `../../templates/interface-map.example.json`，命令行：
  `node scripts/interface-map.js --spec templates/interface-map.example.json`。
- 以下数字是本 MCU 示例的选择，不是通用模块的限制：
  - 分组：BUT(1), CTRL(2), INT(1), I2C(8), USB(2), LCD(11), I2S(6), SD(3), UART(3), RSV(2) = **39 行/端口**。
  - 行距 `14`，起始 `y=660`，组间距 `8`；行位于 `x=150(wire start) → 190..210(NT) → 220..260 → port 260`。
  - 短接占位：`symbol.raw` 两脚菱形，脚位 `x=±10`、脚长 5；`NT` 中心在 `x=210`。
  - 处理后的标签列：`x=108`；分组框 `x=20..380`；`MCU_3V3` 轨标签移到 `(610, 451)`。
  - I2C：`GPIO1` 四个 SCL 端口、`GPIO2` 四个 SDA 端口，共享总线用竖线连接；四个同名标签重叠在第一行位置，显示一次。
  - RSV：`GPIO47/48` 为同名端口（不经 SHORT，`tied:false`）。
  - 无源器件显示值：`10uF / 100nF / 1uF / 10k / 2.2k`；U1 显示 `ESP32-S3-WROOM-1-N32R8`。
- 对任意页面，遮挡调整也可独立使用通用 `labelLayout.rules`（匹配任意 net/坐标，
  支持 `hide` / `move` 和 `collapseNetLabels`），无需接口映射 layout。

## 构建流程（两阶段）

`easyeda-eprj3` 当前 build 不认识内置 `SHORT` 特殊器件；因此先以两脚 raw 占位符构建，再后处理替换：

```powershell
# 1) 生成 design.json（在项目目录内）
node gen-design.js

# 2) 占位构建（preload 去掉占位符的隐藏位号带；占位阶段允许暂态 MISSFOOTPRINT）
New-Item -ItemType Directory -Force -Path logs | Out-Null
node --require <jlc-product-engineer>/scripts/net-tie-preload.cjs `
  <easyeda-eprj3>/scripts/build.js --design design.json --dir . `
  --force --allow-sch-drc --report logs/build-placeholder.json

# 3) 构建后处理：NT→SHORT、标签移位/合并、值/型号、分组框
node <jlc-product-engineer>/scripts/pke.js postprocess --project . --spec postprocess.json
```

也可在完整工程中用 `node build-all.js` 一步执行；`node verify.js` 做最终验收。最终项目不要保留占位 NT/占位 DRC；结束后必须重新跑客户端 DRC、ERC 与渲染复核。

## 遮挡/压字调整要点（实测）

1. 客户端导出 PNG 对**无电源/端口符号的网络**仍会绘制 NET 标签（即使 `valueVisible=false`）。不要只隐藏，也不要额外放重复 TEXT；应移动真实 NET 标签属性。
2. 共享总线同名标签叠到同一坐标（第一行 y），并把 `rotation` 设为 0，即可只显示一次。
3. 电源/端口网络的隐藏标签不会再显示名称（由符号代替），不需要移到图上；本示例隐藏 GND 和其他左侧端口标签。
4. `MCU_3V3` 电源轨标签移离 C1，避免压字；C1/C2/C3/R1/R2/R3 使用实例 Name 显示真实参数值（否则显示 `CAP/RES`）。
5. 分组框用 **POLY** 而不是 RECT；大 RECT 会被 stock lint 当 block frame，报 L002。
6. 紧凑行距（14）配合 37 个占位短接时，布局器会把隐藏的位号带算进 bbox，触发 L001/页面变 A3/L008；用 `net-tie-preload.cjs` 排除，最终用原始 lint 复核。

更完整的规则与设计取舍见 `../../references/interface-map-and-occlusion.md`。
