# examples 状态说明

- `esp32s3-led-clean/`：**当前默认风格**（短桩 + 标签；LED_CHAIN 的 5V/GND 为 `busNets` 总线）的
  5 页完整示例。`before/` 是旧画法截图（U 形远路/标签叠放/长线），`after/` 是新画法；含
  `design.json`、`wiring.json`、`design-final.json`、`label-anchors.json`、完整 `project/`、
  `netlist-audit.json`、`verification.json`。所有验证见 README/verification。
- `clean-mcu/`：单页 MCU 对照示例（端口贴脚直连、SW 1-2 tie、短桩+标签、GND/3V3 电源符号）；
  `before/3_MCU-old.png` 为旧图，`3_MCU.png` 为当前图；含项目/验证/README。
- `esp32s3-audio-block/`、`esp32s3-audio-mcu/`：早期框图与旧 interface-map（SHORT + 叠标签）
  示例，未改动，作为历史/兼容参考。新设计请走 `wire + clean + audit`。

规则与实测见 `references/clean-wiring-and-labels.md`；参考图在 `references/assets/`。
