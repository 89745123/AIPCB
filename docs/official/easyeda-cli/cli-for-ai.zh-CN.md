# EasyEDA Pro CLI for AI —— 精简版

> 来源：https://prodocs.lceda.cn/storage/texts/api/guide/cli-for-ai.md
> 官方原文（英文）见同目录 [`cli-for-ai.md`](cli-for-ai.md)；本文是中文精简阅读版，非官方译文。
> 注意：文档可能滞后于客户端，**以本机 `--help` 和 `doc` 命令输出为准**。

## 0. 一句话理解

嘉立创EDA专业版（EasyEDA Pro）桌面客户端内置了一个命令行客户端（CLI）。AI Agent 通过它打开编辑器会话、执行 JS 调用扩展 API，从而程序化完成画原理图、做 PCB、校验 DRC、导出网表/BOM/Gerber/STEP/截图，甚至生成订单链接。

- 可执行文件：国内版 `lceda-pro`，海外版 `easyeda-pro`。
- **仅桌面客户端**（推荐半离线/离线模式 + 本地 `.eprj3` 项目），网页版不支持。
- 所有命令返回统一 JSON：`{ ok, value, logs, durationMs }`；失败为 `{ ok:false, error:{code,message} }`。
- 例外：`invoke` 的 `ok:true` 只代表代码执行了，业务是否成功要看 `value`。

## 1. 核心概念

| 概念 | 说明 |
|---|---|
| Session（会话） | 一个编辑器窗口 = 一个会话。`open` 创建并返回 sessionId，后续命令都要带上 |
| Invoke | 在指定会话中执行一段 JS（async 函数体），从而访问全部扩展 API |
| Bridge | 本地桥接服务；同一时间只有一个 bridge 生效 |
| `.eprj3` | 文件夹形式的项目格式，与编辑器**双向同步**：编辑器保存即落盘，修改磁盘文件编辑器也会自动重读 |

典型流程：
```
检查环境 → 创建/打开项目 → 画原理图 → PCB 布局布线 → DRC → 导出 Gerber/BOM/贴片坐标 → 下单或交付文件
```

## 2. 环境与快速开始

```bash
easyeda-pro --help          # 第一行是产品名与版本
easyeda-pro doctor          # 探测 bridge，connected:false 表示没开编辑器
```
- 安装位置通常 `C:/Program Files/easyeda-pro/easyeda-pro.exe`，安装程序会把目录加进 PATH。
- 找不到就使用绝对路径或提醒用户安装，**不要自己下载安装客户端**。
- 半离线/离线模式数据目录默认 `%USERPROFILE%\Documents\EasyEDA-Pro`；路径白名单来自 `config.json` 的 `APP_PROJECT_DIR`（可多根）。写文件尽量放 `projects/<项目名>/` 下。

### 会话与命令速查

```bash
easyeda-pro open [--path <项目.eprj3>] [--headless true]   # 打开窗口并返回 sessionId
easyeda-pro session list                                    # 列出会话
easyeda-pro session close --session <id> --destroy          # 关闭并用 --destroy 销毁窗口
easyeda-pro session abort --session <id>                    # 强制杀死（丢未保存修改，最后手段）
easyeda-pro mode query / mode switch --target half_offline|offline
easyeda-pro functions --session <id>                        # 列出该会话已知扩展
```

- CLI 打开的窗口务必带 `--destroy`，避免窗口堆积；**用户自己开的窗口不要关**。
- 打开项目不会自动打开页面。要操作文档层图元/自动布线，先 `DMT_EditorControl.openDocument()` 打开目标页/PCB，再 `waitForDocumentReady(tabId)`。

### 查询文档

```bash
easyeda-pro doc api                                            # 所有类/接口/枚举
easyeda-pro doc api --search <keyword>                         # 按关键词找类/方法
easyeda-pro doc api --class-name DMT_Project                   # 类的全部方法
easyeda-pro doc api --class-name DMT_Project --method-name createProject   # 方法签名+示例
easyeda-pro doc api --class-name EPCB_LayerId                  # 枚举值
easyeda-pro doc external --session <id>                        # 扩展注入的外部 API
easyeda-pro doc format [--class-name <类型>] [--search <kw>]   # 设计文件格式字段定义
```

- 类名前缀：`DMT_` 项目/文档树/编辑器控制，`SCH_` 原理图，`PCB_` PCB，`LIB_` 器件库，`SYS_` 系统，`E*` 枚举。
- 类结果的 `callPath` 是它在 `eda` 对象上的属性名（如 `dmt_Project` → `eda.dmt_Project.createProject(...)`）。
- 很多方法自带可运行 `example`，没有的话按参数类型推导。
- `doc api --search` 用英文关键词。

### invoke 执行 JS

```bash
easyeda-pro invoke --session <id> --code "return 1 + 1"
easyeda-pro invoke --session <id> --code-file probe.js
easyeda-pro invoke --session <id> --code-file -            # 从 stdin 读
easyeda-pro invoke --session <id> --args '{"a":1}' --code 'const a=__CLI__.args; return a.a'
```

| 选项 | 说明 |
|---|---|
| `--timeout` | 单次调用超时 ms（1–86400000，默认 60000）。超时**不会中断**代码执行，只丢弃迟到结果 |
| `--code-file` | 大段代码用文件；`--code` 受系统命令行长度限制（Windows ~32KB，超了 `ENAMETOOLONG`） |
| `--args` | JSON 对象传入，代码里从 `__CLI__.args` 读取 |

- 代码是 **async 函数体**：可直接 `await`，用 `return` 返回结果（自动序列化 JSON）。
- 每次 `invoke` 是全新函数体，**变量不跨调用保留**；每次重新取上下文或用 `--args` 传。
- 路径用正斜杠 `C:/...`，避免转义与 shell 混淆。
- 批量放元件按 20–25 个一批，留足超时余量。

### 文件读写与返回值处理

- 导出 API 常返回 `File`/`Blob`（截图、BOM、STEP、网表）。要经 JSON 返回先转 Base64（`FileReader.readAsDataURL` 取逗号后部分）。
- 写文件用 `eda.sys_FileSystem.saveFileToFileSystem(uri, fileData, fileName?)`：
  - `uri` 以 `/` 结尾视为目录，由 `fileName` 决定文件名；否则 `uri` 即完整文件名。
  - **没有 force 参数**，返回 boolean；同名已存在不会覆盖而是返回 `false`，需要先 `deleteFileInFileSystem(uri)` 或换目录。
- 其它常用：`readFileFromFileSystem`、`listFilesOfFileSystem(folder, recursive?)`、`deleteFileInFileSystem(uri, force?)`、`getProjectsPaths()`、`getEdaPath()`、`getLibrariesPaths()`。

### MCP 模式

```bash
easyeda-pro --mcp stdio
easyeda-pro --mcp http --port 3030 --host 127.0.0.1 --token <token> --cors <origin>
```
对外暴露时务必显式 `--host` 并设置 `--token`。

## 3. 工作流 A：用扩展 API 画原理图（推荐）

示例电路：VCC 经 R1(1k) 到 MID，MID 经 R2(10k)+C1(100n) 到 GND，R3(1k) 并联在 VCC-GND。

**关键原则：优先用 Source API**（`SCH_SourceDocument` / `SCH_SourcePrimitiveComponent` 等）——快、不每写一次就重绘、几何精确，但**不会自动吸附/合并导线端点，端点必须完全匹配**。

### 步骤

1. `open` 拿 sessionId。
2. 建项目：
```javascript
const uuid = await eda.dmt_Project.createProject('MyBoard','my-board',undefined,undefined,'desc',undefined,EDMT_ProjectFileFormat.EPRJ3);
await eda.dmt_Project.openProject(uuid);
await eda.dmt_Project.waitForReady();
const schUuid = await eda.dmt_Schematic.createSchematic();
const pageUuid = await eda.dmt_Schematic.createSchematicPage(schUuid);
const pcbUuid = await eda.dmt_Pcb.createPcb();
await eda.dmt_Board.createBoard(schUuid, pcbUuid);
await eda.dmt_Project.waitForReady();
```
3. 搜索器件：`eda.lib_LibrariesList.getSystemLibraryUuid()` 取系统库，`eda.lib_Device.search(keyword)` 搜索（模糊匹配，精确料号用 `getByLcscIds()` / `searchByProperties()`，批量用 `batchSearchDevices()`）。半离线模式下系统库会联网，含真实器件与 LCSC 编号。
4. 放元件（Source）：
```javascript
const p = await eda.dmt_Project.getCurrentProjectInfo();
const ctx = { projectId: p.uuid, schematicName: p.data[0].schematic.name, pageName: p.data[0].schematic.page[0].name };
const r = await eda.sch_SourcePrimitiveComponent.add({ ...ctx, libraryUuid: LIB, name: '0603WAF1001T5E', x: 400, y: 610, designator: 'R1', rotation: 90, mirror: false });
const id = r.value.primitiveId;
const geo = await eda.sch_SourcePin.getGeometry({ ...ctx, primitiveId: id }); // 引脚连接点
```
   - **绝不自己算引脚坐标**，一律用 `getGeometry()`（返回 `side/length/direction/bodyBBox`）。
   - `x/y` 是器件锚点不是本体中心；需要判断本体范围先 `LIB_Symbol.getGeometry(...)`。
   - 不要把内部键（`Symbol`/`Device`/`Footprint`/`Unique ID` 等）放进 `properties`，会被拒绝。
   - 网络标签也走 Source：`eda.sch_SourcePrimitiveComponent.addNetFlag({ ...ctx, type:'Power'|'Ground', net:'VCC', x, y, rotation, mirror })`，字段以 `doc api` 为准。
5. 连线：`eda.sch_SourcePrimitiveWire.add({ ...ctx, line:[x1,y1,x2,y2,...], net? })`。
   - 导线只能水平/垂直；T 形连接需先把已有线拆成两段；线只是跨过引脚不算连接。
   - 端点必须与 `getGeometry()` 结果完全一致。
6. 等待与校验（**四种屏障不要混用**）：
| API | 等待什么 | 用途 |
|---|---|---|
| `SCH_SourceDocument.waitForPersistReady({projectId, docIds?, timeoutMs?})` | Source 数据落盘（pendingDocs 空且 pendingManifest false） | 写 Source 后、要读磁盘 `.esch2`/`.epcb2` 前。默认 30000，最大 120000；`PERSIST_TIMEOUT` 可加大重试；云项目返回 `{notApplicable:true}` 视为成功 |
| `SCH_Document.waitForAllDocsConsistent()` | 画布/拓扑重建 | DRC、网表、区域查询、渲染前 |
| `DMT_Project.waitForReady()` | 项目树填充 | `createProject`/`openProject` 之后 |
| `DMT_EditorControl.waitForDocumentReady(tabId)` | 文档/标签页打开完成 | `openDocument()` 之后 |
   - Source `add/update` 返回 `ok:true` 仅表示写入 Source 数据；网表/DRC/区域查询约 1 秒异步刷新，快照旧了等一等重试，不要当写失败。
   - 写后想立即验证：用 Source 的 `get`/`getGeometry`。
7. DRC：`eda.sch_Drc.check(true, false, true)` 返回违规数组，最后一个参数 `false` 返回布尔。参数说明：`strict` 恒为 `true`，`userInterface` 脚本传 `false`，`includeVerboseError` 控制详细/布尔。DRC 前先 `save()` + `waitForAllDocsConsistent()`。
8. 导出：
   - 网表：`eda.sch_ManufactureData.getNetlistFile(name, 'Protel2')` → `File`，`.text()` 读取。
   - BOM：`eda.sch_ManufactureData.getBomFile('BOM','csv'|'xlsx')`（同料号自动合并成一行并累计数量）。
   - 截图：`DMT_EditorControl.getCurrentRenderedAreaImage(tabId)` 或整页 `eda.sch_ManufactureData.getPngFile(name, {width:1400})`。
9. 保存：`eda.sch_Document.save()` / `eda.pcb_Document.save()`。`.eprj3` 保存后立即同步到磁盘。

### PCB 设计（8.12 摘要）

```javascript
const pcbUuid = (await eda.dmt_Project.getCurrentProjectInfo()).data[0].pcb.uuid;
const pcbTabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId);
const poly = eda.pcb_MathPolygon.createPolygon([40,-340,'L',400,-340,400,-120,40,-120,40,-340]);
await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);   // 11 = 板框层
await eda.pcb_Document.importChanges(undefined, true);              // 从原理图导入变更，force 跳过确认
const route = await eda.pcb_Document.startAutoRouting({ optimization: 2 }); // 2 = ULTRA_FAST
// 轮询 getAutoJobStatus(jobId) 直到 completed/failed/canceled；getAutoJobLog(jobId) 拿日志
await eda.pcb_Document.zoomToBoardOutline();
await eda.pcb_Document.save();
```

- 布局坐标要自己算（网格或按功能块分组），用 `PCB_PrimitiveComponent.create()/modify()`。
- 超快引擎（`optimization:2`）下 `RoutingNets/cornerStyle/layers/ignoreNets` 被忽略，布线范围来自 `engineConfig.classes`/`skipNets`；非法 layer 字段直接 `INVALID_PARAM`。
- 自动布线任务超时、失败或 `cancelAutoJob()` 都会丢弃结果，只有 `completed` 才提交。
- 批量编辑用命令组：`pcb_Document.beginCommandGroup/commitCommandGroup/rollbackCommandGroup`；先 `getAll(...)` 读现状再增量改。
- 布线后 `eda.pcb_Drc.check(true,false,false)`；失败用 `pcb_Drc.checkDetailed()` 看详情。
- 注意：`SCH_Document.waitForAllDocsConsistent()` 只在原理图编辑器激活时可用；PCB 激活时返回 `ok:false, timeout:false`，表示“不可用”，不是超时。
- 单位/坐标：原理图 10mil、原点在图纸左下角、Y 向上、A4 = 1170×825；PCB 单位 mil，`layerId` 1=顶层，11=板框层。API 角度逆时针为正；原理图文件里 `COMPONENT.rotation = (360 - API角度) % 360`，PCB 的 `COMPONENT.angle` 与 API 一致。

### 制造文件导出与下单

```javascript
const dir = '.../projects/MyBoard/outputs/';
await eda.sys_FileSystem.saveFileToFileSystem(dir, await eda.pcb_ManufactureData.getGerberFile('MyBoard-Gerber'));
await eda.sys_FileSystem.saveFileToFileSystem(dir, await eda.pcb_ManufactureData.getBomFile('MyBoard-BOM','xlsx'));
await eda.sys_FileSystem.saveFileToFileSystem(dir, await eda.pcb_ManufactureData.getPickAndPlaceFile('MyBoard-PnP','csv'));
// 还有 get3DFile(STEP)、getPdfFile、getNetlistFile、getInteractiveBomFile
```
- 下单 API 静默执行（无弹窗、跳过 DRC、自动确认），会生成**真实订单数据**，返回订单页 URL 或 `undefined`：
  - `pcb_ManufactureData.getPcbOrderUrl()` / `getLayoutOrderUrl()` / `get3DShellOrderUrl()`
  - `pcb_ManufactureData` 或 `sch_ManufactureData` 的 `getComponentsOrderUrl()` / `getSmtComponentsOrderUrl()`
- **打开订单页前先征得用户确认**；编辑器不会自动打开，要 `eda.sys_Window.open(url, '_blank')`（同步，无返回值）。
- 不要用 beta 的 `place*Order` 交互式 API；不需要操作账号时导出文件交付即可。
- 这部分 API 尚属 beta，方法名以 `doc api --class-name PCB_ManufactureData` 为准。

### 工作流 A 检查清单

1. 大段脚本用 `--code-file`；CLI 默认开放全部权限。
2. 路径用 `/`，写之前确认目标在 `APP_PROJECT_DIR` 内。
3. `sch_SourcePrimitiveComponent.add()` 放元件 → `sch_SourcePin.getGeometry()` 读引脚。
4. `sch_SourcePrimitiveWire.add()` 连线，端点精确匹配（不吸附、不合并）。
5. 立即用 Source `get`/`getGeometry` 验证，`ok:true` 不等于业务成功。
6. 选对屏障：落盘 / 画布 / 项目树 / 标签页（见上表）。
7. 元件多时分批 20–25 个。
8. 每步关键返回值存盘留证据。
9. 完成后 `save()` 并验证磁盘产物（对象数、DRC、截图）。
10. 导出 Gerber/BOM/贴片坐标；如需下单，除非用户明确确认，否则只返回 URL。
11. 结束用 `session close --destroy`，别关用户自己开的会话。

## 4. 工作流 B：直接生成 `.eprj3` 文件

两种方式可混合：用 API 建项目骨架/收集器件，用脚本直接生成业务记录。

### 文件结构与记录格式

```
MyBoard/
├── MyBoard.eprj3          # 项目索引与元数据
├── sch/<schematic>/<page>.esch2
└── pcb/<pcb>.epcb2        # （目录结构以实际磁盘为准）
```

- 记录格式：每行一条记录，行尾 `|` + `LF`，`||` 前为 shell 头。字段包括 `type`、`ticket`、`id`、`body`。
- `id` 通常是随机 16 位小写十六进制，但还有 keyed/singleton/composite/panel 等形式，别只按长度/字符集校验。
- 原理图常见类型：`DOCHEAD META COMPONENT ATTR WIRE LINE TEXT`；PCB 常见：`DOCHEAD META COMPONENT ATTR PAD_NET NET POLY LINE LAYER RULE`。
- 多文档结构：一个 `.esch2` 是多个 `DOCHEAD` 文档的序列（SYMBOL → FOOTPRINT → DEVICE → BLOB → SCH_PAGE）。`.eprj3` 没有独立项目库，器件以独立文档嵌入。写入顺序必须与编辑器一致。

### 写法要点

1. 先用 API 建项目骨架（`createProject` + `openProject`），避免手写索引文件。
2. 器件库文档（`SYMBOL/FOOTPRINT/DEVICE`）**必须从编辑器实际导出中收集**，不要手写。
3. 业务记录手写，写前逐字段读 `doc format --class-name <类型>`（很多字段 `required:true`）。
4. 三条规则：
   - `COMPONENT.partId` 必须指向某个 `SYMBOL` 文档中的 `PART` 行 id（形如 `0603WAF1001T5E.1`）；
   - `id` 文档内唯一；
   - `ticket` 文档内唯一，且组件 `ticket` 必须小于自己属性的 `ticket`。
   - 原理图的 `COMPONENT.attrs` 恰好六个键（DeviceName/Devices/FootprintName/Footprints/SymbolName/Symbols，磁盘上各为 JSON 字符串）。
5. 写盘前/打开前校验：`easyeda-pro format validate --file path/to/P1.esch2`
   - 校验结构、JSON、文档头、必填字段、跨原子引用与分组；有问题时 `value.ok:false`（顶层 `ok` 仍可能为 true）。
   - `--lenient` 把缺失必填字段降级为警告；`--no-schema` 跳过逐字段检查；`--max-problems <n>` 限制条数。
6. 自定义静态检查：`partId` 存在于 PART 集合、`Symbol`/`Device` 指向存在文档 uuid、线圈（导线）正交且 `lineGroup` 指向存在的 `WIRE`。
7. 写入后编辑器会重新加载；用 `waitForAllDocsConsistent()` / `waitForDocumentReady(tabId)` 等待，再验证对象数、DRC、截图。数量不对就重写。
8. `.eprj3` 双向同步是即时的，编辑器保存后磁盘文件可作对照基准。

PCB 文件额外一层：焊盘到网络的映射。
- `PAD_NET` 的 id 是 `["PAD_NET", <组件id>, <焊盘号>, <焊盘本地id>]`，最后一项要匹配 `FOOTPRINT` 文档里 `PAD` 行的 id。
- `pinSwapInfo` 键是 `<组件id><焊盘本地id>`；`ATTR` id 是 `<组件id><本地id>`（如 `e0`、`e15`、`e16`）。
- 板框 `POLY` 用 `layerId: 11`。
- 建议：板模板记录（LAYER/RULE/PREFERENCE/PRIMITIVE…）原样复用编辑器生成的；库文档从导出收集；手写 NET/COMPONENT/ATTR/PAD_NET/POLY/LINE 并校验引用。
- 写后验证组件数、走线数、`PCB_Net.getAllNetsName()`、PCB DRC、渲染截图。

## 5. 两种方式选择

| | 走扩展 API | 直接写 `.eprj3` |
|---|---|---|
| 学习曲线 | 低 | 中（需先读格式参考） |
| 适合 | 交互操作、校验、导出、自动化测试 | 批量生成、代码审查、Git 管理、AI 直接生成项目 |
| 器件库 | 编辑器内置，可直接搜 | 需从导出中收集 |
| 版本控制 | 通过编辑器改，磁盘最终也是纯文本，但难以审查批量改动 | 纯文本，可逐行 diff |

推荐混合流程：
```
API 建项目 → API+读盘收集库文档 → 脚本生成业务记录 → 写盘 → 等待重载 → API 校验（DRC/网表/BOM/截图）
```

## 6. 常用 API 速查

| 领域 | 类 | 常用方法 |
|---|---|---|
| 项目 | `DMT_Project` | `createProject` `openProject` `getCurrentProjectInfo` `waitForReady` |
| 板/图 | `DMT_Board` `DMT_Schematic` `DMT_Pcb` | `createBoard` `createSchematic` `getAllBoardsInfo` |
| 编辑器 | `DMT_EditorControl` | `openDocument` `waitForDocumentReady` `zoomToAllPrimitives` `getCurrentRenderedAreaImage` |
| 器件库 | `LIB_LibrariesList` `LIB_Device` | `getSystemLibraryUuid` `search` |
| 原理图 Source | `SCH_SourcePrimitiveComponent` | `add` `addNetFlag` `update` `updateAttribute` `replace` `remove` `removeNetFlag` `get` |
| | `SCH_SourcePrimitiveWire` | `add` `remove` `removePinWires` |
| | `SCH_SourcePrimitiveAttribute` | `addNetLabel` `updateNetLabel` `removeNetLabel` |
| | `SCH_SourcePin` | `getGeometry` `setNoConnect` |
| | `SCH_SourcePrimitiveArc/Circle/Polygon/Rectangle/Text` | 增删图元 |
| | `SCH_SourceDocument` | `getPersistState` `waitForPersistReady` `getFunctionGroups` `transformFunctionGroup` `removeFunctionGroup` |
| 画布等待 | `SCH_Document` | `waitForAllDocsConsistent` `save` `getElementsInRegion` |
| 检查/导出 | `SCH_Drc` `SCH_ManufactureData` | `check` `getNetlistFile` `getBomFile` `getPngFile` |
| PCB/DMT Source（@alpha，方法不在 `doc api`） | `PCB_SourcePrimitiveComponent` `DMT_SourceProject` `DMT_SourceSchematic` `DMT_SourcePcb` `DMT_SourceBoard` `SCH_SourceDrc` | 用前以本机客户端验证，不要照抄文档签名 |
| PCB 图元 | `PCB_PrimitiveComponent` `PCB_PrimitiveLine` `PCB_PrimitivePolyline` | `create` 等 |
| PCB 文档 | `PCB_Document` | `save` `importChanges` `startAutoRouting` `getAutoJobStatus` `getAutoJobLog` `cancelAutoJob` `zoomToBoardOutline` |
| PCB 检查/导出 | `PCB_Drc` `PCB_ManufactureData` `PCB_Net` | `check` `checkDetailed` `getGerberFile` `getBomFile` `getPickAndPlaceFile` `get3DFile` `getAllNetsName` |
| 下单 | `PCB_ManufactureData` / `SCH_ManufactureData` | `getPcbOrderUrl` `getComponentsOrderUrl` `getSmtComponentsOrderUrl` `getLayoutOrderUrl` `get3DShellOrderUrl` |
| 文件 | `SYS_FileSystem` | `saveFileToFileSystem` `readFileFromFileSystem` `listFilesOfFileSystem` `deleteFileInFileSystem` `getProjectsPaths` `getEdaPath` `getLibrariesPaths` |
| 环境 | `SYS_Environment` | `isClient` `getEditorCurrentVersion` `getUserInfo` |

## 7. 排错速查

| 症状 | 处理 |
|---|---|
| 命令找不到 | 用绝对路径或把安装目录加进 PATH |
| `doctor` 连不上超时 | 没开编辑器；打开客户端或用 `open` 建会话 |
| `versionMatch:false` | 重启编辑器；仍不行升级客户端 |
| `invoke` `ok:true` 但结果不对 | `ok` 只表示执行；查 `value`、sessionId、是否有项目/文档打开 |
| 文件写不进去/看不到 | 路径不在白名单；用 `getProjectsPaths()` 查到根再写到 `projects/<项目>/` 下 |
| 导出同名文件失败 | `saveFileToFileSystem` 不覆盖；先删除旧文件或换目录 |
| `invoke` 超时 | 提高 `--timeout` 并拆分大操作（超时后代码仍在跑） |
| `ENAMETOOLONG` | 源码超命令行限制，改用 `--code-file` |
| 格式字段对不上 | 文档可能过期，重新 `doc format --class-name <类型>` |
| help 与文档不一致 | 以本机 `--help` 为准 |

### Shell 注意事项
- 推荐用 bash（Git Bash 下可直接运行并正常捕获 stdout）。
- **PowerShell 不捕获该程序 stdout**：`$x = & easyeda-pro --help` 或重定向都拿不到输出；用 bash，或 `| Out-String` / `Start-Process -Wait -RedirectStandardOutput`。
- 含空格的路径加引号。

## 8. 安全与协作提醒

- 执行前与用户确认：目标项目目录、要建/导出什么、是改现有项目还是新建、需要用户决定的命名/描述等（不要自己编）。
- 提醒用户 GUI 专属操作（如导入 `.eext` 扩展）只能由用户本人完成，在线版不支持。
- 不要并发直接改 `.eprj3` 文件（编辑器双向同步会竞争并可能损坏项目）。
- 下单前确认；不要擅自关闭用户打开的会话。

## 9. 最小完整脚本骨架

```bash
#!/usr/bin/env bash
set -e
L="easyeda-pro"
S=$($L open | python -c "import sys,json;print(json.load(sys.stdin)['value']['sessionId'])")
$L invoke --session $S --code-file step1_create_proj.js
$L invoke --session $S --code-file step3_place_source.js
$L invoke --session $S --code-file step4_flags_source.js
$L invoke --session $S --code-file step5_wire_source.js
$L invoke --session $S --code-file step6_verify_source.js
$L invoke --session $S --code "await eda.sch_Document.save(); return true;"
$L invoke --session $S --code "const r = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 }); if (!r || !r.ok) throw new Error('docs not consistent'); return r.ok;"
$L invoke --session $S --code-file step6b_drc.js
$L invoke --session $S --code-file step7_netlist.js
$L invoke --session $S --code-file step8_bom.js
$L invoke --session $S --code-file step9_shot.js
$L session close --session $S --destroy
```
