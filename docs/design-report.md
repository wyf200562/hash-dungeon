# hash-dungeon 课程设计文档（二、三）

- 项目：`hash-dungeon`（手写 HashMap 地牢寻宝）
- 源码：`web/main.ts`（浏览器版 788 行）、`src/main.ts`（终端版 374 行）
- 文档日期：2026-12-18

## 二、课题任务

### 题目

**基于手写 HashMap 的地牢寻宝游戏设计与实现（hash-dungeon）**

### 内容

1. 用 TypeScript 实现一个 29 × 13 网格的地牢寻宝游戏，让**手写 HashMap** 真正成为游戏数据的存储结构：地图格、物品、背包、胜负标记、方向、按键映射全部放在手写 HashMap 实例里；不使用 JavaScript 内置的 `Map`、`Set`、`WeakMap`、`WeakSet`，不用普通对象当字典，也不用二维数组存地图。
2. 手写一个链地址法 HashMap：
   - 桶数组为 `Array<Array<[K, V]>>`，每个桶是一个数组当“链”；
   - 字符串键用 32 位 FNV-1a，数字键用整数混合器；
   - 桶下标为 `hashCode(key) % 桶数`，桶数始终取素数；
   - 装载因子 `entries / buckets` 严格大于 0.75 时，把桶数扩到旧桶数 2 倍后的下一个素数，并全量 rehash；
   - 记录 `entries`、`buckets`、`load`、`rehashes`、`collisions`、`avgProbe`、`maxProbe` 七项统计，显示在界面上。
3. 用随机种子生成地牢：3 × 2 房间宏网格 + 蛇形 L 形走廊 + 房间与走廊挖掘；用 BFS 选择“锁门关口”；用 `winnable()` 校验陷阱放置，保证每局都存在不踩陷阱的必胜路线；陷阱放不下时回滚，不破坏可通关性。
4. 实现完整游戏规则：玩家初始 HP 为 6，陷阱扣 2 HP；钥匙开锁门；宝物 3 件；在出口 E 处至少携带 1 件宝物即获胜，HP 归零则失败；HUD 显示血条、钥匙、宝物、步数和状态；事件日志记录每步结果。
5. 两个运行入口，规则完全相同：
   - **浏览器版** `web/main.ts` 与 `web/index.template.html`：构建脚本 `scripts/build.mjs` 用 Node 的 `stripTypeScriptTypes` 剥离 TypeScript 类型，内联进模板生成单文件 `index.html`，双击即可运行，不需要服务器、不需要安装依赖；
   - **终端版** `src/main.ts`：`node src/main.ts --demo` 运行 47 步通关演示；支持 `--seed <n> --script "wasd"` 非交互脚本、TTY 交互和 `--help`。

### 主要功能描述

| 功能 | 描述与验收依据 |
| --- | --- |
| 手写 HashMap 及统计 | 支持 `get / has / set / delete / entries / values / stats`；桶内探测长度被记录；默认地图表实测 `entries=377`、`buckets=797`、`load=0.473`、`rehashes=6`、`collisions=154`、`avgProbe=1.21`、`maxProbe=4` |
| 地牢生成与校验 | 固定种子 20261217 可复现；不同种子生成不同地图；用 BFS 检验门为关口；用 `winnable()` 逐个校验陷阱；内置脚本 47 步通关 |
| 移动与游戏规则 | WASD / 方向键 / 屏幕方向键控制；撞墙不移动、不计步数；撞门时检查钥匙；拾取宝物/钥匙后从物品表删除；陷阱扣 2 HP；HP 归零判负；出口处至少 1 件宝物判胜 |
| 界面与交互 | 29 × 13 网格棋盘、HUD 血条/钥匙/宝物/步数/状态、事件日志、HashMap 统计卡片（含 0.75 负载进度条）、结算层；屏幕方向键与按钮；窄屏自动堆叠 |
| 新游戏 / 重玩本局 / 自动演示 | 「新游戏」换随机种子；「重玩本局」使用同一 seed 完全复现；「自动演示」使用默认种子与固定脚本，每 180 ms 走一步直到通关或停止 |
| 零依赖构建与测试 | `node scripts/build.mjs` 生成自包含 `index.html`；`node scripts/test.mjs` 8 项逻辑/规则/渲染测试全部通过；`node src/main.ts --demo` 退出码 0 |

**运行环境**：Node.js 24（支持 TypeScript 类型剥离，运行终端版、测试与构建）、现代浏览器；项目零第三方依赖。

**规模与复现命令**：

```sh
open index.html               # 直接运行浏览器版（或直接双击 index.html）
node scripts/build.mjs        # 从 web/main.ts + 模板重新生成 index.html
node scripts/test.mjs         # 8 项测试
node src/main.ts --demo       # 终端版固定种子 47 步通关演示
```

---

## 三、总体设计

### 3.1 存储结构与数据类型定义（含注释）

总体原则是**数据模型与视图分离**：游戏规则数据全部放在手写 HashMap 中；页面 DOM 元素、日志文本等只是显示层或辅助控制数据，不参与“能不能走、有没有钥匙、是否通关”的判定。

#### 3.1.1 全局常量与基础类型

以下节选自 `web/main.ts`，并补充了注释：

```ts
const W = 29, H = 13;               // 棋盘 29 列 × 13 行，共 377 个坐标
const DEFAULT_SEED = 20261217;      // 默认演示种子（固定）
const LOAD_LIMIT = 0.75;            // 装载因子扩容阈值（严格大于才扩容）
const PLAYER_HP = 6;                // 初始 HP
const TRAP_DAMAGE = 2;              // 每次踩陷阱扣血
const TREASURE_COUNT = 3;           // 每局宝物数量
const KEY_COUNT = 1;                // 每局钥匙数量
const TRAP_COUNT = 3;               // 每局最多陷阱数量
const DEMO_SCRIPT = "sdsdddddsddwddddddddddsssssaaaaaaaasaaaaaaaawaa"; // 47 步通关脚本
const DEMO_INTERVAL = 180;          // 自动演示步进间隔（毫秒）
const MAX_LOG = 24;                 // 界面日志最多保留条数

/** 地图格：377 个坐标格对象，游戏中的开门/挖路都是原地修改字段 */
type Cell = { wall: boolean; exit: boolean; door: boolean; room: boolean };

/** 地面物品类型：物品表的值 */
type Item = "treasure" | "key" | "trap";

/** 房间矩形：仅地牢生成阶段使用 */
type Room = { x: number; y: number; w: number; h: number };

/** 手写 HashMap 的统计快照：stats() 的返回值 */
type HashStats = {
  entries: number;       // 当前键值对数量
  buckets: number;       // 桶数组长度（素数）
  load: number;          // entries / buckets
  rehashes: number;      // 扩容重建次数
  collisions: number;    // 新键插入到非空链的累计次数
  avgProbe: number;      // 被统计操作的平均探测长度
  maxProbe: number;      // 单次操作的最大探测长度
};

/** 日志事件类型与显示结构 */
type LogKind = "info" | "good" | "bad" | "door" | "win" | "lose";
type GameEvent = { text: string; kind: LogKind };
type LogEntry = { turn: number; text: string; kind: LogKind };

/** 单步移动的返回结果：界面据此写日志、抖动反馈与刷新 */
type StepResult = { moved: boolean; events: GameEvent[]; damaged: boolean };

/** 棋盘瓦片：tileAt() 的返回值（只为显示服务） */
type TileKind = "wall" | "floor" | "exit" | "treasure" | "key" | "trap" | "door" | "player";
type Tile = { glyph: string; kind: TileKind };
```

#### 3.1.2 手写 HashMap 的存储结构

```ts
/**
 * 手写哈希表：链地址法（数组当链）+ 素数桶数 + 装载因子 0.75 扩容 + 全量 rehash。
 * 支持 string / number 键；游戏数据不使用任何 JS 内置 Map / Set。
 */
class HashMap<K, V> {
  // 桶数组：下标由 hashCode(key) % buckets.length 得到；
  // 每个桶是一个数组，数组元素是 [key, value] 二元组（数组即“链”）
  private buckets: Array<Array<[K, V]>> = [];

  count = 0;          // 当前条目数（entries）
  collisions = 0;     // 新键落入非空链的累计次数（更新已有键不计）
  rehashes = 0;       // 扩容 + 全量重插的次数
  probeTotal = 0;     // 所有被统计操作探测长度之和
  probeOps = 0;       // 被统计操作的次数
  maxProbe = 0;       // 单次操作最大探测长度

  // 构造：桶数初始化为不小于 initialBuckets 的第一个素数（默认 11）
  constructor(initialBuckets = 11) { /* nextPrime(initialBuckets) 条空链 */ }

  private hashCode(key: K): number { /* 字符串 FNV-1a 32 位 / 数字整数混合器 */ }
  private locate(key: K): [Array<[K, V]>, number] { /* 返回 [链, 下标] 或 [链, -1] */ }
  private track(probes: number): void { /* 累计探测长度、操作数、最大值 */ }
  private rehash(): void { /* 桶数 * 2 取 nextPrime，全量重插，rehashes++ */ }

  get(key: K): V | undefined { /* 查表；记录探测长度 */ }
  has(key: K): boolean { /* 只判断存在，不调用 track */ }
  set(key: K, value: V): void { /* 更新或插入；插入后检查 load > 0.75 */ }
  delete(key: K): boolean { /* 从链中 splice 删除；数组链无需墓碑 */ }
  entries(): Array<[K, V]> { /* 按桶序收集全部条目，用于 rehash 与统计 */ }
  values(): V[] { /* 收集所有值 */ }
  stats(): HashStats { /* 生成统计快照 */ }
  get size(): number { /* 返回 count */ }
}
```

说明：

- 字符串哈希按字符依次执行 `h = Math.imul(h ^ charCode, 0x01000193)`（初值 `0x811c9dc5`），结果 `>>> 0` 转为无符号 32 位整数；
- 数字键使用两次 `Math.imul` 的整数混合器，避免简单键值在取模后扎堆；
- 桶数取素数（`nextPrime(initialBuckets)`、扩容时 `nextPrime(bucketCount * 2)`）。

#### 3.1.3 Game 类与六张业务 HashMap

```ts
class Game {
  inventory = new HashMap<string, number>(5); // 背包表：keys / treasures -> 数量
  flags = new HashMap<string, boolean>(5);    // 标记表：won / lost -> 布尔
  hp = PLAYER_HP;                             // 当前生命值
  steps = 0;                                  // 已走步数（撞墙不计）
  seed: number;                               // 本局种子
  cells: HashMap<string, Cell>;               // 地图表："x,y" -> Cell（固定 377 项）
  items: HashMap<string, Item>;               // 物品表："x,y" -> Item（拾取/踩中后删除）
  px: number;                                 // 玩家列坐标
  py: number;                                 // 玩家行坐标（玩家不存进 HashMap）
  // 其余方法见 3.3.1，移动规则见 3.3.2
}
```

全局还有两张只读映射表：`MOVES = new HashMap<string, [number, number]>(7)`（`w/a/s/d` → `[dx, dy]`）与 `KEYMAP = new HashMap<string, string>(17)`（方向键名/字母 → 方向），在模块加载时一次性插入后不再变化。

六张业务 HashMap 的键值设计：

| 表变量 | 用途 | 键（key） | 值（value） | 初始桶数 | 开局条目数 | 游戏中的变化 |
| --- | --- | --- | --- | --- | ---: | --- |
| `cells` | 地图表 | 坐标字符串 `"x,y"`，如 `"5,2"` | `Cell { wall, exit, door, room }` | 11 | 377 | 条目数不变；挖路/开门原地改字段（`wall=false`、`door=false` 等） |
| `items` | 物品表 | 坐标字符串 `"x,y"` | `"treasure"` / `"key"` / `"trap"` | 11 | 7（3 宝物、1 钥匙、3 陷阱） | 拾取或踩陷阱时 `delete`，条目数减少 |
| `inventory` | 背包表 | `"keys"` / `"treasures"` | 数字（数量） | 5 | 2 | 拾取、开门时 `set` 新数量 |
| `flags` | 标记表 | `"won"` / `"lost"` | 布尔 | 5 | 0 | 通关或失败时 `set(..., true)`，条目数变 1 |
| `MOVES` | 方向表 | `"w"/"a"/"s"/"d"` | `[dx, dy]` 位移向量 | 7 | 4 | 不变 |
| `KEYMAP` | 按键映射 | 方向键名 / 方向字母 | 方向字母 | 17 | 8 | 不变 |

临时 HashMap（生命周期仅在生成/校验函数内）：`bfs` 中的 `dist`（坐标 → 最短距离）；`generate` 中的 `cut`、`wall`、`fullReach`、`blocked` 等（坐标 → 布尔或距离）；`winnable` 中的 `wall`。它们同样使用手写 HashMap，不用 JS 内置 Map。

视图及辅助数据（不承载游戏规则）：

- `cellEls: HTMLElement[]`：377 个 `<div class="cell">` 的引用，按 `y * W + x` 排列；页面加载时创建一次，重开游戏不重建；
- `heartEls: HTMLElement[]`：6 颗心形血条元素；
- `logEntries: LogEntry[]`：最多 24 条界面日志；
- `currentGame: Game | null`、`demoTimer`、`demoIndex` 等界面控制状态；
- `Room[]`（生成阶段）、BFS 队列 `Array<[number, number]>` 等普通数组。

---

### 3.2 模块划分（模块结构图）

![图 3-1 hash-dungeon 模块结构图](figures/fig-modules.png)

*图 3-1　hash-dungeon 模块结构图（SVG 源文件：`figures/fig-modules.svg`，高清 PNG：`figures/fig-modules.png`）*

模块职责与依赖：

| 模块 | 主要位置 | 核心内容 | 依赖 |
| --- | --- | --- | --- |
| 基础工具与常量模块 | `web/main.ts`（顶部工具函数） | 常量、数据类型；`isPrime` / `nextPrime`；`makeRng`（mulberry32）与 `shuffle`；`cellKey`；`dirLabel` | 仅语言标准库 |
| 手写 HashMap 模块 | `web/main.ts` 的 `class HashMap` | 哈希函数、桶定位、拉链法增删改查、扩容 rehash、统计快照 | `nextPrime` |
| 地牢生成与校验模块 | `bfs`、`winnable`、`generate` | 377 个坐标初始化；3 × 2 房间 + L 形走廊；BFS 可达性；锁门关口筛选；宝物/钥匙/陷阱放置与 `winnable` 校验 | HashMap、工具与常量 |
| 游戏规则模块 `Game` | `web/main.ts` 的 `class Game` | 保存两张表；`step(dir)` 移动规则；`tileAt(x,y)` 查表出瓦片；`hud()`、`over()`、`result()` | HashMap、生成模块、常量 |
| 界面控制与渲染模块 | `web/main.ts` 后半部分 | DOM 缓存（`boot`）；377 格创建与 `updateBoard`；HUD/统计/日志/结算层更新；按钮与键盘事件；`doMove`；自动演示；新游戏/重玩 | `Game`、灰度 HashMap 统计接口、DOM / CSS |
| 页面模板与样式 | `web/index.template.html` | HTML 骨架（`#board` 空容器、HUD、统计卡片、按钮、结算层）与 CSS（29 列 Grid、格子样式、发光/抖动动画）；通过 `id` / `class` 与 JS 约定对接 | 无 JS 逻辑 |
| 构建与测试工具链 | `scripts/build.mjs`、`scripts/test.mjs` | `build.mjs`：读取模板和 `web/main.ts`，用 `stripTypeScriptTypes` 去类型并内联写出 `index.html`；`test.mjs`：8 项逻辑/规则/渲染测试 | Node.js 内置模块 |
| 终端版入口 | `src/main.ts` | 与浏览器版同规则：HashMap、生成/校验、`Game`、字符画渲染、`parseArgs`、`runScript`、`runInteractive` | 仅 Node.js 标准库 |

**依赖方向**：界面层 → `Game` → `generate / bfs / winnable` → `HashMap` → `nextPrime`。上层只通过 `Game` 的返回值和 `HashMap` 的查询接口获取数据；`HashMap` 不依赖任何游戏或界面代码，视图层也不保存游戏规则数据。

**浏览器版构建与加载关系**：

```text
web/index.template.html（HTML 骨架 + CSS，末尾占位 /*__GAME_SCRIPT__*/）
web/main.ts（游戏逻辑 + 可擦除的 TS 类型标注）
          \                      /
           scripts/build.mjs（stripTypeScriptTypes 去类型并内联）
                      │
                      ▼
               index.html（单文件：HTML + CSS + JS，双击可玩）
```

---

### 3.3 功能函数清单

#### 3.3.1 功能函数清单（按模块分组）

**（1）工具与随机数模块**

| 函数名 | 形参 | 返回值 | 一句话功能 |
| --- | --- | --- | --- |
| `isPrime` | `n: number` | `boolean` | 判断 n 是否为素数（试除到 √n） |
| `nextPrime` | `n: number` | `number` | 返回不小于 `max(3, n \| 1)` 的第一个素数；用于初始化桶数和扩容 |
| `makeRng` | `seed: number` | `() => number` | 返回 mulberry32 伪随机函数，同种子生成相同序列 |
| `cellKey` | `x: number, y: number` | `string` | 把坐标拼成 `"x,y"` 字符串，作为地图/物品表的键 |
| `shuffle` | `arr: T[], rng: () => number` | `T[]` | 原地 Fisher–Yates 洗牌并返回同一数组 |
| `dirLabel` | `dir: string` | `string` | 把方向字母转成中文方位（向上/向下/向左/向右） |

**（2）手写 HashMap 模块**

| 函数名 | 形参 | 返回值 | 一句话功能 |
| --- | --- | --- | --- |
| `constructor` | `initialBuckets = 11` | `HashMap<K, V>` | 用 `nextPrime(initialBuckets)` 初始化空桶数组 |
| `hashCode`（private） | `key: K` | `number` | 字符串走 32 位 FNV-1a，数字走整数混合器；其他类型抛错 |
| `locate`（private） | `key: K` | `[Array<[K, V]>, number]` | 算桶下标并在链中查找 key，返回所在链与下标（未找到为 −1） |
| `track`（private） | `probes: number` | `void` | 累计 `probeTotal`、`probeOps`，更新 `maxProbe` |
| `get` | `key: K` | `V` 或 `undefined` | 查值并记录探测长度（找到为 `i+1`，未找到为 `chain.length+1`） |
| `has` | `key: K` | `boolean` | 判断键是否存在；不调用 `track`，不影响探测统计 |
| `set` | `key: K, value: V` | `void` | 已存在则改值；否则插到链尾、`count++`、统计冲突；超 0.75 时 `rehash` |
| `delete` | `key: K` | `boolean` | 定位后用 `splice` 删除；成功 `count--` 返回 true |
| `rehash`（private） | 无 | `void` | 收集旧条目 → 桶数 2 倍取 `nextPrime` → 全量重插 → `rehashes++` |
| `entries` | 无 | `Array<[K, V]>` | 按桶序收集全部键值对 |
| `values` | 无 | `V[]` | 按桶序收集全部值 |
| `stats` | 无 | `HashStats` | 返回 entries、buckets、load、rehashes、collisions、avgProbe、maxProbe |
| `size`（getter） | 无 | `number` | 返回当前条目数 `count` |

**（3）地牢生成与校验模块**

| 函数名 | 形参 | 返回值 | 一句话功能 |
| --- | --- | --- | --- |
| `bfs` | `cells: HashMap<string, Cell>, sx: number, sy: number, blocked?: HashMap<string, boolean>` | `HashMap<string, number>` | 从 (sx, sy) 在 4 邻域上做 BFS，返回可达坐标到起点的最短距离表；`blocked` 中的格视为墙 |
| `winnable` | `cells: HashMap<string, Cell>, items: HashMap<string, Item>, traps: string[], startKey: string, keyKey: string, doorKey: string, exitKey: string` | `boolean` | 验证存在不踩陷阱的必胜路线：先能拿钥匙，开门后能到出口且所有宝物可达 |
| `generate` | `seed: number` | `{ cells: HashMap<string, Cell>; items: HashMap<string, Item>; sx: number; sy: number }` | 用种子生成可通关地牢：挖房/走廊、选门、放宝物/钥匙/陷阱并返回两张 HashMap 与起点 |

**（4）游戏规则 `Game` 模块**

| 函数名 | 形参 | 返回值 | 一句话功能 |
| --- | --- | --- | --- |
| `constructor` | `seed: number` | `Game` | 调用 `generate(seed)` 取得 cells/items，初始化玩家坐标、背包 `keys=0`/`treasures=0` 与空标记表 |
| `over` | 无 | `boolean` | 判断 `flags` 中是否有 `won` 或 `lost` |
| `result` | 无 | `string` | 返回“胜利/失败/未结束”文字及携带宝物数 |
| `add`（private） | `key: string, delta: number` | `number` | 读背包表当前值并加上 delta 写回，返回新数量 |
| `step` | `dir: string` | `StepResult` | 执行一步移动：判墙、门、拾取/陷阱、HP、出口与胜负，返回事件列表 |
| `tileAt` | `x: number, y: number` | `Tile` | 查 `cells`/`items` 两张表生成某格的显示字符与类型（玩家格直接返回 @） |
| `hud` | 无 | `string` | 生成纯文本 HUD（HP、钥匙、宝物、步数） |

**（5）浏览器界面渲染模块**

| 函数名 | 形参 | 返回值 | 一句话功能 |
| --- | --- | --- | --- |
| `randomSeed` | `avoid: number` | `number` | 生成 9 位随机种子，尽量避免与上一局相同 |
| `updateSeedDisplay` | `game: Game` | `void` | 把当前种子写入页面两处显示位置 |
| `updateBoard` | `game: Game` | `void` | 双重循环 29 × 13，调用 `tileAt` 并更新 377 个格子的字符与 class |
| `updateHud` | `game: Game` | `void` | 更新心形血条、HP 文本、钥匙、宝物、步数、种子和状态文字 |
| `updateStats` | `game: Game` | `void` | 读取四张 HashMap 的 `stats()`，更新统计卡片、负载进度条及小表信息 |
| `renderAll` | 无 | `void` | 依次调用 `updateBoard` / `updateHud` / `updateStats` 重绘整页 |
| `addLog` | `events: GameEvent[], turn: number` | `void` | 把事件插入日志数组头部，截断到 `MAX_LOG` 条并调用 `renderLog` |
| `renderLog` | 无 | `void` | 根据 `logEntries` 重建日志列表 DOM 与计数文本 |
| `hideOverlay` | 无 | `void` | 给结算层加 `hidden` 类，隐藏结算遮罩 |
| `showOverlay` | `game: Game` | `void` | 按胜负填写结算层文字（结果、宝物、步数、HP、种子）并显示 |
| `flashHurt` | 无 | `void` | 给棋盘外框加 `hurt` 类并做 460 ms 抖动/红闪反馈 |

**（6）浏览器交互控制模块**

| 函数名 | 形参 | 返回值 | 一句话功能 |
| --- | --- | --- | --- |
| `stopDemo` | 无 | `void` | 清除自动演示定时器并恢复按钮文字/样式 |
| `setGame` | `game: Game` | `void` | 停止演示、切换当前局、清空日志与结算层后首次 `renderAll` 并写开场日志 |
| `doMove` | `dir: string` | `void` | 若游戏未结束则调用 `step`；受伤时抖动；重绘、写日志；结束则显示结算层 |
| `startDemo` | 无 | `void` | 用默认种子开新局，按 180 ms 间隔依次执行 `DEMO_SCRIPT` 中的指令 |
| `newGame` | 无 | `void` | 用 `randomSeed` 创建新种子的 `Game` 并 `setGame` |
| `replayGame` | 无 | `void` | 用当前种子重新创建 `Game` 并 `setGame`，完全复现本局 |
| `boot` | 无 | `void` | 页面入口：缓存 DOM、创建 377 格和 6 颗心、绑定按钮/键盘、初始化首局 |

**（7）终端版与脚本工具**

| 函数名 | 形参 | 返回值 | 一句话功能 |
| --- | --- | --- | --- |
| `runScript` | `game: Game, script: string, label: string` | `void` | 打印初始棋盘，按脚本逐字符调用 `step`，输出每步结果与最终统计 |
| `runInteractive` | `game: Game` | `void` | 在 TTY 上启用原始键盘输入，按 WASD/方向键实时重绘终端棋盘，q 退出 |
| `usage` | 无 | `string` | 返回终端版帮助文本（用法、图例、规则） |
| `parseArgs` | `argv: string[]` | `Options` | 解析 `--demo` / `--seed` / `--script` / `--help`，校验冲突与格式并抛错 |
| `main` | 无 | `void` | 根据参数选择 demo、非交互脚本、TTY 交互或帮助，并处理错误退出码 |

**（8）构建、测试与调试接口**

- `scripts/build.mjs`：顶层脚本，读取 `web/index.template.html` 与 `web/main.ts`，用 `node:module` 的 `stripTypeScriptTypes` 去类型，检查不含 `</script` 且语法可解析，内联写出 `index.html`（52 行）。
- `scripts/test.mjs`：以 Node 加载生成后的 `index.html` 中内联脚本，通过 `globalThis.__hashDungeon` 调试接口访问 `HashMap`、`Game`、`generate`、`bfs`、`makeRng` 等；`ok(name, fn)` 逐项执行并汇总 8 个测试用例（244 行）。
- `web/main.ts` 末尾挂载：`globalThis.__hashDungeon = { HashMap, Game, generate, bfs, makeRng, DEMO_SCRIPT, DEMO_INTERVAL, DEFAULT_SEED, W, H, PLAYER_HP, TREASURE_COUNT, dirLabel, getGame, getLog }`，供测试和调试使用。

#### 3.3.2 核心算法说明

#### （1）`HashMap.set(key, value)`：手写哈希表的插入与扩容

**算法思路**

1. 调用 `locate(key)`：
   - `hashCode(key)`：字符串用 32 位 FNV-1a（逐字符 `h = Math.imul(h ^ charCode, 0x01000193)`，初值 `0x811c9dc5`，最后 `>>> 0`）；数字用两次 `Math.imul` 的整数混合器；
   - 桶下标 `idx = hashCode(key) % buckets.length`（桶数始终为素数；若桶数为 2 的幂可改用位运算 `hash & (len - 1)`）；
   - 在 `buckets[idx]` 这条链中从前往后比较 `chain[i][0] === key`，找到返回 `[chain, i]`，否则返回 `[chain, -1]`。
2. 如果键已存在：直接 `chain[i][1] = value`，`count` 不变，仅 `track(i + 1)` 记录探测长度，返回。
3. 如果是新键：`chain.push([key, value])`，`count++`，`track(chain.length)` 记录本次探测；若 `chain.length > 1` 则 `collisions++`。
4. 插入后检查负载因子：若 `count / buckets.length > 0.75`（严格大于）则调用 `rehash()`：
   - `old = entries()` 收集全部旧条目；
   - 新桶数 `n = nextPrime(buckets.length * 2)`；
   - 新建 `n` 条空链并替换 `buckets`；
   - 对每个旧条目 `[k, v]` 执行 `buckets[hashCode(k) % n].push([k, v])`（不调用 `set`，因此不计 `collisions`、不记探测）；
   - `rehashes++`。

**计数规则**：`collisions` 仅在新键插入到已有元素的链时加 1；更新已有键不计；`rehash` 重插不计；`avgProbe` 只统计被 `track()` 的 `get`、`set`、`delete`，`has()` 不记录。

**时间复杂度**：设 n 为条目数，b 为桶数，α = n / b ≤ 0.75。

| 操作 | 平均 / 期望 | 最坏情况 |
| --- | --- | --- |
| `locate` / `get` / `has` | 哈希 O(L)（L 为键长）+ 链扫描期望 O(1 + α) = O(1) | 所有键挤进一条链时 O(n) |
| `set`（已有键） | 期望 O(1) | O(n) |
| `set`（新键，不扩容） | 期望 O(1) | O(n) |
| `set`（触发 `rehash`） | 单次 O(n + b)，均摊到每次插入 O(1) | O(n) |
| 空间 | O(n + b) | — |

本项目手写 HashMap 没有树化，所以理论最坏是 O(n)；在默认地图表上实测 `entries=377`、`buckets=797`、`load=0.473`、`rehashes=6`、`avgProbe=1.21`、`maxProbe=4`，链非常短，绝大多数查询都是常数次比较。

![图 3-2 HashMap.set 算法流程图](figures/fig-flow-hashmap-set.png)

*图 3-2　`HashMap.set(key, value)` 算法流程图（含 `locate` 与 `rehash`；SVG：`figures/fig-flow-hashmap-set.svg`）*

#### （2）`generate(seed)`：带 BFS 校验的可通关地牢生成

**算法思路**

1. **初始化**：`makeRng(seed)` 创建确定性 mulberry32 随机源；`cells = new HashMap<string, Cell>()`；按 y = 0..12、x = 0..28 遍历 377 个坐标，逐个把 `{ wall: true, exit: false, door: false, room: false }` 用 `cells.set(cellKey(x, y), ...)` 插入。这一步触发地图表的 6 次扩容 rehash：11 → 23 → 47 → 97 → 197 → 397 → 797。
2. **房间与走廊**：`ROOM_ORDER` 在 3 × 2 宏网格上按蛇形顺序选 6 个槽位（上排 3 间、下排反向 3 间）；每间房随机 `w ∈ [4, 6]`、`h ∈ [3, 4]`，在 9 × 6 槽位内随机偏移，保证互不重叠；`carve` 把房间内格子改为 `wall = false, room = true`；相邻两间房中心用 L 形走廊连接（横竖先后由随机数决定）。
3. **起点与出口**：起点取房间 0 中心，终点取房间 5 中心并置 `exit = true`；`fullReach = bfs(cells, sx, sy)` 计算全图可达格；收集除起点、出口外的可达格，用 `shuffle` 打乱作为锁门候选。
4. **选锁门（真关口）**：最多检查 80 个候选 `c`；对每个候选构造 `cut = new HashMap(); cut.set(c, true)`，执行 `blocked = bfs(cells, sx, sy, cut)`，并统计 `blocked` 中 `room = true` 的格数 `roomFront`。满足以下三个条件才选定 `doorKey = c`：
   - `blocked.size >= TREASURE_COUNT + KEY_COUNT + 2`（= 6）；
   - `roomFront >= TREASURE_COUNT + KEY_COUNT + TRAP_COUNT`（= 7）；
   - `fullReach.size - blocked.size >= (blocked.has(exitKey) ? 2 : 3)`（门后空间足够）。
   
   选中后置该格 `door = true`，`reachable = blocked` 为门前区。若 80 个候选均不满足，则不设门。
5. **放宝物、钥匙与陷阱**：
   - `front` 为门前可达区中除起点、出口、门外的格，打乱后依次取用：有门时前区放 2 件宝物 + 1 把钥匙；门后区放 1 件宝物；无门时前区放 3 件宝物 + 1 把钥匙；
   - 陷阱只从 `front` 中 `room = true` 的剩余格中随机挑选；每次尝试放陷阱 `k` 后调用 `winnable(cells, items, traps, startKey, keyKey, doorKey, exitKey)`，若返回 false 则撤销（`traps.pop(); items.delete(k)`），直到放满 3 个或候选耗尽。
6. **`winnable` 判定**：构造 `wall` = 所有陷阱坐标 + 门坐标；先跑 `bfs(cells, sx, sy, wall)` 验证能拿到钥匙，否则 false；再 `wall.delete(doorKey)`（把门打开）后跑 `bfs`，验证出口可达且 `items` 中每一件 `"treasure"` 都可达；全部满足返回 true。这保证“先拿钥匙 → 开门 → 拿满宝物 → 到达出口”存在不踩陷阱路线。
7. **返回**：`{ cells, items, sx, sy }`；`new Game(seed)` 保存两张表，并初始化玩家坐标 `px = sx, py = sy`、背包表和标记表。

**正确性要点**：房间网格 + 蛇形 L 形走廊保证全图连通；门必须通过 BFS 验证是能切出足够门后区域的“真关口”，钥匙和 2 件宝物位于门前区，第 3 件宝物在门后区；陷阱逐个用 `winnable` 校验并回滚，不会堵死必胜路线；同一种子随机序列完全可复现。

**时间复杂度**：设 R = 29、C = 13、RC = 377，K 为陷阱候选数（K ≤ 门前房间格数 ≤ RC）。

| 阶段 | 复杂度 | 说明 |
| --- | --- | --- |
| 初始化地图表 | O(RC) 次 HashMap.set（均摊 O(1)） | 377 次插入，触发 6 次 rehash |
| 一次 `bfs` | O(RC) | 每格最多 4 个邻居；全部是 HashMap 平均 O(1) 操作；空间 O(RC) |
| 选锁门 | 最多 80 次 BFS → O(80 · RC) | `candidates.slice(0, 80)` |
| 陷阱放置 | 每个候选调用 `winnable`（2 次 BFS）→ O(K · RC) | 最坏 O(RC²)；K 很小 |
| 合计 | O((1 + 80 + 2K) · RC) | 377 格棋盘上实际只需毫秒级 |

![图 3-3 generate 算法流程图](figures/fig-flow-generate.png)

*图 3-3　地牢生成 `generate(seed)` 算法流程图（含 BFS 关口筛选与 `winnable` 回滚；SVG：`figures/fig-flow-generate.svg`）*

#### （3）`Game.step(dir)`：单步移动规则

**算法思路**

1. 若 `over()`（`flags` 已有 `won` 或 `lost`），直接返回空结果 `{ moved: false, events: [], damaged: false }`。
2. `delta = MOVES.get(dir)` 查方向表；无对应方向则返回一个“未知指令”事件，不移动。
3. 计算下一格 `nx = px + dx, ny = py + dy, key = cellKey(nx, ny)`；`cell = cells.get(key)`；若格子不存在或 `wall = true` 则返回“撞墙了，无法前进”（步数不变）。
4. 若 `cell.door` 为真：读取 `inventory.get("keys") ?? 0`；为 0 则返回“锁门挡路，需要先找到钥匙 K”；否则把该格 `door = false`（原地修改地图表里的格子对象），并把背包表 `keys` 写回 `keys − 1`，记录开门事件。
5. 移动成功：`px = nx, py = ny, steps++`；读取 `item = items.get(key)`；若存在则先 `items.delete(key)`（从物品表删除），再按类型处理：
   - `treasure`：`inventory["treasures"] += 1`；
   - `key`：`inventory["keys"] += 1`；
   - `trap`：`hp = max(0, hp − TRAP_DAMAGE)`，`damaged = true`。
6. 若 `hp === 0`：`flags.set("lost", true)`，记录失败事件，返回 `{ moved: true, events, damaged }`。
7. 若 `cell.exit` 为真：读 `inventory["treasures"]`；≥ 1 则 `flags.set("won", true)` 并记录胜利事件；否则记录“至少带 1 件宝物才能离开”提示（游戏继续）。
8. 返回 `{ moved: true, events, damaged }`，界面层 `doMove()` 再负责 `flashHurt`、`renderAll`、`addLog` 及结束时的 `stopDemo` + `showOverlay`。

**时间复杂度**：每步最多执行常数次 HashMap 操作（`MOVES.get`、`cells.get`、`inventory.get/set`、`items.get/delete`、`flags.set`）。哈希分布均匀且负载因子 ≤ 0.75 时链很短，平均 / 期望为 **O(1)**；本实现不树化，所有键挤进同一条链时最坏为 **O(n)**；空间为 O(1)（不复制地图，仅产生常数条事件）。

![图 3-4 Game.step 算法流程图](figures/fig-flow-step.png)

*图 3-4　`Game.step(dir)` 单步移动算法流程图（SVG：`figures/fig-flow-step.svg`）*

#### 3.3.3 主程序流程图

**入口与整体执行流程**

- **浏览器版**：打开 `index.html` 后，浏览器解析 HTML + CSS 生成 DOM（`#board` 初始为空容器）；内联脚本执行 `boot()`：缓存页面节点，创建 377 个 `<div class="cell">` 和 6 颗心（只创建一次），绑定屏幕方向键、按钮与键盘事件；`new Game(DEFAULT_SEED)` 构造时调用 `generate(seed)` 建立 `cells` / `items` 两张 HashMap 并完成 BFS 校验，初始化背包与标记；`setGame(first)` 触发首次 `renderAll()`（`updateBoard` → `updateHud` → `updateStats`）并写入开场日志；随后进入事件循环：
  - **移动**（键盘、屏幕方向键）：`doMove(dir)` → `game.step(dir)` → 必要时 `flashHurt()` → `renderAll()` → `addLog()`；若 `over()` 则 `stopDemo()` + `showOverlay()`；
  - **新游戏**：`new Game(randomSeed(prev))` → `setGame()`；
  - **重玩本局**：`new Game(同一 seed)` → `setGame()`；
  - **自动演示**：`startDemo()` → 每 180 ms 取 `DEMO_SCRIPT` 下一个字符调用 `doMove()` → 通关/脚本结束 → `stopDemo()`；
  - **结算层按钮**：再来一局（`newGame`）或重玩本局（`replayGame`），打开新局时隐藏结算层。
- **终端版**：`node src/main.ts` → `main()` → `parseArgs()` 解析 `--demo` / `--seed` / `--script` / `--help` → `runScript()`（演示或脚本）或 `runInteractive()`（TTY 交互），与浏览器版共享同一套 HashMap、`generate`、`Game` 规则。

**设计特点**：数据先行（先生成并校验 HashMap，首次 `renderAll` 只读表渲染）；新游戏 / 重玩只重建数据表，不重建 377 个 DOM 格；所有视图刷新统一由 `renderAll()` 从 HashMap 重新读取。

![图 3-5 主程序流程图](figures/fig-flow-main.png)

*图 3-5　主程序流程图（浏览器版 `boot` 与事件循环；终端版入口走同一核心；SVG：`figures/fig-flow-main.svg`）*

---

### 3.4 AI 辅助设计说明

下表记录项目设计过程中借助 AI 辅助讨论的关键决策。提示词为当时问题/讨论的摘要，不是完整逐字日志；采纳前均结合源码实现、终端演示与测试结果进行核对。

| 序号 | 问题 | 提示词（摘要） | AI 方案 | 是否采纳 | 理由 |
| ---: | --- | --- | --- | --- | --- |
| 1 | 怎样让算法成为真实执行路径而不是摆设？ | “做一个小型算法 demo，算法必须实际被用到；想用 HashMap” | 设计 29 × 13 地牢寻宝，把地图、物品、背包、标记、方向、按键映射全部存进手写 HashMap；每步移动与每次重绘都查表 | 采纳 | 键固定为 `"x,y"`，地图表 377 条；地图/物品/状态查询贯穿规则与渲染，HashMap 不是装饰 |
| 2 | 随机生成的地牢可能走不到出口，如何保证可通关？ | “随机挖房间和走廊容易生成无解地图，怎么保证每局一定能通关？” | 3 × 2 房间宏网格 + 蛇形 L 形走廊；用 BFS 选“关门后能切出足够区域”的锁门；用 `winnable()` 逐个校验陷阱，失败就回滚 | 采纳 | 结构约束使全图连通；BFS 检验门是关口；`winnable` 保证钥匙 → 门 → 全部宝物 → 出口可达；多种子测试通过 |
| 3 | 手写 HashMap 选哪种冲突处理、哈希函数和扩容策略？ | “不用内置 Map，桶里用数组还是链表？桶数、哈希函数、扩容怎么定？统计指标怎么设计？” | 数组当链 + FNV-1a 32 位 / 整数混合器；桶数取素数，初始 11；负载因子 > 0.75 时桶数 ×2 取 `nextPrime` 并全量 rehash；记录 entries/buckets/load/rehashes/collisions/avgProbe/maxProbe | 采纳 | 桶内平均链短（实测 1.21 次探测、最长 4），实现与界面统计直接对应；不引入树化/随机种子以保持确定可复现，并在文档中明确最坏为 O(n) |
| 4 | 零依赖、双击即可玩的浏览器页面怎么组织？ | “不要 npm、不要服务器，TypeScript + HTML/CSS 怎么直接运行？” | `web/index.template.html` 存 HTML 骨架与 CSS；`scripts/build.mjs` 用 `stripTypeScriptTypes` 去类型后内联成单文件 `index.html`；页面 377 个 `div.cell` 只创建一次，JS 通过 `id` / `className` 更新显示 | 采纳 | Node 内置能力即可构建，离线双击可玩；模型（HashMap）与视图（DOM）分离，重绘只是按坐标查表写字符和 class |
| 5 | 交互与可复现验证怎么做？ | “怎么让玩家容易操作，又能稳定验证同一局和测试规则？” | 键盘 WASD/方向键 + 屏幕方向键；固定种子 20261217 + 47 步 `DEMO_SCRIPT` 自动演示；「重玩本局」复用同一 seed；导出 `__hashDungeon` 调试接口供 8 项 Node 测试使用 | 采纳 | 自动演示 47 步通关且统计固定；测试覆盖哈希表扩容、生成可通关、规则、渲染；错误输入有明确提示 |
| 6 | 如果所有键撞进同一个桶怎么办？是否限制每桶元素个数或树化？ | “负载因子很低但所有键落在一个桶里还是会 O(n)，真实 HashMap 怎么做？要给每桶设上限吗？” | 说明硬限制每桶个数不可行（拒绝插入/乱挪/截断都会丢数据），真实库用随机种子、长链树化、开放寻址变体等；本项目键是固定的 377 个坐标、本地运行，因此保留确定性 FNV 与拉链法 | 部分采纳 | 采纳“不硬限制每桶长度”的结论；未加入随机种子/树化以维持简单和可复现；代价是理论最坏 O(n)，已在文档与测试指标（`maxProbe`）中说明 |

**人工核对记录**：

- `node scripts/test.mjs`：8 项测试全部通过（HashMap 扩容与统计、377 键规模、同种子复现/不同种子不同、多种子可通关、47 步脚本通关、撞墙与未知指令、三陷阱失败、初始渲染八类图例齐全）；
- `node scripts/build.mjs` 生成单文件 `index.html`，自检无外链、无模块语法、语法可解析；
- 默认种子 20261217 演示：47 步通关，地图表 `entries=377, buckets=797, load=0.473, rehashes=6, collisions=154, avgProbe=1.21, maxProbe=4`；
- 四幅算法/结构图与流程图均按实际源码绘制，SVG 源文件与 2 倍高清 PNG 均保存在 `docs/figures/`。
