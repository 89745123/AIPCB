# 接入 EasyEDA Pro / 回写 `design.json`

本文说明 `jlc-pcb-route` 的 `routed.json` 如何进入 EasyEDA Pro（经 `easyeda-eprj3` 构建），以及在已有原理图上落 PCB 走线时的注意事项。可直接复现的整板案例见仓库 [`docs/case-esp32s3-led/`](../../../docs/case-esp32s3-led/README.md) 和 [`examples/esp32s3-led-board/`](../examples/esp32s3-led-board/README.md)。

**原则**：

- `routed.json` 是中间产物；`design.json` 是可构建的权威数据；`project/` 是构建物。**先备份，再改 `design.json`；不要直接手改 `.epcb2`。**
- 本地校验（`report.json`）只作预检；**EasyEDA 客户端 DRC + 真实铺铜/连通性才是签核**。
- 不关闭/重启用户的 EDA；只使用自己的 headless 会话；不执行 `lceda-pro stop`、`session abort`、关闭用户窗口。
- 任何 `build --force` 都会清掉客户端铺铜；构建、铺铜、DRC/导出必须按顺序串行执行，不要并发。

## 1. 映射：routed → design.json

`routed.json` 的 `tracks` / `vias` 与 `design.json` 的 `pcb.tracks` / `pcb.vias` 对应如下（单位均为 mil、y 向上；layer 1=Top、2=Bottom）：

| `routed.json` | `design.json` | 说明 |
|---|---|---|
| `tracks[].net` | `pcb.tracks[].net` | 必须与原理图/netlist 网络名一致 |
| `tracks[].layer` | `pcb.tracks[].layer` | 1/2；多层板用对应层号 |
| `tracks[].width` | `pcb.tracks[].width` | 电源按 plan 显式宽度；不要低于 `nets` 下限/`rules.trackWidth` |
| `tracks[].points` | `pcb.tracks[].points` | 折线点 `[[x,y],...]`，首尾包含焊盘中心/连接点 |
| `tracks[].route` | — | **不写入 design.json**（仅用于报告/追溯） |
| `vias[].net/at/diameter/drill` | `pcb.vias[].net/at/diameter/drill` | 默认 24/12；`routed.vias[].route` 同样不写入 |
| `routed.plan` | — | 只留在 routed/report，不写入 design.json |

`design.pcb` 需要保持/设置：

```jsonc
{
  "mode": "routed",
  "place": { /* 原样保留，不要动布局 */ },
  "rules": { "clearance": 6, "trackWidth": 6, "edgeClearance": 12,
             "minDrill": 12, "minRing": 6, "minAngle": 45 },
  "tracks": [ /* 原有 +/或 router 的 tracks，去掉 route 字段 */ ],
  "vias":   [ /* 原有 +/或 router 的 vias，去掉 route 字段 */ ]
}
```

示例转换（Node，按需调整合并策略）：

```js
// 仅示意：按网络替换或追加；不要把 route 字段带进 design.json
const design = JSON.parse(fs.readFileSync('design.json', 'utf8'));
const routed = JSON.parse(fs.readFileSync('examples/esp32s3-led/routed.json', 'utf8'));
const nets = new Set(['USB_DP', 'USB_DN', 'MCU_DP', 'MCU_DN', 'LED_SIG0' /* ... */]);
design.pcb.mode = 'routed';
design.pcb.tracks = design.pcb.tracks.filter(t => !nets.has(t.net))
  .concat(routed.tracks.map(({ net, layer, width, points }) => ({ net, layer, width, points })));
design.pcb.vias = design.pcb.vias.filter(v => !nets.has(v.net))
  .concat(routed.vias.map(({ net, at, diameter, drill }) => ({ net, at, diameter, drill })));
fs.writeFileSync('design.json', JSON.stringify(design, null, 2));
```

### 1.1 合并还是替换？——先看“已有铜”

- **router 的 `input.json` 不包含既有 tracks/vias 障碍**（只有 pads、board/keepout、rules、nets）。因此：
  - 若 `design.json` 已有手工走线，**不要直接把 router 的线叠加到现有铜上并假设它避开了旧线**；router 看不到旧线，可能重叠/短路。
- **干净基线**：从 `pcb.mode: "placed-only"` / 空 `tracks,vias` 开始，用 router 重新布（至少替换待重布网络的全部旧线）；GND 铺铜另做。`examples/esp32s3-led/` 就是“从真实焊盘、无既有 copper”的信号网络选路示例。
- **增量/混合**：保留部分手工线时，按网络删除旧线后再加入 router 线（如上例），或由人工在客户端/几何上合并；合并后必须做完整本地 DRC + 客户端 DRC。当前没有“existing copper as obstacle”输入支持。
- **GND**：GND 通常由客户端铺铜 + 缝合孔承担，router 不布 GND 长线；不要让 router 的 GND 结果替代铺铜。
- 合并时注意重复/重叠：同一网络同层重叠通常可接受，但重复走线会浪费/可能形成细颈；不同网络重叠会被 DRC 抓出。先小范围（一个网络）验证合并流程。

### 1.2 线宽/规则一致性

- `design.json` 的 `nets.<NET>.width` 是 easyeda-eprj3 DRC 的**每网络下限**；实际走线可能更宽。**不要把下限直接改成最宽走线的宽度**，否则既有细段会触发 D002；如需提高下限，先同步改所有相关走线/neck。
- `router` 的 `input.nets` 可以写 `width`（默认走线）+ `minWidth`（硬下限）；具体以实际 `design.json` 和工艺规则为准。
- `pcb.rules` 只接受 6 个键：`clearance/trackWidth/edgeClearance/minDrill/minRing/minAngle`；不要写 `minTrack`/`edge`。
- 已有工程的 `project/` 可能处于中断构建状态；恢复时先重跑 `build --force`，且确认没有并发 build。

## 2. 构建、铺铜与复核流程

具体命令的路径前缀 `<easyeda-eprj3>` 指环境中已安装的 easyeda-eprj3 技能目录；不同版本的参数以该工具文档为准。

1. 用 `node scripts/route.js run` 生成并检查 `routed.json` / `report.json`，确认 `report.ok`。
2. 备份 `design.json` 与 `project/`，按 §1 把 `tracks/vias` 合并进设计。
3. 使用 `build.js --design design.json --dir <project> --force` 构建。
4. 清空旧铺铜并按设计重建 GND 铺铜；`build --force` 会清掉客户端铺铜，必须重新铺。
5. 运行 `netcheck`、`validate`、`ERC`、本地 DRC，再运行客户端 sch/PCB DRC 并核对连通性。
6. 需要 Gerber/BOM/CPL/截图时，按安装版 `easyeda-eprj3` / 客户端工具的导出说明执行。

整板案例 `examples/esp32s3-led-board/` 使用的专用脚本：

- `plan/strip-u1-padnets.js`：去除 U1 封装热过孔的 `PAD_NET` 条目（netcheck 用）；每次 `build --force` 后要重跑。
- `plan/finalize-board.js`：在客户端会话内调整规则并重建 GND 铺铜；对象是该案例的 PCB，换板不能直接照搬。

如果 `netcheck` 报差异，先确认是否漏掉该板专用的封装处理或构建快照不完整；不要把本地通过当作生产签核。

## 3. 验收清单

- [ ] `report.json` 中 `ok=true`，`failures=[]`；或明确列出未布/例外并获确认。
- [ ] `verification.connectivity`：所有应布网络 `connected`；`incompleteNets` 与计划一致；GND 为 `external-pour`。
- [ ] `verification.policy.exceptions` 每条都有原因；高速 via 仅连接器合并例外；电源 via 不超过预算。
- [ ] `bends{90,45,135}` 与 `byPattern` 已核对；90°/135° 有解释。
- [ ] `tests/run.js` 已跑；生成 `board.png/svg` 与 `board-eda.png` 并 review。
- [ ] `design.json` 合并后 netcheck 通过；build 报告无异常。
- [ ] GND 铺铜完成；客户端 DRC 0 error（或仅记录已知封装类假阳性等）；无 Netlist Error 假阳性。
- [ ] Gerber/BOM/CPL/截图导出并核对；USB/RF/电源/热等实物风险有验证记录。

## 4. 覆盖范围与不覆盖

| 覆盖 | 不覆盖 |
|---|---|
| 两点 relation/escape/45° 扇出、chamfered C-* 与旧 diagonal 模板、waypoints 自动倒角、via/层策略、本地校验；plan 拓扑；审核图 + EDA 风格图；示例与测试 | 自动布局；全自动多端/A* 通用布线；路径中段 via；自动差分对/等长/阻抗；铺铜/回流/热/EMC/RF；完整生产 DRC；客户端自动化（由工具/人工执行） |
| `design.json` 的 tracks/vias 映射与合并注意；构建/铺铜/DRC/导出流程 | 不替用户关闭/重启 EDA；不声称未执行的客户端验证 |
