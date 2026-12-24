# EasyEDA Pro CLI 官方教程与坐标 API 参考

本目录收录嘉立创EDA专业版（EasyEDA Pro）桌面客户端内置命令行客户端（CLI）的官方教程，供本仓库的 AI Agent 与工程师查阅坐标、几何、Source API、等待屏障和导出流程。

## 文件

| 文件 | 说明 |
|---|---|
| [`cli-for-ai.md`](cli-for-ai.md) | 官方教程原文（英文，完整版，逐字收录） |
| [`cli-for-ai.zh-CN.md`](cli-for-ai.zh-CN.md) | 中文精简阅读版；非官方译文，详细命令与 API 以原文和本机客户端为准 |

官方来源：<https://prodocs.lceda.cn/storage/texts/api/guide/cli-for-ai.md>；官方 `easyeda-cli` Skill：<https://github.com/easyeda/easyeda-cli-skill>（Apache-2.0）。

> CLI 本体是嘉立创EDA专业版桌面客户端的内置功能（国内版 `lceda-pro`，海外版 `easyeda-pro`），**不在本仓库中**；本仓库只收录教程，不分发客户端可执行文件或工具链源码。官方文档可能滞后于客户端，实际命令/API/设计文件字段以本机 `--help`、`doc api`、`doc format` 输出为准。

## 与本仓库的关系

本仓库的脚本生成设计数据（`design.json` / `wiring.json` / `plan.json` 等），再调用外部 `easyeda-eprj3` / `easyeda-cli` 工具链打开客户端、构建 `.eprj3`、校验、截图和导出。需要直接驱动 CLI 或使用 Source API 读写工程时，按本目录官方教程操作，并遵守以下约定。

## 坐标与几何要点

- **优先使用 Source API**：`SCH_SourcePrimitiveComponent`、`SCH_SourcePrimitiveWire` 等适合批量构建/修改原理图；速度快、几何精确，但**不会自动吸附或合并导线端点**，端点必须与真实几何完全一致。
- **不要自己计算引脚坐标**：用 `SCH_SourcePin.getGeometry()` 读取每个引脚的 `side`、`length`、`direction`、`bodyBBox`，再用返回的连接点写导线。焊盘/引脚数据同样必须来自真实工程或 `pcb_PrimitivePad` 等真实几何，不能按封装名手写。
- **单位与坐标**：
  - 原理图：单位为 10 mil，原点在图纸左下角，Y 向上，A4 为 1170 × 825；
  - PCB：单位为 mil，`layerId` `1` 为顶层、`11` 为板框层；
  - API 角度以逆时针为正；写原理图文件时 `COMPONENT.rotation` 与 API 角度的换算为 `(360 - API angle) % 360`。
- **等待屏障不要混用**：
  - Source 写入落盘：`SCH_SourceDocument.waitForPersistReady({ projectId, ... })`；
  - 画布/拓扑刷新（DRC、网表、区域查询、渲染前）：`SCH_Document.waitForAllDocsConsistent()`；
  - 项目树：`DMT_Project.waitForReady()`；
  - 文档页：`DMT_EditorControl.waitForDocumentReady(tabId)`。
- **不要在编辑器打开时并发直接改 `.eprj3`**：工程文件与编辑器双向同步，磁盘并发写入可能损坏工程。通过 CLI/Source API 修改，并在写后使用正确屏障。
- **批量与长代码**：批量放元件建议 20–25 个一批；`invoke` 的长代码用 `--code-file`，避免 Windows 命令行长度上限；数据/API 文档用 `--search` → `--class-name` → `--method-name` 渐进查询，避免一次导出庞大的 `doc` 命名空间。

## 使用建议

1. 先看 [`cli-for-ai.zh-CN.md`](cli-for-ai.zh-CN.md) 了解会话、Source API 与坐标要点。
2. 需要精确命令、参数、脚本示例或文件格式时，查 [`cli-for-ai.md`](cli-for-ai.md)，并以本机客户端的 `--help` / `doc` 输出核对。
3. 需要把官方 CLI 作为 Agent Skill 安装时，使用官方仓库 <https://github.com/easyeda/easyeda-cli-skill>；本仓库的 `jlc-product-engineer` / `jlc-schematic` / `jlc-pcb-route` 均依赖环境中的 `easyeda-eprj3`（以及可用的 `easyeda-cli`）完成真实工程构建与客户端复核。

官方文档与官方 Skill 的版权/许可归其作者所有；使用、修改或再分发时请遵循官方仓库的 LICENSE 与官方文档条款。
