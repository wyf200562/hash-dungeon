# hash-dungeon（地牢寻宝）

一个零依赖的 TypeScript 地牢寻宝小游戏：终端版是单文件 `src/main.ts`（约 374 行），用 Node 24 原生类型剥离直接运行（`node src/main.ts`，无需编译/安装依赖）；浏览器版是仓库根目录的**单文件 `index.html`**，双击即可在浏览器里玩，无需服务器或联网。全部游戏数据都存放在**手写 HashMap**（链地址法 + 素数桶数 + 0.75 装载因子扩容）中，不使用 JS 原生 `Map` / `Set` / `WeakMap` / `WeakSet`。

## 浏览器版（直接双击打开）

**打开方式**（不需要任何服务器、构建产物已提交、`file://` 可直接运行、无外链/CDN/模块脚本）：

```sh
open index.html          # macOS 直接打开
# 或者：双击 Finder 里的 index.html，再拖进任意现代浏览器
```

浏览器版是单个自包含的 `index.html`（CSS 与 JS 全部内联，普通 `<script>`，不是 ES module，因此没有 `file://` 模块 CORS 问题）。它和 CLI 使用相同的规则、29x13 种子地牢生成器与 0.75 装载因子 HashMap 实现：

- **界面**：顶部标题“地牢寻宝 · Hash Dungeon”；左侧是由手写 HashMap 实时绘制的 29x13 棋盘（`@` 玩家、`#` 墙、`.` 地板、`E` 出口、`T` 宝物、`K` 钥匙、`D` 锁门、`^` 陷阱，带图例、玩家高亮、移动弹跳与踩陷阱红闪）；右侧是 HUD、HashMap 统计卡片和中文事件日志。宽屏两栏，窄屏自动堆叠。
- **操作**：键盘 `W/A/S/D` 或方向键移动（方向键会阻止页面滚动）；屏幕上的方向键按钮支持鼠标与触摸。`新游戏` 使用随机新种子；`重玩本局` 用同一种子重置；`▶ 自动演示` 用固定种子 `20261217` 自动播放内置通关脚本（约 8.5 秒走完 47 步并弹出胜利结算，再次点击或手动移动可停止）。
- **规则**：与 CLI 相同——捡 `T` 得宝物，捡 `K` 得钥匙，持钥匙撞 `D` 消耗 1 把钥匙永久开门并进入；踩 `^` 扣 2 HP（初始 6 HP，陷阱消失，HP 归零失败）；带着至少 1 件宝物走上 `E` 获胜。胜负后弹出结算覆盖层，显示宝物、步数、剩余 HP、种子，提供“再来一局”（新随机种子）与“重玩本局”（同种子）。
- **HUD**：HP 红心（6/6）、钥匙数量、宝物 x/3、步数、当前种子与状态。
- **HashMap 统计卡片**（始终可见的高亮卡片）：地图表的 `entries`（377）、`buckets`（797）、`load`（0.473）与朝向 0.75 阈值的进度条，以及 `rehashes`（扩容次数）、`collisions`（插入到非空桶的次数）、`avgProbe` / `maxProbe`（平均/最大探测长度）；下方还有道具、背包、标记三张表各自的 `entries / buckets / collisions`。统计是实时的，界面每次重绘都会真实调用 `HashMap.get` 读取格子，因此 `avgProbe` 等探测统计会随操作轻微变化。
- **事件日志**：中文显示最近事件（如“拾取宝物! 现有宝物 1 件”“用掉 1 把钥匙打开了锁门”“踩中陷阱! HP -2”“寻宝成功!”），带回合编号与颜色区分。

**重新构建**（Node 24 自带 `module.stripTypeScriptTypes`，零依赖、无需 `npm install`）：

```sh
node scripts/build.mjs   # 剥离 web/main.ts 类型并内联进 web/index.template.html，生成根目录 index.html
node scripts/test.mjs    # 无浏览器逻辑测试：node:vm 中运行内联脚本，校验 HashMap、地牢生成、通关/失败规则
```

- 源码：`web/main.ts`（游戏逻辑 + 界面逻辑，无 `import`/`export`，只使用可擦除的 TS 语法）、`web/index.template.html`（内联 CSS 与页面结构）。
- 构建脚本会把类型剥离后的 JS 内联进单个 `index.html`，并自检：无 `http(s)://` 外链、无 `type="module"`、无 `import/export` 残留、内联脚本可解析。
- 浏览器版源码同样完全不使用 `Map` / `Set` / `WeakMap` / `WeakSet`，也不拿普通对象当字典：`cells`、`items`、`inventory`、`flags`、`MOVES`、`KEYMAP` 全是手写 `HashMap`（字符串键用 FNV-1a，数字键用整数混合终结器，装载因子 > 0.75 时扩到下一素数并全量 rehash）。

## 运行（终端版）

```sh
node src/main.ts                                 # 交互模式（需要 TTY）：WASD / 方向键移动，q 退出
node src/main.ts --demo                          # 固定种子 + 内置脚本逐步演示（非交互，可直接重定向）
node src/main.ts --seed 42 --script "dddddwwss..."   # 指定种子与 WASD 脚本（非交互）
node src/main.ts --help                          # 帮助
```

- 交互模式检测 `process.stdin.isTTY`，使用 `node:readline` 的 `emitKeypressEvents` + `stdin.setRawMode(true)` 读取按键，每回合用 ANSI 清屏重绘，并显示 HUD 与哈希表统计。
- 非交互模式（`--demo` / `--seed ... --script ...`）不进入 raw mode，逐回合打印移动与事件，结束时打印结果、最终地图和哈希表统计；stdin 不是 TTY 也可运行。
- 退出码：正常结束（胜利、失败、脚本跑完、q 退出、`--help`）为 `0`；参数错误、脚本含非法字符、非 TTY 下既无 `--demo` 也无 `--script` 为 `1`。
- `package.json` 仅声明 `"type": "module"` 和便捷脚本，无任何依赖；无需 `npm install`。

## 规则与图例

| 符号 | 含义 |
| --- | --- |
| `@` | 玩家 |
| `#` | 墙 |
| `.` | 地板 |
| `E` | 出口 |
| `T` | 宝物（共 3 件） |
| `K` | 钥匙（1 把） |
| `D` | 锁门（1 扇） |
| `^` | 陷阱（共 3 个） |

- 移动：交互模式用 `W/A/S/D` 或方向键，`q` / `Ctrl+C` 退出；脚本模式用 `wasd`（大小写、空格、逗号会被规范化/忽略），`q` 可中途退出。
- 踩到 `K` 拾取钥匙；持钥匙撞向 `D` 时消耗 1 把钥匙、永久打开该门并进入该格；没有钥匙时被挡住（不消耗步数）。
- 踩到 `T` 拾取宝物；踩到 `^` 扣 2 点 HP（初始 6 HP，陷阱触发后消失）；HP 归零立即失败。只有真正移动时才增加步数（撞墙/被锁门挡住不算）。
- 带着至少 1 件宝物走上 `E` 即胜利；没有宝物到达出口只会提示“至少要带 1 件宝物才能离开”，可以继续探索。
- 胜负结果都算“运行完成”，退出码为 `0`。

## 随机地牢与可通关保证

- 种子经 `mulberry32` 生成确定性随机数；同一种子每次生成完全相同的地图、门、道具与陷阱。
- 地图为 `29x13`：在 3x2 宏网格中各放一间随机尺寸的房间（互不重叠），按蛇形顺序用 L 形走廊连接。
- 锁门 `D` 放在真正的“关口”格（屏蔽它后至少有门后区域不可达）。钥匙与 2 件宝物放在门的起点侧可达区域，另 1 件宝物放在门后；拿到钥匙开门即可走遍全图。
- 陷阱只放在房间地板上，且每放一个都会调用 `winnable()` 做 BFS 校验：门关着时起点可拿到钥匙、开门后不踩任何陷阱也能到达出口和全部宝物。因此每个种子都必定可通关；只有主动连踩 3 个陷阱（-6 HP）才会失败。

## 手写 HashMap 设计（`src/main.ts` 与浏览器版 `web/main.ts`）

- 桶数组 `private buckets: Array<Array<[K, V]>> = []`，链地址法解决冲突。
- 哈希函数：字符串用 32 位 FNV-1a；数字用 xor-shift + `Math.imul` 整数混合终结器；其他键类型抛错。
- API：`get`、`set`、`has`、`delete`、`size`、`entries`、`values`、`stats`。
- 装载因子超过 `0.75` 时将桶数扩到 `nextPrime(桶数 * 2)`，并全量 rehash 所有条目。
- 统计：`rehashes`（扩容次数）、`collisions`（插入到非空桶的次数）、`avgProbe` / `maxProbe`（查找/写入/删除的探测长度统计）。

游戏中的使用位置：

- `cells: HashMap<"x,y", Cell>` —— 完整地图网格（墙/地板/出口/锁门/是否房间），共 377 格。
- `items: HashMap<"x,y", Item>` —— 地面道具（`treasure` / `key` / `trap`）。
- `inventory: HashMap<string, number>` —— 背包计数（`keys`、`treasures`）。
- `flags: HashMap<string, boolean>` —— 局面标记（`won`、`lost`）。
- `MOVES: HashMap<string, [number, number]>` 与 `KEYMAP: HashMap<string, string>` —— 方向向量与按键映射。
- HUD 下方实时显示 `entries / buckets / load / rehashes / collisions / avgProbe / maxProbe`；浏览器版在右侧高亮统计卡片中展示同一组指标及道具/背包/标记三张表。

## 复杂度

- `HashMap.get / set / has / delete`：平均 `O(1)`（链地址法）；扩容 rehash 单次 `O(n)`，均摊 `O(1)`。
- 单步移动：平均 `O(1)`（对 `cells` 与 `items` 各做常数次哈希查找）。
- 地牢生成与 BFS / 可通关校验：`O(R*C)` 时间与空间（`R*C = 29*13`）。

## 验证示例

```sh
node src/main.ts --demo
# == 地牢寻宝 / Hash Dungeon ==
# 种子: 20261217 | 模式: demo | 地图: 29x13
# ...
# [回合 2] D → → (6,3) 拾取宝物! 现有宝物 1 件
# [回合 3] S ↓ → (6,4) 拾取钥匙! 现有钥匙 1 把
# [回合 14] D → → (15,4) 用掉 1 把钥匙打开了锁门
# [回合 27] S ↓ → (23,9) 拾取宝物! 现有宝物 3 件
# [回合 47] A ← → (5,9) 带着 3 件宝物抵达出口，寻宝成功!
# 结果: 胜利! 带着 3 件宝物逃出地牢
# 最终状态: HP 6/6 | 钥匙 0 | 宝物 3/3 | 步数 47
# 哈希表(地图): entries=377 buckets=797 load=0.473 rehashes=6 collisions=154 avgProbe=1.21 maxProbe=4
```

其他检查：

```sh
grep -nE 'new (Map|Set|WeakMap|WeakSet)|WeakMap|WeakSet' src/main.ts   # 无匹配（只有手写 HashMap）
wc -l src/main.ts                                      # 374
node src/main.ts --seed 42 --script "dddddwwssddddaaaaaaawasddddddddddddsdddssssaaaaaaawaaaaaaaaaa"
node src/main.ts --help
node src/main.ts --nope            # 退出码 1
node src/main.ts --script "wx"     # 退出码 1
```
