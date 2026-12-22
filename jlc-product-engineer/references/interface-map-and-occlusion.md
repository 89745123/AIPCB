# 接口映射（SHORT 短接）与遮挡位置调整（通用参考）

> **历史/兼容说明**：本文件描述的 `collapseNetLabels`（把同名标签叠到同一
> 坐标）与 interface-map 叠放风格只用于兼容旧工程。用户已明确不接受「标签堆叠/线太多」；
> **新设计请使用 `wire + clean + audit` 的「短桩 + 标签」风格**，规则与实测见
> `references/clean-wiring-and-labels.md`，样例见 `examples/esp32s3-led-clean/` 与
> `examples/clean-mcu/`。本文件保留作为旧示例（`examples/esp32s3-audio-mcu/`）的说明。

本参考总结可复用于任意 JLCEDA Pro 工程的两类实测能力：

1. **短接标识接口映射**：参考图左侧 `源网络 — 小菱形 SHORT — 目标功能端口` 的识别、建模、
   两阶段构建与网表验证；
2. **遮挡/压字位置调整**：构建后网络标签被器件/端口/其他标签遮挡、同名标签重复时的调整方法。

核心模块（`scripts/lib/interface-map.js`、`scripts/lib/project-postprocess.js`、
`scripts/net-tie-preload.cjs`、`pke postprocess`）不依赖特定 MCU、总线名或坐标。文末的
ESP32-S3 MCU 数据只是实测示例。

---

## 1. 通用模型：短接标识不是普通端口

参考图左侧每一行常见结构：

```text
源网络名（如 GPIOx / MCU_IOx）── 线 ── 小菱形（SHORT）── 线 ── 箭头/功能名（目标网络端口）
```

- **源侧**（`sourceNet`）是器件引脚侧的网络名；**目标侧**（`targetNet`）是功能网络
  （如 `ESP_BOOT`、`PWR_EN`、`SENSOR_SCL`）。两者在原理图上保持不同名字。
- 中间的小菱形是 **SHORT / 短接标识**（EasyEDA 内置 `SHORT` 特殊符号：两脚、无位号、
  无封装），不是普通网络端口。不要直接把器件引脚网络改成目标网络名，也不要用普通端口
  替代短接。
- 一个源网络对应多个目标端口（如 I2C/SPI/控制总线的多个别名）时：每个别名行都有
  `SHORT + 目标端口`；同一组内重复的源网络用一条竖直总线汇接，总线名称只显示一次。
- 接口表未覆盖的预留脚/特殊脚，可以用 `tied: false` 的行直接暴露同名目标端口（不经过
  SHORT），不要强行并入常规映射。
- 参考图例：`U1` 源网络保持 `GPIOx/U0TXD/U0RXD`；`GPIO35/36/37` 为 NC；`GPIO47/48` 只在
  U1 侧有标签、不在接口表，本页用 RSV 同名端口保留。

在网表中，内置 `SHORT` 会把两侧合并：源网络保留器件引脚，并把目标端口吸收为 flags。
因此接口端口总数应等于源网络上增加的 flags 数（电源网络的 GND 等 flags 另算）。

## 2. 通用接口表生成 helper

任意板级设计都可以用 `scripts/lib/interface-map.js` 生成接口表的可合并片段，不必手写
39 行短接/总线/端口：

```json
{
  "groups": [
    { "name": "CTRL", "rows": [{ "sourceNet": "MCU_IO0", "targetNet": "PWR_EN" }] },
    { "name": "BUS", "rows": [
      { "sourceNet": "MCU_IO4", "targetNet": "SENSOR_SCL" },
      { "sourceNet": "MCU_IO4", "targetNet": "DISP_SCL" },
      { "sourceNet": "MCU_IO5", "targetNet": "SENSOR_SDA" }
    ] },
    { "name": "RSV", "rows": [{ "sourceNet": "MCU_IO9", "targetNet": "MCU_IO9", "tied": false }] }
  ],
  "geometry": {
    "wireStartX": 150, "tieX": 210, "portX": 260,
    "startY": 660, "rowPitch": 14, "groupGap": 8,
    "tiePrefix": "NT", "portKind": "BI", "bus": true
  }
}
```

```bash
node scripts/interface-map.js --spec interface-map.json --out fragment.json
# 或在生成器里：
# const { layoutInterfaceMap } = require('<skill>/scripts/lib/interface-map');
```

返回片段：`{ rows, parts, place, wires, ports, bounds, geometry }`

- `rows`: 每行 `{ group, sourceNet, targetNet, tied, y }`，同时保存为 `postprocess` 的
  `layoutFile`；
- `parts/place`: `NT1..` 两脚 raw 菱形占位符（位置 `tieX`）；
- `wires`: 每行源侧线、目标侧线；重复 `sourceNet` 自动加组内竖直总线；
- `ports`: 目标网络端口（位置 `portX`）；
- 所有网络名、分组、行数与几何均可配置；默认值仅用于省参数。

`templates/interface-map.example.json` 是一个与具体项目无关的输入模板。具体工程使用
`examples/esp32s3-audio-mcu/gen-design.js` 作为接线/引脚侧如何与 helper 合并的完整实例。

## 3. 两阶段构建（解决 easyeda-eprj3 的 SHORT 限制）

当前 `easyeda-eprj3` 的 `build.js` 不直接接受内置 `SHORT` 特殊器件写进
`design.json`；同时 raw 占位符没有封装，客户端 DRC 会报 `MISSFOOTPRINT`。通用流程：

1. **占位生成**：用两脚 raw 菱形占位符（脚位 `x=±10`、脚长 5、位置与真实 SHORT 一致），
   同时写真实源/目标网络、端口和 wire。占位符使 ERC 能看到两侧网络与引脚。
2. **构建前 preload**：

   ```bash
   node --require <jlc-product-engineer>/scripts/net-tie-preload.cjs \
     <easyeda-eprj3>/scripts/build.js --design design.json --dir <project> \
     --force --allow-sch-drc
   ```

   preload 只对“2 脚、脚长 5、脚位 ±10、极小体”的短接签名符号去掉隐藏位号带
   （`y+16..y+34`），避免紧凑行距下的假 L001、页面被撑成 A3 和离网格警告（L008）。
   占位阶段的 `MISSFOOTPRINT` 是暂态；`--allow-sch-drc` 只用于让占位构建落盘。
   **最终项目必须换成内置 SHORT 并重跑出 0 fatal/0 error 的客户端 DRC**。
3. **构建后处理**：

   ```bash
   node scripts/pke.js postprocess --project <project> --spec postprocess.json
   ```

   将占位符按 `placeholderPattern`（如 `^NT\d+$`）替换为内置 `SHORT` 特殊符号，脚位不变；
   隐藏 SHORT 的 Name 文本；执行标签布局、值/型号显示和分组框绘制。
4. **最终验证**：
   - 用去掉临时 NT 占位符的设计视图（如 `design-final.json`）跑 stock ERC，期望 0/0；
   - `validate.js`、`lint-layout.js`、客户端 `schDrc` 复核；
   - 网表核对：接口端口 flags 总数、每个源网络上的 flags、被合并的目标网络名不存在、
     器件每脚与设计一致、NC 脚只出现在 unconnected；
   - 渲染 PNG 并目检（见第 5 节）。

`pke postprocess` **不是幂等的**：不要在已处理过的页面上重复执行（会重复画框/重复操作）。
每次从全新的占位构建开始。

## 4. 通用遮挡/压字调整规则

这些规则来自真实客户端导出行为，适用于任意网络名：

1. **隐藏可能无效**：客户端 PNG 对**没有电源符号/端口符号的网络**，即使 wire label 的
   `valueVisible=false` 仍可能绘制 NET 名称。对这类标签：
   - 不要额外加同名 TEXT（会出现两份）；
   - 不要删除 NET 属性（可能影响连接/网表）；
   - 应直接修改 ATTR `key="NET"` 的 `x/y/rotation`（及 `valueVisible`）。
2. **端口/电源网络可以隐藏**：有网络端口或电源符号的网络，其隐藏导线标签不会打印出
   第二份名字（由符号名代替）；不要把这类标签搬到图上。
3. **同名标签合并**：同网络多个标签需要只显示一次时，可把所有可见标签叠到同一坐标
   （通常取最上方/最左的锚点），`rotation` 设为 0。通用后处理用
   `labelLayout.collapseNetLabels: true` 自动完成；接口映射 helper 则把重复源网络的行
   标签移到第一行。
4. **固定列/固定位置**：接口表标签放固定列（与分组框标题列分开）；电源轨等固定标签
   移到空旷位置（如避开去耦电容）。用规则匹配任意 `net`/`netPattern`/坐标区间。
5. **通用 CAP/RES 显示**：符号实例默认显示 `CAP`/`RES`；把实例 `Name` 写成真实值
   （`10uF`/`100nF`/`1uF`/`10k`/`2.2k` 等）。库符号替代型号时在图上写准确型号并在
   说明中记录替代关系。`componentLabels` 支持任意 `ref -> text`。
6. **分组框用 POLY**：stock lint 会把大 RECT 当 block frame，器件不在其中时误报 L002。
   用闭合 POLY 画框、TEXT 写组名。
7. **紧凑行距**：占位符隐藏位号带会进入 layout bbox；用 preload 排除。短接行不在
   10 mil 网格会触发占位 L008，但最终 SHORT 无坐标检查；不要把 L008 当真实电气错误。
8. **重新渲染目检**：检查同名网络是否只显示一次、标签是否压器件/端口、组名/标签/短接/
   端口是否同行对齐、页面是否仍为 A4、标题栏是否被表格侵占。L010（标签/端口短引线端点
   悬空）是该风格已知警告，应如实报告，不要宣称 0 warnings。

### 通用标签规则 `labelLayout`

任意页面可用规则驱动，不依赖接口表：

```json
{
  "labelLayout": {
    "rules": [
      { "match": { "netPattern": "^BUS_", "xLessThan": 350 }, "action": "move", "x": 90 },
      { "match": { "net": "RAIL_5V", "xLessThan": 500 }, "action": "move", "x": 610, "y": 451 },
      { "match": { "net": "GND" }, "action": "hide" },
      { "match": { "xLessThan": 350 }, "action": "hide" }
    ],
    "collapseNetLabels": true,
    "layoutFile": "layout.json"
  }
}
```

- 规则按顺序匹配，第一条命中生效；`match` 支持 `net`、`nets`、`netPattern`、
  `xLessThan`、`xGreaterThan`、`yLessThan`、`yGreaterThan`；
- `action`: `hide`、`move`（可只给 `x`/只给 `y`，或 `yByNetFirstRow: true` 用 layout 的
  第一行 y）、`keep`；
- `collapseNetLabels`: 将规则后仍可见的同网络标签叠到同一锚点（最上方、再最左），
  `rotation=0`；
- `layoutFile/layout` 只在 `yByNetFirstRow` 时需要。

### 接口映射便捷模式 `interfaceMap`

```json
{
  "interfaceMap": {
    "layoutFile": "port-layout.json",
    "labelColumnX": 108,
    "leftThresholdX": 350,
    "alwaysHide": ["GND"],
    "rail": { "net": "RAIL_5V", "x": 610, "y": 451, "thresholdX": 500 },
    "drawFrames": true,
    "frame": { "x1": 20, "x2": 380, "yPad": 6, "strokeWidth": 1.2 },
    "title": { "x": 28, "fontSize": 12 }
  }
}
```

`layout` 每行至少 `{ group, y }`，源网络字段 `sourceNet`（兼容旧 `gpio`）。`rail` 是
任意需要固定位置的标签；`frame/title` 只是分组框外观，可省略。接口映射模式内部仍使用
同一套“移动真实 NET 标签/隐藏/合并”逻辑，因此通用标签规则与接口映射可分别用于不同页面。

## 5. 示例数据（ESP32-S3 MCU，仅作实测参考）

- 39 行：BUT(1), CTRL(2), INT(1), I2C(8), USB(2), LCD(11), I2S(6), SD(3), UART(3), RSV(2)。
- 几何：行距 14、起点 y=660、组间距 8；行 `x=150 → NT 中心 210 → port 260`；
  标签列 `x=108`；分组框 `x=20..380`；`MCU_3V3` 轨标签 `(610,451)`。
- 37 个 SHORT（RSV 2 行为 `tied:false` 同名端口）；I2C 的 `GPIO1/GPIO2` 各接 4 个
  目标端口，各带一条总线。
- 实测：`validate 0/0`；stock lint 0 error / 69 L010 warnings；客户端 `schDrc` passed
  （0 fatal / 0 error / 148 warn）；ERC（`design-final.json`）0/0；网表 36 nets、
  接口 flags 39 + GND flags 3 = 42；U1.28/U1.29/U1.30 为唯一 unconnected。
- 图见 `examples/esp32s3-audio-mcu/MCU.png`。

## 6. 边界

- 以上验证是单页原理图阶段；跨页端口连通、PCB、BOM、制造文件尚未执行。
- 内置 `SHORT` 的合并行为由 EasyEDA 客户端决定；升级客户端后要重跑网表核对。
- `pke postprocess` 非幂等；客户端 PNG 的隐藏标签行为也可能随版本变化，升级后需重跑
  渲染与遮挡目检。
