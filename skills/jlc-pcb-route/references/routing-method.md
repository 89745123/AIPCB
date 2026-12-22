# 布线方法（routing method）

本文是 `jlc-pcb-route` 的形式化说明：两点关系、escape/45° 扇出、默认 chamfered 与旧 diagonal 模板、waypoints、代价/风格、层/线宽/过孔策略、障碍检查、回退、多焊盘网络、校验规则，以及设计依据与边界。实现位于 `scripts/lib/{model,templates,router,clearance,verify}.js`；**若本文与代码/实际 `report.json` 不一致，以实际代码与报告为准**。

## 0. 设计依据、坐标与对象

### 0.1 用户示范图 → 默认风格

用户在看早期“大对角线”结果后补充了两张示范图，并明确“要像这样子”：

- **图1**：**长竖线 → 短 45° 倒角 → 长横线**（正交走线 + 拐角小倒角，不是一条大斜线）。→ 默认 `C-VH`。
- **图2**：密集板里**成排走线**用 **45° 倒角 / 45° 扇出**、**顶层/底层分层**（顶红/底蓝）。→ `C-VH/C-HV/C-VV/C-HH`、`exit/escape` 的 `NE/NW/SE/SW` 45° 扇出、top/bottom 层策略。

因此实现把默认 `style` 改为 **`chamfered`**：

- 走线主体是长竖/长横（H/V），拐角用默认 **25 mil 的短 45° 倒角**（`chamfer` 可调），不是最大对角线；
- 45° 只出现在拐角/扇出，不会为了“斜”而斜；
- 旧的大对角线族（`V45/45H/H45/45V/V45H45V/H45V45H`）保留，但**仅在 `--style diagonal` 或旧风格（vertical-first/shortest/strict-vertical-first）下生成**，作为可选的另一套审美/长度取向；
- 手写 H/V 干线用 `waypoints`，每个 90° 拐角自动切 45° 倒角。

### 0.2 坐标、对象与单位

- 单位：**mil**；坐标 **x 向右、y 向上**（EasyEDA Pro PCB 约定）。mm × 39.3701 = mil。
- 2 层板：`layer: 1` = Top，`layer: 2` = Bottom；4 层时外层为 `[1, N]`，内层为 `2..N-1`。
- 输入对象：
  - 焊盘：`{id, ref, num, net, x, y, w, h, layer, exit?}`；矩形近似，`(x,y)` 为中心，`w/h` 尺寸，`layer` 是焊盘所在铜层；`exit` 可为 8 方向（含 45°）。
  - 禁铜区：矩形 `{name, x1, y1, x2, y2, layers?}`；无 `layers` 视为所有层。
  - 走线：`{net, layer, width, points:[[x,y],...], route?}`；Y 向上、mil。
  - 过孔：`{net, at:[x,y], diameter, drill, route?}`；通孔（贯穿所有层）。
- 端点：
  - **焊盘端点**：`"U1.14"`（`ref.num`，也接受 `pads[].id`）；带焊盘几何、层、出口、escape stub。
  - **坐标端点**：`[x,y]`；无焊盘、无 stub；层 = route `layer`（省略时用网络 `preferLayer`），用于干线分支/连接点，**不会自动产生 via**。
- 板框：`[0, width] × [0, height]`；`edgeClearance` 从板边向内量到铜边。

## (a) 两点关系提取

`analyzeRelation(A, B, exitA, exitB)` 计算两端点中心的相对关系（用焊盘/端点中心，不用 escape 端点）。CLI：

```powershell
node scripts/route.js relation --input <input.json> --from U1.14 --to R3.2
```

输出 `{from:{id,x,y,exit,layer}, to:{...}, relation:{...}, templates:[...]}`；`templates` 即 `relation.recommended`。`relation` 字段：

| 字段 | 含义 |
|---|---|
| `dx`, `dy` | `B.x−A.x`、`B.y−A.y`（mil，2 位） |
| `dist` | 欧氏距离（mil） |
| `axis` | 分类容差 `relTol = max(1.5, 0.01·max(|dx|,|dy|))`：`vertical`（`|dx|≤relTol` 且 `|dy|>relTol`）、`horizontal`（`|dy|≤relTol` 且 `|dx|>relTol`）、`coincident`（两者都 ≤relTol）、否则 `diagonal`。连接器几何对齐另用更严的 `TOL=0.75 mil`，所以 `same-row` 仍可能因 ~1 mil 偏差走 45° |
| `relation` | `same-column` / `same-row` / `coincident` / `diagonal` |
| `quadrant` | `NE/NW/SE/SW`（对角）、`E/W`（水平）、`N/S`（垂直）；重合为 `null` |
| `delta` | `{x:|dx|, y:|dy|}` |
| `is45` | 对角且 `||dx|−|dy|| ≤ max(2, 0.02·max(|dx|,|dy|))` |
| `exits` | `{from, to}`：已解析出口，可为 `E/W/N/S` 或 **`NE/NW/SE/SW`** |
| `facing` | `{from, to}`：`dot(exit, unit(指向对方))` 保留 2 位；`+1` 正对，`0` 垂直，`-1` 背向；45° 出口为 `±√2/2` 等 |
| `recommended` | **旧 diagonal 族**的指导序列（不是默认 chamfered 的硬清单）：对齐 → `straight`；对角按 `ay≥ax` 给 `V45,V45H,H45,H45V`（反序对称）；`ax,ay≥2` 给 `V45H45V,H45V45H`；最后 `L_VH,L_HV`。默认 chamfered 由代价重新选 `C-*`；`auto` 可选出与 `recommended` 不同的 pattern |
| `direction` | `{x:sign(dx), y:sign(dy)}` |

**出口方向**：

- 输入可写 `E/W/N/S`、`NE/NW/SE/SW` 或 `[dx,dy]`；`[dx,dy]` 近似 45°（`||dx|−|dy||≤0.05`）时吸附为对角，否则吸附主轴。
- 未给定时，由同一器件所有焊盘 bbox 中心推导（仅主轴）：`dx=(x−cx)/halfW`、`dy=(y−cy)/halfH`；`|dx|≥|dy|` 取东/西，否则北/南。**图2 的 QFP 扇出**需给引脚写 45° `exit`，或靠 router 的自动 45° pull-out（见 b.3）。
- `relation` 只做分析；“出口是否被锁/扇出是否自动”由 plan `escape` 决定。

## (b) Escape / 拉出 / 45° 扇出

### b.1 定义

焊盘中心沿出口方向到“焊盘边缘 + `escapeExtra`”的短线段，连接器两端各一条。对 45° 方向，焊盘边缘按射线与矩形边界的交点算：

```
half = min( hw/|dir.x| (若 dir.x≠0), hh/|dir.y| (若 dir.y≠0) )    // 射线到矩形边界的距离
E    = pad.center + dir × (half + extra)
```

- `escapeExtra` 默认 20 mil（`rules.escapeExtra`）；可被网络/route/CLI 覆盖。
- 焊盘层 stub `[pad.center, E]` 写入 `routed.tracks`；若连接层与焊盘层不同，`E` 处有 via（b.5）。连接器从 `E` 开始。
- 坐标端点不生成 stub，`E` 即坐标自身。
- **45° 扇出**就是 `dir` 为 `NE/NW/SE/SW` 的 escape：从 QFP/连接器焊盘斜向拉出，再进入 C-* 模板，得到图2 的成排扇出（如 U4 的 DP/DN tie：`escape from NE extra 0 / to SE extra 0`，2×45°、0×90°、99.16 mil）。

### b.2 候选顺序（`_escapeVariants`）

1. **主出口**：显式 `escape.from/to.dir` 优先；否则 `input.pads[].exit`；否则自动推导方向。主出口 + `baseExtra`（显式 `extra` 或 `rules.escapeExtra`）排第一。
2. **其它 7 个方向**：按“与指向目标方向的对齐度”排序，先各配 `baseExtra`。
3. **更多 extra**：`baseExtra×2/3/4`、`round(baseExtra/2)`、`0`（去重）依次与主出口/其它方向组合。
4. 每个候选先检查 stub 间距/板边/禁铜（`_stubClear`）。
5. **显式锁定**：如果 route 写了 `escape.from/to.dir`，`buildSet` 只保留该方向 + 该 extra（`evs[0]`），**不自动改斜出**，也不做 pass 1b 的其它方向尝试。

### b.3 pass 1b：短拉出 / 45° 扇出（图2 的关键）

默认出口之外，router 为每个焊盘构造一个“扇出候选集”（`buildSet`）：

- 默认方向：`extra ∈ {baseExtra, round(baseExtra/2), 0}`；
- 45° 方向：所有 `NE/NW/SE/SW` 中**指向目标**（对齐度 > 0.25）的方向，配同样的 `extra ∈ {baseExtra, half, 0}`；
- 只保留 stub 合法的候选；显式 `escape.dir` 时集合只有锁定项。

**pass 1b** 在默认组合（pass 1）之后运行：枚举扇出候选集的组合（跳过默认组合），按总代价选最优；只有当它比 pass 1 更便宜时才替换。因此：

- 默认 20 mil 竖/横拉出仍可用；若短拉出/45° 扇出总长度+折角更优，就会选它（DP/DN tie、LED 链、CC、EN/BOOT 均出现 45° 扇出）。
- 显式 `escape.dir` 锁定后不会自动斜出（示例 `dp_ser/dn_ser` 锁定 N/S/E；`led_sig0` 锁定 W0/N20；`en_c8` 锁定 E20/E20）。
- 若默认出口被挡/扇出代价高，pass 1b 可能直接给出可行解；仍无解才进 pass 2（全 escape 候选）和 pass 3（通道 detour）。

**注意**：stub 与连接器在 `E` 处的方向差会产生 90°/135° 折角（示例 `dp_merge`、`led_sig0` 的 90°，`en_c8` 的 135°）；这些会计入 `bends` 与代价。扇出/出口的选择要看**整条 track**，不是只看模板名。

## (c) 模板几何

记 `Ea`、`Eb` 为两 escape 端点；`dx=Eb.x−Ea.x`、`dy=Eb.y−Ea.y`；`ax=|dx|`、`ay=|dy|`；`sx=sign(dx)`、`sy=sign(dy)`（0 取 +1）；`TOL=0.75 mil`。以下以“目标在右上”书写，其它象限代入 `sx/sy`（镜像）。`chamfer` 记作 `c0`（默认 25；route `chamfer` > router `--chamfer` > `rules.chamfer`）。

### c.1 默认 chamfered（`style: "chamfered"`）

**对齐**：`ax≤TOL` 或 `ay≤TOL` → 只生成 `straight-V`/`straight-H`（直接连）。

**非对齐**（`ax,ay>TOL`）生成以下候选；`simplify` 合并共线点：

| 模板 | 路径与公式 | 折角 | 何时选 |
|---|---|---|---|
| `L_HV` | `[Ea, (Eb.x, Ea.y), Eb]`：水平后垂直 | 1×90° | 仅回退/强制（90° 罚 12，高速 8） |
| `L_VH` | `[Ea, (Ea.x, Eb.y), Eb]`：垂直后水平 | 1×90° | 仅回退/强制 |
| **`C-VH`**（图1） | 下式；长竖 → 短 45° → 长横 | 2×45° | 竖向为主/默认 chamfered 主模板 |
| **`C-HV`** | 下式；长横 → 短 45° → 长竖 | 2×45° | 横向为主；H-first +1 mil |
| **`C-VV`** | 下式；V → 45° → H → 45° → V | 2–4×45° | 两端竖直（如 LED 链） |
| **`C-HH`** | 下式；H → 45° → V → 45° → H | 2–4×45° | 两端水平 |

**单角倒角**（`c1 = min(max(0,c0), ax, ay)`；`c1>TOL` 时生成）：

```
C-VH: p1 = (Ea.x,            Ea.y + sy·(ay − c1))
      p2 = (Ea.x + sx·c1,    Eb.y)
      points = [Ea, p1, p2, Eb]                       // 竖 ay−c1, 45° 段 c1√2, 横 ax−c1

C-HV: p1 = (Ea.x + sx·(ax − c1), Ea.y)
      p2 = (Eb.x,                  Ea.y + sy·c1)
      points = [Ea, p1, p2, Eb]                       // 横 ax−c1, 45° 段 c1√2, 竖 ay−c1
```

- 图1 的形状就是 `C-VH`：例如 ax=200、ay=180、c=25 → 竖 155、45° 段 25×25、横 175。
- 若 `c1=ax`（横向短边被 c 吃掉）或 `c1=ay`，退化为纯 45° 斜线；若 `c1=0` 则不生成 C-VH/C-HV，只剩 L/直线。
- 路径长度 = `ax+ay−(2−√2)·c1`；比纯正交短 `(2−√2)c`，但比 diagonal 的大斜线长——默认优先“像示范图”的正交+短倒角，而非最短长度。

**双角倒角**（`c2 = min(max(0,c0), ax/2, ay/2)`；`c2>TOL` 时生成）：

```
C-VV: hMid = ax − 2c2;  vRem = ay − 2c2
      vLead ∈ { vRem/2, vRem, 0 }   (vRem>TOL；否则只有 0);  vTail = vRem − vLead
      p1 = (Ea.x, Ea.y + sy·vLead)
      p2 = p1 + (sx·c2, sy·c2)
      p3 = p2 + (sx·hMid, 0)
      p4 = p3 + (sx·c2, sy·c2)
      points = [Ea, p1, p2, p3, p4, Eb]

C-HH: vMid = ay − 2c2;  hRem = ax − 2c2
      hLead ∈ { hRem/2, hRem, 0 }   (hRem>TOL；否则只有 0);  hTail = hRem − hLead
      p1 = (Ea.x + sx·hLead, Ea.y)
      p2 = p1 + (sx·c2, sy·c2)
      p3 = p2 + (0, sy·vMid)
      p4 = p3 + (sx·c2, sy·c2)
      points = [Ea, p1, p2, p3, p4, Eb]
```

- 默认 lead 对半；此时 C-VV/C-HH 通常为 **4×45°**（两端各一个 45° 倒角 + 中间直段；两角之间是 H/V 长段）。lead=0 时少一个 45°；`c2` 被短边限制时中间段可能为 0；折角以实测为准。
- 示例：LED_SIG1..7 的 `C-VV` 为 4×45°、0×90°、≈183.05 mil；电源 40 mil `C-VV` 4×45°。

**实际生成集合（chamfered）**：`straight-V, straight-H, C-VH, C-HV, C-VV, C-HH, L_HV, L_VH`；`detour-*` 仅 pass 3；`waypoint` 仅 plan `waypoints`。

### c.2 waypoints + 自动倒角（H/V 干线骨架）

route 写 `waypoints: [[x,y],...]` 时，连接器不再枚举 C-*/L，而是：

```
raw = [Ea, ...waypoints, Eb]            // H/V 骨架（也允许任意坐标，但只对 90° 角倒角）
for each interior point P:
    v1 = P−prev, v2 = next−P; 若 |cos(v1,v2)| ≤ 0.05（约 90°）:
        cut = min(c, 0.45·|v1|, 0.45·|v2|)
        若 cut > 0.5: 用 P−u1·cut 与 P+u2·cut 两个点替换 P（45° 倒角）
    否则保留 P（非 90° 角不自动处理，由 DRC 检查）
pattern = "waypoint"
```

- `0.45` 上限保证相邻两个倒角不重叠；`c` 同样受 route/plan/rules 控制（默认 25）。
- 非 90° 角原样保留；`minAngle`/`>150°` 由 DRC 判（小角可能 `D012`）。
- **固定骨架**：waypoints 模式下不套用 C-*/L 自动模板，也不做通道 detour 替换；被挡时调整 waypoints/escape/层或拆 route。pass 1b 的短/45° 扇出不会启用（避免改变骨架）；显式/默认 escape 仍按主出口使用；层仍可选（`layer`/代价）。
- 示例：`dp_ser`（U4.6→R3.1，waypoints `[[415.36,1003.94],[246.06,1003.94]]`，4×45°、0×90°、620.38 mil）；`dn_ser`（U4.4→R4.1，waypoints `[[490.16,1027.56],[275.59,1027.56],[275.59,1246.06]]`，6×45°、0×90°、742.84 mil）。两者保持 DP/DN 平行，并在每个 90° 拐角处切 45°。

### c.3 旧 diagonal 族（仅 `--style diagonal` / 旧风格）

`--style diagonal`、`vertical-first`、`shortest`、`strict-vertical-first` 使用 `connectorCandidates`（不做短倒角，走最大对角线）。**默认 chamfered 不生成以下任何 pattern**。

记 `s=min(ax,ay)`：

- **V45H 族（单 45°）**：`vLead=ay−s`、`hTail=ax−s`；`p1=(Ea.x, Ea.y+sy·vLead)`、`p2=(Ea.x+sx·s, Eb.y)`；`[Ea,p1,p2,Eb]`。
  - `hTail≤TOL` → `V45`（竖直导引 + 45°，ay≥ax；ax=ay 为纯 45°）；否则 `vLead≤TOL` → `45H`（45° + 水平尾，ax>ay）。
  - `V45H` 需 `vLead>0` 且 `hTail>0`，在 `s=min` 下不可能同时成立，故 **`V45H` 只是族名/CLI 别名**；实际落 `V45`/`45H`。
- **H45V 族（单 45°）**：`hLead=ax−s`、`vTail=ay−s`；`p1=(Ea.x+sx·hLead,Ea.y)`、`p2=(Eb.x,Ea.y+sy·s)`；`[Ea,p1,p2,Eb]`。
  - `vTail≤TOL` → `H45`（水平导引 + 45°，ax≥ay）；否则 `hLead≤TOL` → `45V`（45° + 竖直尾，ay>ax）。
  - `H45V` 同理只是族名/别名，实际落 `H45`/`45V`。
- **V45H45V**：`s=min(ax/2,ay/2)`、`hMid=ax−2s`、`vRem=ay−2s`；`vLead∈{vRem/2,vRem,0}`，`vTail=vRem−vLead`；按 c.1 的 C-VV 同结构（把 c2 换 s）连接。**`hMid`/`vRem` 至少一个为 0**：ay>ax → `V→45→V`；ax>ay → `45→H→45`；ax=ay → 纯 45°（与 V45 同几何被去重）。当前不生成含非零 V+H+V 的“4 折角”形态；折角 2 个 45°（lead=0 时 1 个，对角 0 个）。
- **H45V45H**：对称；ax>ay → `H→45→H`；ay>ax → `45→V→45`；对角去重。
- `straight-V/H`、`L_HV/L_VH` 也在该模式下生成；`L_*` 为 1×90°。
- `--pattern` 实际名：`straight-V, straight-H, V45, 45H, H45, 45V, V45H45V, H45V45H, L_HV, L_VH`；别名 `V45H`→{V45,45H}、`H45V`→{H45,45V}、`straight`→{straight-V,straight-H}；`detour-*` 仍为回退。chamfered 下强制 `V45*` 会 0 候选 → `ROUTE_FAIL`；反之在 diagonal 下强制 `C-*` 同理。

```
diagonal:  V45 (ay>ax):  S ↑ ↗ T       45H (ax>ay): S ↗ → T
           H45 (ax>ay):  S → ↗ T       45V (ay>ax): S ↗ ↑ T
           V45H45V: V→45→V / 45→H→45   H45V45H: 对称
chamfered: C-VH: S ↑(长) 〔短45〕 →(长) T   C-HV: S →(长) 〔短45〕 ↑(长) T
           C-VV: V→45→H→45→V           C-HH: H→45→V→45→H
```

### c.4 自动回退：平行通道 detour（`detour-*`）

直连模板（C-*/L 或 diagonal）全部被挡时，pass 3 才生成平行通道绕行；常规 `recommended`/默认强制列表不含 detour，`auto` 下自动使用。

- **候选通道**（`_laneValues`）：当前层异网焊盘、既有走线、via、keepout 的边界外扩 `margin = clearance + width/2 + 3`；加距 `Ea/Eb` 的 `±30/60/100/160/240/360 mil`、窄通道两侧障碍边中点（通道宽 2×(clearance+width/2)+0.5 .. 90 mil）、板边内缩点；清理成水平 lane `y=yl`、垂直 lane `x=xl`。
- **45° 倒角路径**（`detour-H`，`f∈{1,0.5,0.25}`）：`sA=min(|dA|, adx/2)·f`、`sB=min(|dB|, adx/2)·f`（`dA=yl−Ea.y`, `dB=Eb.y−yl`；若 sA+sB>adx 等比缩小）；竖直导引 → 45° → 沿 lane → 45° → 竖直导引。`detour-H90` 为纯 90° 矩形：`[Ea,(Ea.x,yl),(Eb.x,yl),Eb]`；`detour-V`/`detour-V90` 交换 x/y。
- **触发**：仅当该层 pass 1（默认出口）、pass 1b（短/45°扇出）、pass 2（其它出口/extra）均无解时；对前 16 个合法 escape 组合生成 lane 候选，首个有解组合内取代价最小者，再与其它层比较。waypoints 模式不替换骨架。当前无网格 A*、推挤、拆线重布。

### c.5 via 变体（层切换）

连接层 `L` 与焊盘层不同时，`viaA/viaB` 在焊盘 escape 端点生成 via（`diameter=24`、`drill=12`）；每条 route 最多 2 个。装配：

- 起点焊盘层 ≠ L：`[cA, vA.E]`（stub） + 连接层连接器；否则连接器从 `cA` 开始。
- 终点焊盘层 ≠ L：`[vB.E, cB]`（stub）；否则把 `cB` 追加到连接段末。
- 每层 part 独立成一条 track；via 位于 `vA.E`/`vB.E`。
- 同网同位置（≤0.5 mil）via 复用；`route.viaCount` 只计新建，`route.vias` 列出用到的位置（详见 e.3）。
- 当前**仅焊盘出口**；不支持路径中段 via、不支持坐标节点自动打孔。

## (d) 代价与选择

### d.1 代价公式

```
cost = length
     + b90 × bend90
     + b45 × bend45
     + b135 × bend90
     + viaCount × viaCost
     + layerPenalty
     + stylePenalty
```

- `length`：各层 part（stub + 连接段 + 收尾）折线长度之和（mil）。
- `b90`：90° 折角数 + 允许的“其它角度”折角数；`b45`：45°；`b135`：135°（按 `bend90` 计罚）。由最终折线经 `geom.bends()` 实测（含 stub 合并后），**不是模板名义折角**；`routed.json`/`report.json` 的 `bends{90,45,135}` 均来自此。
- `viaCount`：代价里为候选端点所需 via 数（0–2）；提交时同网同位置已有 via 可复用，`route.viaCount` 记新建量（复用不重复计数，但列在 `route.vias` 与总 via 数中），所以 `route.cost` 可能高于按新建量重算的值。
- `layerPenalty`：route 未显式强制 `layer` 且 `L≠preferLayer` 时，high_speed +25、其余 +4；强制层 0。所有允许层都评估并取全局最小 `cost`；顶层靠该罚项占优，但底层若更短/via 更少可胜出。
- `stylePenalty`：仅非 `straight` 连接段；按连接器首个非退化段：`H` 开头 +`h`，`D` 开头 +`d`，`V` 开头 0。waypoint 同样按首段计。各 `--style` 权重：

| `--style` | 默认？ | 模板族 | `h` | `d` | 说明 |
|---|---|---|---|---|---|
| **`chamfered`** | **是** | C-VH/C-HV/C-VV/C-HH + L 回退 | 1 | 0 | 长竖/长横 + 短 45° 倒角；H-first（C-HV/C-HH/L_HV）软偏好 +1 |
| `diagonal` | 否 | V45/45H/H45/45V/V45H45V/H45V45H + L | 2 | 1 | 旧“最大对角线”风格 |
| `vertical-first` | 否 | 旧 diagonal 族 | 2 | 1 | 旧默认风格（历史兼容） |
| `shortest` | 否 | 旧 diagonal 族 | 0 | 0 | 无风格罚 |
| `strict-vertical-first` | 否 | 旧 diagonal 族 | 20 | 10 | 强加权软偏好（不是硬过滤） |

- 默认 class 权重（`input.netClasses` 可覆盖）：

| class | `bend90` | `bend45` | `viaCost` | 备注 |
|---|---|---|---|---|
| `power` | 12 | 2 | 60 | 5V/3V3 等 |
| `high_speed` | 8 | 1 | 100 | 更不愿弯/打孔；主要靠 `maxVias:0` 硬约束 |
| `signal` | 12 | 2 | 60 | 通用 |

- **默认为什么选 chamfered 而不是 diagonal**：用户明确“长竖→短 45°→长横，不是大斜线”。chamfered 用正交长段 + 短倒角，长度略长于大斜线，但视觉/可读性/与示范图一致，且 90° 被短 45° 替代；`bend45` 仍计费，90° 更贵。需要旧风格时显式 `--style diagonal`。

### d.2 选择顺序（`routePair`）

1. 解析 `from/to`、校验焊盘网络；`width=spec.width ?? pol.width`；`chamfer=spec.chamfer ?? router.chamfer`；`waypoints=spec.waypoints`（非空则固定骨架）。连接层候选：`spec.layer` → 仅该层；否则 policy `connectorLayers`（`preferLayer` 优先）。`maxVias=0` 且未强制层时：两焊盘同层 → 仅该层；不同层 → 无候选失败；无焊盘（两坐标点）→ 首选层；一焊盘 → 焊盘层。
2. 生成两端 escape 候选并验证 stub；分别构造 `buildSet`（默认/短/45° 扇出；显式 `escape.dir` 锁定）。
3. 对每个允许层求 `layerBest`（顺序：pass 1 → pass 1b → pass 2 若仍无解 → pass 3 若仍无解）：
   - **pass 1**：默认出口组合；枚举模板（chamfered: C-*/L；diagonal/旧风格: V*/L；waypoints: 固定 waypoint），受 `spec.pattern` 过滤；筛掉超 `maxVias`、间距/板边/禁铜/折角不合法候选；取代价最小。
   - **pass 1b**：waypoints 不启用；对 `setA×setB` 的非默认组合（默认方向短 extra、指向目标的 45° 扇出）求最优；仅当比 pass 1 更便宜才替换。
   - **pass 2**：pass 1/1b 仍无解且非 waypoints 时，枚举全部 escape 组合求最优。
   - **pass 3**：仍无解时，前 16 个合法 escape 组合生成通道 detour；首个有解组合内选最优；waypoints 模式不会用 detour 替代骨架。
4. 所有层评估完后取全局最小 `cost`；相等（1e-9）时保留先评估的层（policy 顺序）；`spec.layer` 强制时只有一层。
5. 同组合内代价相等时优先 `viaCount` 少、再 `b90` 少。
6. 记录 `pattern/layer/length/bends/viaCount/vias/cost/escape/...`；无候选 → `failures[]`（`ROUTE_FAIL`），不提交铜。
7. 提交时同网同位置 via 复用；tracks/vias 立即加入后续 route 的障碍（同网忽略）；**plan 顺序影响结果**。

## (e) 层、线宽、过孔策略

### e.1 类别与层策略

| class | 默认 `width` | `layerPolicy` | `preferLayer` | `maxVias` | `escapeExtra` |
|---|---|---|---|---|---|
| `power` | 24 | `outer` | 1 | 4 | 20 |
| `high_speed` | 12 | `outer` | 1 | 0 | 20 |
| `signal` | 10 | `any` | 1 | 4 | 20 |

- `layerPolicy`：`top`→[1]；`bottom`→[2]（4 层为最后一层）；`outer`→[1,2]（2 层）/[1,N]（4 层）；`any`→所有层。`preferLayer` 默认 1；`connectorLayers=[preferLayer,...]`.
- 网络用 `nets[net].class`（或 `netClass`）选类；网络条目覆盖 class 默认（`width/minWidth/layerPolicy/preferLayer/maxVias/escapeExtra/chamfer/bend90/bend45/viaCost/stylePenalty`）。
- **2 层板**：顶层/底层都是外层；顶层优先是成本策略（+4/+25），不是“底层不能走”。示范图2 的分层在本板示例中：全部高速主段/扇出/waypoint 主干在顶层；DN 合并/延伸（2 via）、CC1（2 via）、LED_DIN（2 via）在底层；GND 外部铺铜在底层。**高速度默认 0 via，只有 USB-C D− 合并/延伸是例外**。
- **4 层板**：`outer=[1,N]`；高速度/电源不得走内层；`signal` 的 `any` 可走内层；可收紧为 `top`/`outer`。
- **GND**：外部铺铜网络；`verify` 标 `connectivity.GND=external-pour`，不要求 router 连通；GND track/via 若写入仍受 DRC/预算检查。不把 GND 当普通长线布。

### e.2 线宽

- 默认宽度 = `spec.width` → `nets[net].width` → `rules.trackWidth`。
- 校验下限 = `max(rules.trackWidth, nets[net].minWidth || 0)`；**`width` 是默认值，不是硬下限**。5V/3V3 等有最低宽度要求的网络：plan 显式写足 `width`；需要硬约束时在 `nets` 写 `minWidth`。
- 本板采用值（`input.json`）：5V 40/32/22（`minWidth` 20）；3V3 24（`minWidth` 20）；USB/MCU 12/10；信号/LED/EN/BOOT 10；CC 8–10。`design.json` 的 `nets.5V.width=20` 允许既有 22/24/32 颈，不要直接改成 40（见 integration）。具体以 `examples/esp32s3-led/input.json` 为准。
- 校验只查 track 宽度；不查焊盘/铺铜颈宽（客户端/DFM）。

### e.3 过孔预算、复用与例外

- 物理：`diameter=24 mil`、`drill=12 mil`（`rules.viaDiameter/viaDrill`）；环宽 6 ≥ `minRing`；通孔贯穿所有层。
- 生成：连接层 `L` 与焊盘层不同 → 在焊盘 escape 端点打 via；每条 route 最多 2 个（两端）。
- **单 route**：`spec.maxVias`（未给则 `pol.maxVias`）；`viaCount > maxVias` 候选直接跳过。
- **复用**：提交时若同网、距离 ≤0.5 mil 已有 via，则复用不新建；`route.viaCount` 只计新建，`route.vias` 列出用到的位置；复用 via 的 `route` 归属首次创建者。
- **网络预算**：`非例外 via = 总 via − 所有带 exception 的 route 的 route.viaCount`，要求 `≤ pol.maxVias`。每条 route 若 `viaCount > pol.maxVias` 且无 exception → `VIA_BUDGET`。例外 route 复用了先前非例外 route 的 via 时，该 via 仍算非例外；连接器合并等例外宜先布、后续例外 route 复用它创建的 via（示例 `dn_merge` 先建 A7/B7 两 via，`dn_esd` 复用 B7、新建 U4.4 via，共 3 via，两条 route 均带 `exception`）。
- **exception**：route 写 `exception:"<原因>"` 后，其新建 via 不计入网络非例外预算；若层策略越界也被接受；verifier 记 `policy.exceptions[]` 并给 `POLICY_EXCEPTION` warning。建议同时写 `maxVias` 让 router 允许。`spec.maxVias` 大于网络预算但无 exception → router 可能布出、verifier 仍报错；不要用 `maxVias` 代替 `exception`。
- **高速零 via**：`high_speed` 默认 `maxVias:0`；同层焊盘只能同层。USB-C D− 合并/延伸是明确例外：`layer:2` + `maxVias:2` + `exception`；D+ 顶层合并 A6/B6 不需要 via。
- **via 位置**：仅焊盘出口；不支持中段任意打孔、坐标节点自动打孔。

## (f) 障碍、禁铜与间距检查

`clearance.js` 同时被 router（快速首错）和 verifier（列全部）使用。

### f.1 轨道段

1. **板边**：线段胶囊（中心线 ± width/2）完全落在 `[edgeClearance, width−edgeClearance] × [edgeClearance, height−edgeClearance]`；否则 `EDGE`。
2. **禁铜**：keepout 指定 `layers` 且不含当前层则跳过；否则线段与矩形最小间隙 `<0`（半宽计入）→ `KEEPOUT`；禁止任何铜。
3. **焊盘**：同层、异网（`p.net && p.net===net` 忽略；空网络按异网查）：`segRectGap − width/2 < clearance` → `CLEARANCE`；同网忽略。**只查 track–pad，不查无关器件 pad–pad**。
4. **既有走线**：同层、异网：`segSegGap − halfW₁ − halfW₂ < clearance`；同网忽略。router 只含此前已提交 tracks；verify 含全部。
5. **过孔**：通孔、所有层、异网：`distPointSeg − r_via − halfW < clearance`；同网忽略。
6. 不检查同段自交/自间距、圆弧、铺铜。

### f.2 过孔

- 板边：`x±r`、`y±r` 在 `[edgeClearance, width−edgeClearance]`；否则 `EDGE`。
- 禁铜：通孔默认对所有 keepout 生效（仅显式空 `layers: []` 跳过）；`distPointRect − r <0` → `KEEPOUT`。
- 焊盘：所有层、异网；`circleRectGap − r < clearance`；同网忽略。
- 既有走线：所有层、异网；`circleSegGap − r < clearance`。
- 既有过孔：异网圆心距 `− r₁ − r₂ < clearance` → `CLEARANCE`。
- 规则：`drill ≥ minDrill`（D009）；`(diameter−drill)/2 ≥ minRing`（D010）；geometry 为正。router 用 `rules.viaDiameter/viaDrill`；`maxVias=0`/超预算不生成。
- 同一 route 两端 via 间距 `< clearance`（简化）；一般同网相距远。

### f.3 折角

- 只查同层折线相邻段；`bends()` 分类：`straight`（≤2°）、`45°`、`90°`、`135°`（误差 ±2°）、`other`。
- `minAngle` 是下限（默认 45°）：`other` 且 `deg < minAngle−2` 或 `>150` 非法（router 跳过；verify 报 `D012`）。45°/90°/135° 合法；60°/75° 被接受但归 `other`，router 计 `b90`。
- `b135` 单独计数但按 `bend90` 计罚。C-*/waypoint 的倒角为 45°，但 stub/收尾可能带 90°/135°。
- `D012` 只查同网同层共享端点折角；交叉/重叠按间距/同网处理。

### f.4 未覆盖的 DRC 项

不检查：异网 pad–pad、焊盘到板边/禁铜、footprint body 重叠/越界（D013/D014）、丝印压焊盘、铺铜间距/孤岛/连通、钻孔间距、槽孔、天线 RF 净空之外的电磁问题、热焊盘、钢网/DFM。输入 `pads` 视为已由布局/`easyeda-eprj3` 验证。

**router 也不把器件 body/庭院当障碍**：只避开 pads、已布铜、keepout；走线/扇出可能从模块/连接器本体下方穿过。需要用 `board.keepouts` 显式挖空（如天线区、模块下方）或人工约束；不要假设 router 遵守封装 courtyard。

## (g) 回退（fallback）

1. **换出口/45° 扇出**：pass 1b 尝试短拉出与指向目标的 45° pull-out；显式 `escape.dir` 不自动改。
2. **换模板**：chamfered 下 C-*/L；diagonal 下 V*/L；被挡候选跳过；强制 pattern 时只有匹配候选。
3. **通道 detour**（pass 3）：直连全被挡时，按障碍/板边生成水平/垂直 lane；`detour-H/V`（45° 倒角，f=1/0.5/0.25）与 `detour-H90/V90`（90°）。仍可能被更外侧障碍挡住；不是通用路径搜索。
4. **换层**：所有允许层分别求最优并比较总代价；焊盘层与连接层不同时在焊盘出口 via；`maxVias`/预算/exception 决定是否允许；顶层靠层罚项优先，底层更便宜可被选。**不做中段打孔**。
5. **强制层/模板/缩短 escape**：`pair`/plan 显式指定；`--style diagonal` 切旧模板；`--chamfer` 调倒角；`layer` 强制时不会回退其它层。
6. **拆段/改 plan/waypoints**：拆成经过焊盘/坐标节点的多段；waypoints 被挡时改 waypoints/escape/层或拆 route；坐标节点可引导干线但不会自动打孔。
7. **失败上报**：无合法候选 → `failures[]` + `ROUTE_FAIL`，不输出违规铜；`run`/`pair` 退出码 1；不会悄悄放宽 DRC。
8. **未实现**：通用网格 A*/任意多边形路径搜索、路径中段 via、自动推挤/拆线重布、自动拓扑生成、自动差分对耦合/等长。

## (h) 多焊盘网络与 plan 拓扑

### h.1 plan 字段

```jsonc
{
  "name": "board routes",
  "style": "chamfered",               // 默认；chamfered | diagonal | vertical-first | shortest | strict-vertical-first
  "chamfer": 25,                      // 可省略；route 可覆盖
  "incompleteNets": ["5V", "3V3"],    // 仅“故意只布一部分/外部处理”的网络
  "routes": [
    {
      "id": "r1",
      "net": "USB_DP",
      "from": "U4.6",                 // pad id 或 [x,y]
      "to": "R3.1",
      "width": 12,                    // 覆盖网络默认
      "layer": 1,                     // 强制连接层；省略按 policy
      "maxVias": 0,                   // 单 route 上限；网络预算仍按 nets.<net>.maxVias
      "pattern": "auto",              // 或实际名/族别名
      "chamfer": 25,                  // 该 route 倒角
      "escape": { "from": {"dir":"N","extra":20}, "to": {"dir":"S","extra":20} },
      "waypoints": [[415.36,1003.94], [246.06,1003.94]],  // H/V 骨架；90° 拐角自动倒角
      "exception": "可选；仅确需例外时"
    }
  ]
}
```

- 字段：`id`（默认 r1..）、`net`、`from`/`to`、`width`、`layer`、`maxVias`、`pattern`、`chamfer`、`escape.from/to`（`dir` 含 `NE/NW/SE/SW`，`extra`）、`waypoints`、`exception`。`style`/`chamfer` 也可在 plan 顶层。Schema：`templates/plan.schema.json`。
- `from/to` 为焊盘时校验网络一致；坐标端点无 stub/via。`plan.incompleteNets` 与 `input.nets[net].incomplete/external` 等效；GND 固定 `external-pour`。
- `routed.json` 内嵌 `plan`；`verify` 默认沿用其 `incompleteNets`；`--plan` 可覆盖。

### h.2 分解方法

1. **干线**：主电流/信号路径两端（如 `J1.A4B9→C9.2` 5V；`U2.4→C4.2` 3V3；`U4.6→R3.1` DP；`U4.4→R4.1` DN）。需要保持平行/避免尖 90° 时写 `waypoints`（H/V 骨架）。
2. **分支**：其余焊盘各写 `from: 焊盘 → to: 干线坐标`（或干线焊盘）。坐标取干线中心线；同网同层 0.75 mil 内连通；分支端点若是不同层焊盘，在分支焊盘出口 via。
3. **层**：干线可顶层（少 via）或底层（`layer:2`，两端焊盘出口 via，受预算约束）；分支与干线不同层时由分支焊盘出口 via 连接。示例 CC1/LED_DIN 走底层 2 via；DN 合并/延伸底层 2+1 via（例外）。
4. **坐标节点**：层 = route `layer` 或 `preferLayer`；不自动换层/打孔。
5. **顺序**：先高速/关键短线/宽电源主干，再分支；先布铜是后布障碍（同网忽略）；同网可重叠。
6. **连通**：分支端点必须真正接触干线铜（0.75 mil 容差）；否则 `D004`。检查 `report.verification.connectivity`。
7. **例外**：只给具体 route 写 `exception`；连接器合并用 `layer` + `maxVias` + `exception`；先布例外、后续 route 复用其 via。
8. **不完整网络**：`incompleteNets` 必须与实际 plan 一致；README 列出“已布/未布/外部处理（GND）”。

### h.3 示例板（ESP32-S3 + 8×WS2812B）

- 真实焊盘来自 `plan/pads.json`（170 个；含 U1 40 pin + 9 EPAD；12 个散热 via 是构建层问题，见 integration）。J1.B4A9/A4B9/A1B12/B1A12 已按 footprint 实际多边形尺寸修正为 **51.18×23.62 mil**（原 20×20 会低估 VBUS/GND pad，导致 CC2 客户端间距告警）；THT/槽孔焊盘（layer 非 1/2，如 J1 外壳 layer 12）按**全层铜**参与间距与连通。
- `input.json`：100×55 mm / 2 层 / 3937×2165 mil；规则 6/6/12/12/6/45，`chamfer` 25；过孔 24/12；5V/3V3/USB/信号分类；天线禁铜 `x 325..1093, y 1855..2165 mil`（模块外形，y≥47.1 mm；pin1/pin40 在 y=1845.9 的地线引出合法）；`nets` 含 `minWidth`、5V/3V3/USB `maxVias`、GND `external:true`；pad `exit` 支持 45°。
- `plan.json`：`style:"chamfered"`；覆盖全部信号网络（USB/MCU、LED 链、CC、LED_DIN、LED_D5V、EN、BOOT）；`incompleteNets:["5V","3V3","GND"]`。
  - **主干 waypoints**：`dp_ser`（U4.6→R3.1，`[[415.36,1003.94],[246.06,1003.94]]`，4×45°、0×90°、620.38 mil）；`dn_ser`（U4.4→R4.1，`[[490.16,1027.56],[275.59,1027.56],[275.59,1246.06]]`，6×45°、0×90°、742.84 mil）。
  - **45° 扇出**：`dp_tie`/`dn_tie`（U4.1↔U4.6 / U4.3↔U4.4）escape `NE/SE` extra 0 → 2×45°、0×90°、99.16 mil；LED 链 `C-VV`、CC、EN/BOOT 也使用 45° 扇出。
  - **USB-C 合并**：D+ 顶层（`dp_merge` C-VH，1×90+2×45）；D− 底层 2 via 短接并延伸（`dn_merge`/`dn_esd`，带 `exception`；共 3 via，含复用）。
  - **覆盖**：29 routes / 37 tracks / 7 vias；`ok=true`、0 failed/errors、2 条 `POLICY_EXCEPTION`；长度 8586.80 mil；折角 90°×2、45°×75、135°×1；`5V/3V3` incomplete、GND external-pour；全部信号 `connected`。
- **剩余 90°/135°**：90° 仅 `dp_merge`（同侧合并）与 `led_sig0`（R7.2 出线）；135° 仅 `en_c8`（出口转折）；EN/BOOT 7 条 0 via、0×90°（`en_c8` 有 135°×1）；LED_SIG1..7 均 C-VV 4×45°、0×90°、≈183.05 mil；CC2 C-HH 0 via（3×45°、0×90°、324.0 mil，避让 J1 真实 VBUS pad）；CC1/LED_DIN C-VV L2 2 via（LED_DIN 2060.27 mil；从顶层改走底层）。
  - **布局无关**：以上为示例快照，最终以 `report.json` 为准。

## (i) 校验规则

`verify(model, routed, {plan, strict, onlyNets})` 独立于 router：只看 tracks/vias/routes/failures 与 plan，重新做几何/连通/策略检查（不信任 route 元数据里的 length/bends）。`run` 自动调用；`verify` 可独立（默认沿用 `routed.plan`）；`pair` 只查所选网络（`onlyNets`）。

### i.1 检查项

| 代码 | 级别 | 触发 | 说明 |
|---|---|---|---|
| `CLEARANCE` | error | track/via 与异网 pad/track/via 间距 < `clearance` | 铜间距 |
| `EDGE` | error | track 胶囊/via 圆越出 `edgeClearance` 内缩框 | 板边 |
| `KEEPOUT` | error | 铜进入 keepout | track 按层；via 通孔全层（空 layers 除外） |
| `WIDTH` | error | track 宽度 < `max(rules.trackWidth, minWidth)` 或非法 | `minWidth` 硬下限；`width` 默认值 |
| `LAYER`/`NET`/`FORMAT`/`VIA` | error | 非法层/未知网络/点不足/过孔尺寸非法 | 结构 |
| `D012` | error | 折角 `< minAngle−2` 或 `>150` | 同层同网共享端点折角；90°/135° 合法 |
| `D009` | error | via drill < `minDrill` | 钻孔 |
| `D010` | error | 环宽 < `minRing` | 环宽 |
| `ROUTE_FAIL` | error | route 未找到合法候选 | 来自 failures |
| `D004` | error | 已布网络连通组 >1 且未声明 incomplete | 同网连通 |
| `UNROUTED` | warning（`--strict` 时 error） | 已声明网络完全未布 | 非 GND/非 incomplete |
| `INCOMPLETE` | warning | 声明 incomplete 的网络连通不全 | 状态 incomplete |
| `HS_LAYER`/`POWER_LAYER` | error | 高速/电源 track 越过层策略 | exception 可豁免并记 warning |
| `HS_VIAS`/`VIA_BUDGET` | error | via 超网络/单 route 预算 | 例外 route 新建 via 单列 |
| `POLICY_EXCEPTION` | warning | 接受 exception | `policy.exceptions[]` |

- `requiredNets`：`input.nets` 中非 GND、非 incomplete、且有焊盘的网络；`--strict` 下完全未布 error。未在 `input.nets` 且未布铜的障碍网络不进入连通/完整性统计。
- `GND`：`connectivity.GND={status:'external-pour',pads}`；不要求 router 连通；其 track/via 仍受 DRC/预算。
- 90°/135° 不是 error；只按 class 计罚并统计。`bends` 对整条 track 实测，因此 C-*/waypoint 也可能带出 stub 90°/135°。

### i.2 连通算法

- 并集：track–track（同层，中心线距 ≤ 半宽和 + 0.75）、track–pad（同层，`segRectGap ≤0.75`）、track–via、via–pad、via–via、pad–pad（同层矩形距 ≤0.75）。每网络统计连通组；`groups≤1` 连通；GND 除外。
- 坐标分支点：track 中心线经过（≤0.75）即连通；不同层必须 via/THT。
- 示例 `dp_ser`/`dn_ser` 的 waypoints 是通过 track 骨架 + 两焊盘/连接点连通；45° 扇出 stub 与连接器在 E 处同点相连。

### i.3 `routed.json` / `report.json`

`routed.json`：

```jsonc
{
  "tool": "jlc-pcb-route", "format": "jlc-pcb-route/routed/1",
  "generatedAt": "...", "style": "chamfered",
  "meta": {"name": "...", "title": "...", "units": "mil", "board": {...}},
  "plan": {"name": "...", "style": "chamfered", "incompleteNets": [...], "routes": [...]},
  "tracks": [{"net":"...", "layer":1, "width":12, "points":[[x,y],...], "route":"r1"}],
  "vias": [{"net":"...", "at":[x,y], "diameter":24, "drill":12, "route":"r1"}],
  "routes": [{"id":"r1", "net":"...", "class":"...", "pattern":"C-VH", "layer":1,
              "length":0, "bends":{"90":0,"45":2,"135":0,"other":0}, "viaCount":0,
              "relation":{...}, "escape":{"from":{"dir":"NE","extra":0},...},
              "points":[...], "layerPaths":[...], "cost":..., "exception":null}],
  "failures": []
}
```

`report.json`（`buildReport`）：

```jsonc
{
  "tool": "jlc-pcb-route", "format": "jlc-pcb-route/report/1",
  "generatedAt": "...", "title": "...",
  "input": {"name": "...", "file": "...", "width": 3937, "height": 2165, "layers": 2},
  "plan": {"name": "...", "file": "...", "style": "chamfered", "incompleteNets": [...]},
  "ok": true,                              // = verification.ok && summary.failed===0
  "summary": {
    "routes": 0, "failed": 0, "tracks": 0, "vias": 0,
    "length": 0, "bends": {"90":0,"45":0,"135":0},
    "byClass": {"high_speed": {routes,length,vias,b90,b45}, ...},
    "byPattern": {...}, "byRelation": {...}, "byLayer": {...},
    "verification": {"ok": true, "errors": 0, "warnings": 0, "exceptions": 0}
  },
  "verification": { "ok": true, "errors": [], "warnings": [], "exceptions": [],
                    "connectivity": {...}, "policy": {...}, "requiredNets": [...], "incompleteNets": [...] },
  "routes": [...], "failures": []
}
```

- `summary.length` 按 tracks 求和；`summary.bends` 按 routes 实测折角求和；`summary.byClass` 的 `vias` 为各 route `viaCount`（新建）之和，`summary.vias` 为 `routed.vias` 总数；`byLayer` 按 tracks。
- **验证数字以实际 `report.json` 为准**；当前示例快照见 README。

### i.4 本地校验与客户端 DRC

- 本地 `verify` 是快速几何/连通/策略预检：矩形焊盘、无铺铜、无 body、无槽孔/丝印/热焊盘；**不是生产 DRC**。
- easyeda-eprj3 本地 DRC 也使用简化几何；铺铜连通/间距/孤岛必须客户端确认。
- 签核顺序：`report.json` → `design.json` 合并 → `build.js`/netcheck → 铺铜 → 客户端 DRC → 导出（Gerber/BOM/CPL/截图）→ 人工评审。任何一步未做，交付里写“未做”。

## (j) 设计决策、限制与用户想法

### j.1 用户想法/示范 → 实现

| 用户原话/示范 | 实现 |
|---|---|
| “把两点的位置关系提出来” | `analyzeRelation` + `relation`：dx/dy、axis、quadrant、exits（含 45°）、facing、recommended（旧 diagonal 指导）；主方向/朝向决定出口与模板选择 |
| “拉出来一点” | escape stub：焊盘边缘（按方向到矩形边界）+ `escapeExtra`（默认 20）；支持 45°；默认/短/扇出候选 |
| 图1：长竖→短 45°→长横 | 默认 `C-VH`（`c=min(chamfer,ax,ay)`，默认 25 mil）；长竖/长横为主、拐角短倒角；不是大斜线；`C-HV/C-VV/C-HH` 对称/两端 |
| 图2：成排 45° 倒角/扇出、顶层底层 | `NE/NW/SE/SW` 45° exit + pass 1b 自动扇出 + C-* 模板；顶层优先/底层可分层（CC1、LED_DIN、DN 例外）；2 层板两层都外层 |
| “打过孔” | 换层时焊盘出口 via（24/12）；预算/复用/例外；高速度默认 0；**仅端点，无中段 via** |
| “90 度尽量少走，先竖再 45°” | 默认 chamfered：长竖/长横 + 短 45° 倒角；90° 罚 12（高速 8）；`L_*` 仅回退；旧大对角线仅 `--style diagonal`；90°/135° 按实测统计 |
| “高速/电源放顶层或底层” | `high_speed`/`power` 默认 outer、prefer 1；2 层板两层都外层；高速 `maxVias:0`；电源 `maxVias:4`；顶层靠层罚项优先、底层更便宜可被选 |
| “少走线/减少过孔” | 长度 + 折角 + via 代价；waypoints 并行；via 预算/复用；report 统计 length/bends/vias/byPattern/byClass/byLayer；示例 7 vias |
| “差分布线” | DP/DN 用 waypoints 保持平行同层；tie 用 45° 扇出；USB-C 合并显式例外；**不自动耦合/等长/阻抗** |
| “主板走线”/整板 | 多焊盘拆成两点 + 干线/waypoints/分支；plan 顺序；GND 外部铺铜；示例 29 路；**非全自动** |

### j.2 关键设计决策

- **默认 chamfered（按示范图）**：45° 只做短倒角/扇出；长度略长于大斜线但符合参考图形；`--style diagonal` 保留旧风格作为备选。
- **45° 扇出自动优化**：pass 1b 在默认出口外尝试短/45° pull-out，按总代价择优；显式 `escape.dir` 锁定，避免自动改变工程师的出口意图。
- **waypoints 骨架**：H/V 干线由工程师规划，90° 拐角自动切 45°（≤45% 邻边）；非 90° 不自动处理；不套 C-*/L，保证主干拓扑与平行关系；被挡时人工调整。
- **C-* 倒角尺寸**：默认 25 mil（可调）；c 被短边限制/缩短；`chamfer=0` 只剩 L/直连；不追求最大对角线。
- **顶层优先但比较总代价**：层罚 +4/+25；全局取最小；底层在更短/更少 via 时可被选；强制 `layer` 才锁定。
- **via 只在焊盘出口、同位置复用**：避免任意点打孔的回流/DRC 复杂性；连接器合并例外先布、后续复用。
- **例外显式化**：`exception` + `maxVias`；verifier 记 `policy.exceptions[]` 并 warning。
- **GND 外部化**：铺铜/回流交给客户端；避免 router 输出“看起来连通、实际切地”。
- **独立校验**：verify 不信任 route 元数据；重新算 DRC/连通/策略；报告分开给 route 统计与 verification。
- **顺序敏感**：同网重叠、异网避让；先关键/高速/宽电源，再分支；waypoints/扇出/例外按需先布。

### j.3 限制与不做的事

1. **不是全自动路由器**：plan 拓扑、waypoints、分支、顺序、例外由工程师/agent 写；router 只做逐对两点连接 + 校验。
2. **无通用 A*/网格绕障/推挤/拆线重布**：回退为换出口/扇出、换模板、通道 detour、换层、拆 plan；waypoints 是固定骨架；复杂障碍可能 `ROUTE_FAIL`。
3. **无路径中段 via**：只在焊盘 escape 端点打孔；不能在任意坐标换层；坐标节点不自动打孔。
4. **输入不含既有铜障碍**：不接收 tracks/vias；已有铜的板需干净基线重布或按网络替换旧线，不能直接叠加（integration §1.1）。
5. **不建模铺铜、不把 body 当障碍**：GND/孤岛/回流/铺铜间距/热焊盘不在本地；走线可能穿过模块/连接器下方；需 keepout/人工。
6. **无完整 DRC**：异网 pad–pad、pad 到板边/禁铜、body、丝印、槽孔、钻孔间距、铺铜/孤岛、热/EMC/RF 不在本地。
7. **无差分对引擎**：不自动耦合/等长/阻抗；2 层 1.6 mm 在 JLC 不做受控阻抗；USB FS 只是工程近似；平行靠 waypoints，扇出靠 escape。
8. **几何近似**：矩形焊盘/禁铜、折线（无圆弧/泪滴）、无 3D/槽孔；`minAngle` 只查同层同网折点。
9. **“少 90°”≠0**：当前示例仍 90°×2（`dp_merge`、`led_sig0`）、135°×1（`en_c8`）；来自同侧合并/出口转折；以 `bends` 为准。
10. **示例覆盖有限**：全部信号网络已布，5V/3V3 未布、GND 外部铺铜；实际以 `report.json`/`incompleteNets` 为准。
11. **客户端验证外部化**：未执行客户端 DRC/Gerber/铺铜/实测；不据本地 `ok` 宣称生产签核。
12. **规则/工艺值依赖本板**：6/6/12/12/6/45、chamfer 25、24/12 via、线宽来自本板调研；换板需重新确认。

---

**证据口径**：示例/测试真实数字在 `examples/esp32s3-led/report.json`、`routed.json`、`examples/pair-cases/summary.json` 与 `tests/run.js` 实际输出中；本方法文档不预填“通过”或数量，README 只引用落盘快照并注明“以 report 为准”。客户端 DRC/铺铜/制造导出以实际执行记录为准。
