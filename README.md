# hash-dungeon（地牢寻宝）

一个零依赖的 TypeScript 终端地牢寻宝小游戏：单文件 `src/main.ts`（约 374 行），用 Node 24 原生类型剥离直接运行（`node src/main.ts`，无需编译/安装依赖）。全部游戏数据都存放在**手写 HashMap**（链地址法 + 素数桶数 + 0.75 装载因子扩容）中，不使用 JS 原生 `Map` / `Set` / `WeakMap` / `WeakSet`。

## 运行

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

## 手写 HashMap 设计（`src/main.ts`）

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
- HUD 下方实时显示 `entries / buckets / load / rehashes / collisions / avgProbe / maxProbe`。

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
