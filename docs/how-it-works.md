# hash-dungeon 是怎么工作的 —— 理解笔记

## 1. 背景

这份文档把之前关于 `hash-dungeon` 的讨论重新梳理一遍。先给背景，再讲细节。

`hash-dungeon` 是一个用 TypeScript 写的小型地牢寻宝游戏。这个项目的目标是让一个算法真正跑起来——**手写 HashMap**。游戏里的所有数据都存放在手写的 HashMap 实例里：不用 JavaScript 的 `Map`、`Set`、`WeakMap`、`WeakSet`，不拿普通对象当字典，也不用二维数组存地图。

项目有两套界面，规则完全相同：

- 终端版：`src/main.ts`，374 行。运行 `node src/main.ts --demo`。
- 浏览器版：`web/main.ts` 是 TypeScript 源码。`scripts/build.mjs` 去掉类型后，把结果内联进一个自包含的 `index.html`。双击 `index.html` 即可在浏览器里玩，不需要服务器，也不联网。

关于术语表：仓库里没有 `GLOSSARY.md`，也没有 `GLOSSARY-MAP.md`。所以本文在下面第 2 节自己定义用到的词。各项指标的名字和代码、界面上的名字保持一致。

## 2. 术语

| 术语 | 含义 |
| --- | --- |
| HashMap | 代码里手写的哈希表类，用拉链法（链地址法）解决冲突。 |
| bucket（桶） | 桶数组里的一格。一个桶装一条链。 |
| chain（链） | 一个 JavaScript 数组，元素是 `[key, value]` 二元组。映射到同一个桶的键值对都放在这条链上。 |
| entry（条目） | HashMap 里的一个 `[key, value]` 二元组。 |
| 地图表（map table） | `cells` 这张 HashMap。键：坐标字符串。值：格子对象。 |
| 物品表（item table） | `items` 这张 HashMap。键：坐标字符串。值：`treasure`、`key` 或 `trap`。 |
| 背包表（backpack table） | `inventory` 这张 HashMap。键：`keys`、`treasures`。值：数量。 |
| 标记表（flag table） | `flags` 这张 HashMap。键：`won`、`lost`。值：布尔值。 |
| 方向表（move table） | `MOVES` 这张 HashMap。键：方向字母。值：`[dx, dy]`。 |
| 按键映射（key map） | `KEYMAP` 这张 HashMap。键：方向键名。值：方向字母。 |
| 坐标字符串（coordinate key） | 形如 `"x,y"` 的字符串，例如 `"5,2"`。它是一个地图位置的键。 |
| 格子（cell） | 一个地图位置对应的对象 `{ wall, exit, door, room }`。 |
| 玩家位置 | 两个整数字段 `px` 和 `py`。玩家本身不存进 HashMap。 |
| load（装载因子） | `entries / buckets`。 |
| rehash | 把全部条目搬到新的桶数组里重新计算桶下标。 |
| collision（冲突） | 插入新键时，目标桶里已经有条目。 |
| probe（探测） | 一次 HashMap 操作里的一次键比较。 |
| 探测长度（probe length） | 一次操作里一共比较了几次。 |

## 3. HashMap 细节

### 3.1 存储结构

桶数组的类型是 `Array<Array<[K, V]>>`。每个桶是一个 JavaScript 数组，这个数组就是“链”。它不是带 `next` 指针的链表。每个键值对是一个二元组 `[key, value]`。

构造函数接收 `initialBuckets`（默认 11），然后把桶数设为 `nextPrime(initialBuckets)`。`nextPrime(n)` 返回不小于 `n | 1` 的第一个质数。

游戏里各张表的初始桶数：

| 表 | 初始桶数 |
| --- | --- |
| 地图表 `cells` | 11 |
| 物品表 `items` | 11 |
| 方向表 `MOVES` | 7 |
| 按键映射 `KEYMAP` | 17 |
| 背包表 `inventory` | 5 |
| 标记表 `flags` | 5 |

BFS 和校验函数里临时创建的表用默认的 11 个桶。

### 3.2 哈希函数

`hashCode(key)` 只接受字符串键和数字键，其他类型直接抛错。

字符串键用 32 位 FNV-1a：

```text
h = 0x811c9dc5
对字符串里的每个字符 c：
    h = Math.imul(h XOR c.charCodeAt(0), 0x01000193)
return h >>> 0
```

数字键用整数混合器：

```text
h = key | 0
h = Math.imul(h XOR (h >>> 16), 0x45d9f3b)
h = Math.imul(h XOR (h >>> 16), 0x45d9f3b)
return (h XOR (h >>> 16)) >>> 0
```

`Math.imul` 保证乘法按 32 位整数运算。`>>> 0` 把结果转成无符号 32 位整数。

### 3.3 桶下标与 locate

桶下标的算法是 `hashCode(key) % buckets.length`。桶数永远是质数。质数个桶加上混合过的哈希值，让下标分布更均匀。

`locate(key)` 做这几步：

1. 算出桶下标。
2. 取出这个下标对应的链。
3. 对 i = 0, 1, ..., chain.length - 1 逐个比较 `chain[i][0] === key`。
4. 找到就返回 `[chain, i]`，找不到就返回 `[chain, -1]`。

在这个游戏里每条链都很短。默认演示种子下，地图表有 377 个条目、797 个桶，最长的链只需要 4 次探测。

### 3.4 各个操作和计数器

每次操作都会量出自己的探测长度，并通过 `track(probes)` 更新统计：

- `get`：调用 `locate`。找到时探测长度是 `i + 1`，找不到时是 `chain.length + 1`。返回对应的值或者 `undefined`。
- `set`，键已存在：在原来的二元组里直接替换值。探测长度是 `i + 1`。条目数不变。
- `set`，新键：把二元组 `push` 到链尾。条目数加 1。探测长度是入链后的 `chain.length`。如果 `chain.length > 1`，`collisions` 加 1。然后如果 `load > 0.75`，调用 `rehash`。
- `delete`：调用 `locate`。探测长度和 `get` 一样。找到就用 `splice` 删掉这个二元组，条目数减 1。链不会缩短，也不用墓碑标记。
- `has`：只调用 `locate`，返回 true 或 false。它不调用 `track`，所以 `has` 不会改变 `avgProbe` 和 `maxProbe`。游戏里 `flags.has("won")` 这类判断走的就是这个操作。
- `entries` 和 `values`：按桶下标顺序扫描桶数组，每条链按数组里的顺序取出。

探测相关的计数器：`probeTotal` 是所有探测长度之和，`probeOps` 是被统计的操作次数，`maxProbe` 是单次操作的最大探测长度。`avgProbe = probeTotal / probeOps`（`probeOps` 为 0 时是 0）。

`collisions` 只有一条规则：**只有新键插入到一条已经有元素的链里时，它才加 1。** 更新已有的键不算，rehash 重新插入也不算。

### 3.5 扩容与 rehash

`set` 在插入新条目之后检查 `count / buckets.length > 0.75`，满足就调用 `rehash()`。注意条件是严格大于 0.75。

`rehash()` 做这几步：

1. 用 `entries()` 把所有条目收集到一个数组。
2. 令 `n = nextPrime(oldBucketCount * 2)`。
3. 创建 `n` 条空链，替换原来的桶数组。
4. 把每个旧二元组直接 `push` 进 `hashCode(key) % n` 对应的链。这一步不调用 `set`，所以不计 collision，也不记探测次数。
5. `rehashes` 加 1。

`rehash()` 不会清零 `collisions`、`probeTotal`、`probeOps`、`maxProbe`。这些计数器统计的是这张表从创建到现在的累计值。

种子 20261217 开局时，生成器先把 377 个格子全部作为“墙”插入地图表，地图表的扩容过程如下：

| 第几次 rehash | 旧桶数 | 新桶数 | 触发时的条目数 | 触发时的 load |
| --- | --- | --- | --- | --- |
| 1 | 11 | 23 | 9 | 9 / 11 = 0.818 |
| 2 | 23 | 47 | 18 | 18 / 23 = 0.783 |
| 3 | 47 | 97 | 36 | 36 / 47 = 0.766 |
| 4 | 97 | 197 | 73 | 73 / 97 = 0.753 |
| 5 | 197 | 397 | 148 | 148 / 197 = 0.751 |
| 6 | 397 | 797 | 298 | 298 / 397 = 0.751 |

全部插入完成后：`entries = 377`，`buckets = 797`，`load = 377 / 797 = 0.473`。

初始界面上的冲突累计值是 154。这个数字就是这 377 次插入过程中撞到非空桶的总次数。插入之后，生成器只是原地修改格子对象的字段（`wall = false`、`exit = true`、`door = true`）。地图表不再增加或删除条目，所以游戏中地图表的 `entries`、`buckets`、`rehashes`、`collisions` 都保持不变。

### 3.6 复杂度

设 n 是条目数，b 是桶数。

| 操作 | 平均 | 最坏情况或说明 |
| --- | --- | --- |
| `get`、`set`、`has`、`delete` | O(1) | 所有键挤进一条链时退化为 O(n) |
| 会触发 `rehash` 的那次 `set` | 均摊 O(1) | 单次 O(n) |
| 空间 | O(n + b) | 桶数组加上所有二元组 |
| 29 x 13 地图的构建 | O(R x C) | 377 次插入，外加 BFS 和可通关校验 |
| 走一步 | O(1) | 常数次 HashMap 操作 |
| 整版重绘一次 | O(R x C) | 377 个位置，每个非玩家格查两次表 |

BFS 和可通关校验也全靠 HashMap 查找。在这张表链很短的前提下，期望时间是 O(R x C)。

### 3.7 游戏里各张表用在哪

| 表 | 键 | 值 | 开局条目数 | 游戏中的变化 |
| --- | --- | --- | --- | --- |
| 地图表 `cells` | 坐标字符串 | 格子对象 | 377 | 条目数不变。原地改格子字段，例如 `door = false`。 |
| 物品表 `items` | 坐标字符串 | `treasure`、`key`、`trap` | 7（3 宝物、1 钥匙、3 陷阱） | 拾取或踩陷阱时 `delete`，条目数减少。 |
| 背包表 `inventory` | `keys`、`treasures` | 数字 | 2 | 拾取或开门时 `set` 成新数量。 |
| 标记表 `flags` | `won`、`lost` | 布尔 | 0 | 通关或失败时 `set(..., true)`，条目数变成 1。 |
| 方向表 `MOVES` | `w`、`a`、`s`、`d` | `[dx, dy]` | 4 | 不变。 |
| 按键映射 `KEYMAP` | 方向键名 | 方向字母 | 4 | 不变。 |

### 3.8 开一局新游戏：先建数据，再画界面

游戏先建好 HashMap，然后才画棋盘。它不是先画棋盘，中间也没有出现二维数组。

1. `generate(seed)` 创建空的地图表：`new HashMap<string, Cell>()`。
2. 对 29 x 13 的所有坐标调用 `cells.set(cellKey(x, y), { wall: true, exit: false, door: false, room: false })`。这一步就完成了全部 6 次 rehash，地图表的统计数值也在这时定下来。
3. 挖房间、挖走廊。`carve(x, y)` 先 `cells.get(cellKey(x, y))`，再把取出的格子对象改成 `c.wall = false`。
4. 设起点、出口、锁门。在表上跑 `bfs(cells, ...)` 和 `winnable(...)` 做校验；这些检查还会用新的 HashMap 存距离、阻挡位置、可达的钥匙等。如果陷阱位置不安全，就换个位置再校验。
5. 建物品表：`new HashMap<string, Item>()`。再用 `items.set(坐标字符串, "treasure" | "key" | "trap")` 把宝物、钥匙、陷阱放进去。
6. `new Game(seed)` 保存这两张表，把 `px`、`py` 设为起点，把背包表里的 `keys`、`treasures` 置 0，标记表保持为空。
7. `setGame(game)` 调用 `renderAll()`。这是这一局第一次让界面去读这些表。

“新游戏”和“重玩本局”会按种子重新创建整个 HashMap，但不会重新创建页面元素。棋盘那 377 个 div 从页面打开起就一直存在。

### 3.9 走一步的完整流程

1. 按键或点按钮得到一个方向。`MOVES.get(dir)` 取出 `[dx, dy]`。
2. 算出下一格坐标 `nx = px + dx`、`ny = py + dy`，拼成 `key = "nx,ny"`。
3. `cells.get(key)` 取到格子。如果格子不存在或者 `cell.wall` 为真，移动到此为止，步数不变。
4. 如果 `cell.door` 为真，读 `inventory.get("keys")`。钥匙为 0 就停在这里；钥匙至少 1 把，就把格子对象里的 `door` 改成 `false`，背包表里的 `keys` 改成减 1 后的数量，然后继续。
5. 令 `px = nx`、`py = ny`，步数加 1。
6. `items.get(key)` 查地上有没有东西。有东西就 `items.delete(key)`，然后按种类处理：
   - `treasure`：`inventory.set("treasures", 数量 + 1)`。
   - `key`：`inventory.set("keys", 数量 + 1)`。
   - `trap`：HP 减 2。HP 变成 0 就 `flags.set("lost", true)`。
7. 如果 `cell.exit` 为真，读 `inventory.get("treasures")`。宝物至少 1 件就 `flags.set("won", true)`；一件都没有就写一条提示，游戏继续。
8. `renderAll()` 重新读表，更新棋盘、HUD、统计卡片和日志。如果标记表里已经有 `won` 或 `lost`，就弹出结算层。

### 3.10 统计卡片的每个数字

种子 20261217 开局第一屏显示：

`entries 377 · buckets 797 · load 0.473 · rehashes 6 · collisions 154 · avgProbe 1.21 · maxProbe 4`

| 指标 | 在代码里的含义 | 游戏中的变化 |
| --- | --- | --- |
| `entries` | 地图表的条目数。 | 不变（377）。 |
| `buckets` | 地图表的桶数组长度。 | 不变（797）。 |
| `load` | `entries / buckets`，上限 0.75。 | 地图表不变（0.473）。 |
| `rehashes` | 桶数组重建的次数。 | 地图表不变（6）。 |
| `collisions` | 建表以来新键插入到非空桶的累计次数。 | 地图表不变（154）。 |
| `avgProbe` | 被统计的 `get`、`set`、`delete` 的平均探测长度。 | 会轻微变化，因为每一步移动和每次重绘都在增加探测次数。 |
| `maxProbe` | 单次被统计操作的最大探测长度。 | 一般保持 4。 |

地图表的数字看起来“不动”，是因为游戏过程中地图表从不增删条目。但表一直在被用：每走一步要读一次目标格子，每次重绘要读全部 377 个位置，探测计数也跟着一直涨。

主数字下面那三行是另外三张独立的 HashMap：

- 道具（`items`）：物品表。随着你捡起东西或踩掉陷阱，条目数从 7 往下降。默认种子跑完演示脚本后是 3。
- 背包（`inventory`）：背包表。固定 2 个条目 `keys` 和 `treasures`，值会变，条目数和桶数不变。
- 标记（`flags`）：标记表。开局 0 个条目，通关或失败后变成 1 个条目。

## 4. UI 简述

这一节只讲大概。UI 只是 HashMap 数据的显示层。

- 页面用的是 HTML、CSS 和 DOM，没有 Canvas，也没有图片文件。
- `index.html` 里只有一个空容器 `<div id="board">`。页面加载时代码创建 377 个 `<div class="cell">` 塞进这个容器，按行序存进一个一维数组 `cellEls`。整个过程只做一次。
- CSS Grid 把容器分成 29 等列，每个格子 `aspect-ratio: 1 / 1` 是正方形。浏览器自动把这 377 个平铺的 div 排成 29 列 × 13 行。
- `updateBoard(game)` 用两重循环遍历 `y = 0..12`、`x = 0..28`，对每个位置调用 `game.tileAt(x, y)`。`tileAt` 里面去查 `cells.get("x,y")` 和 `items.get("x,y")`，再判断是不是玩家所在的 `px, py`（是就返回 `@`）。然后给对应 div 写 `textContent`（字符）和 `className`（如 `cell-treasure`、`cell-wall`），颜色、发光和动画都由 CSS 类决定。
- 同一次重绘还更新 HUD、统计卡片和事件日志。页面上还有屏幕方向键、“新游戏”、“重玩本局”、“自动演示”，以及胜负结算层。宽屏两栏，窄屏自动上下堆叠。
- 用 Java 的视角看：界面这部分就像 `JPanel` 配 `GridLayout(13, 29)` 再加一个长度为 377 的 `JLabel[]`。地图表是数据（模型），DOM 元素只是显示（视图）。

## 5. 文件与检查

| 路径 | 作用 |
| --- | --- |
| `web/main.ts` | 浏览器版源码：HashMap 类、游戏规则、地牢生成器、界面逻辑 |
| `web/index.template.html` | 页面结构与 CSS |
| `index.html` | 生成出来的自包含页面，打开这个文件就能玩 |
| `scripts/build.mjs` | 剥离 TypeScript 类型并生成 `index.html` |
| `scripts/test.mjs` | Node 下的逻辑测试：HashMap、地牢生成、规则、渲染 |
| `src/main.ts` | 终端版，规则和 HashMap 设计与浏览器版相同 |
| `docs/how-it-works.md` | 本文档 |

常用命令：

```sh
open index.html             # 打开浏览器版
node scripts/build.mjs      # 从 web/main.ts 重新生成 index.html
node scripts/test.mjs       # 跑逻辑和规则测试
node src/main.ts --demo     # 跑终端版演示
```

已经核对过的事实：`node scripts/test.mjs` 8 项全部通过；`node src/main.ts --demo` 退出码为 0，47 步带着 3 件宝物通关；演示输出里的统计为 `entries=377 buckets=797 load=0.473 rehashes=6 collisions=154 avgProbe=1.21 maxProbe=4`。

## 6. 一句话总结

游戏把每一格地图存成手写 HashMap 里的一个条目，键是 `"x,y"` 文本，玩家另外用两个整数记录位置。每走一步：算出下一格坐标 → 查地图表判断能不能走、是不是门或出口 → 需要时改物品表、背包表、标记表 → 再按坐标把 377 个格子从表里查一遍重新画出来。HashMap 是数据仓库，DOM 只是显示器。
