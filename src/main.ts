/**
 * hash-dungeon — 终端地牢寻宝 (Hash Dungeon)
 * 用法: node src/main.ts [交互 TTY: WASD/方向键移动, q 退出] | --demo [固定种子+内置脚本]
 *       node src/main.ts --seed <n> --script "<wasd>" [非交互] | --help
 * 规则: @玩家 #墙 .地板 E出口 T宝物 K钥匙 D锁门 ^陷阱。T 得宝物, K 得钥匙, 持钥匙
 *       撞 D 开门并消耗钥匙, ^ 扣 2 HP (初始 6, 归零失败); 带 >=1 宝物走上 E 获胜。
 *       同一种子生成同一地牢; 钥匙在门前可达区, 陷阱不阻断必胜路线, 故必定可通关。
 * 存储: cells / items / inventory / flags / MOVES / KEYMAP 全是手写 HashMap, 无 JS Map/Set。
 * 复杂度: HashMap get/set/has/delete 均摊 O(1); 装载因子 > 0.75 扩到下一素数并全量
 *       rehash (单次 O(n), 均摊 O(1)); 单步移动 O(1); 生成与 BFS O(R*C) (29*13)。
 */

import * as readline from "node:readline";
const W = 29, H = 13, DEFAULT_SEED = 20261217, LOAD_LIMIT = 0.75;
const PLAYER_HP = 6, TRAP_DAMAGE = 2, TREASURE_COUNT = 3, KEY_COUNT = 1, TRAP_COUNT = 3;
type Cell = { wall: boolean; exit: boolean; door: boolean; room: boolean };
type Item = "treasure" | "key" | "trap";
type Room = { x: number; y: number; w: number; h: number };
type KeyInfo = { name?: string; ctrl?: boolean };
type Options = { demo: boolean; seed: number; script: string | null; help: boolean };
type HashStats = { entries: number; buckets: number; load: number; rehashes: number; collisions: number; avgProbe: number; maxProbe: number };
const STEPS: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ROOM_ORDER: Array<[number, number]> = [[0, 0], [1, 0], [2, 0], [2, 1], [1, 1], [0, 1]];
const DEMO_SCRIPT = "sdsdddddsddwddddddddddsssssaaaaaaaasaaaaaaaawaa"; // 种子 20261217 的通关路线
function isPrime(n: number): boolean {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
  return true;
}
function nextPrime(n: number): number { let p = Math.max(3, n | 1); while (!isPrime(p)) p += 2; return p; }
/** 手写哈希表: 链地址法 + 素数桶数 + 装载因子 0.75 扩容; 支持 string / number 键。 */
class HashMap<K, V> {
  private buckets: Array<Array<[K, V]>> = [];
  count = 0; collisions = 0; rehashes = 0; probeTotal = 0; probeOps = 0; maxProbe = 0;
  constructor(initialBuckets = 11) {
    for (let i = 0, n = nextPrime(initialBuckets); i < n; i++) this.buckets.push([]);
  }
  private hashCode(key: K): number {
    if (typeof key === "string") { // FNV-1a 32-bit
      let h = 0x811c9dc5;
      for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
      return h >>> 0;
    }
    if (typeof key === "number") { // 整数混合终结器
      let h = key | 0;
      h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
      return (h ^ (h >>> 16)) >>> 0;
    }
    throw new Error("HashMap 只支持 string / number 键");
  }
  private locate(key: K): [Array<[K, V]>, number] {
    const chain = this.buckets[this.hashCode(key) % this.buckets.length];
    for (let i = 0; i < chain.length; i++) if (chain[i][0] === key) return [chain, i];
    return [chain, -1];
  }
  private track(probes: number): void {
    this.probeTotal += probes; this.probeOps++;
    if (probes > this.maxProbe) this.maxProbe = probes;
  }
  get(key: K): V | undefined {
    const [chain, i] = this.locate(key);
    this.track(i >= 0 ? i + 1 : chain.length + 1);
    return i >= 0 ? chain[i][1] : undefined;
  }
  has(key: K): boolean { return this.locate(key)[1] >= 0; }
  set(key: K, value: V): void {
    const [chain, i] = this.locate(key);
    if (i >= 0) { chain[i][1] = value; this.track(i + 1); return; }
    chain.push([key, value]); this.count++; this.track(chain.length);
    if (chain.length > 1) this.collisions++;
    if (this.count / this.buckets.length > LOAD_LIMIT) this.rehash();
  }
  delete(key: K): boolean {
    const [chain, i] = this.locate(key);
    this.track(i >= 0 ? i + 1 : chain.length + 1);
    if (i < 0) return false;
    chain.splice(i, 1); this.count--;
    return true;
  }
  private rehash(): void {
    const old = this.entries();
    const n = nextPrime(this.buckets.length * 2);
    this.buckets = Array.from({ length: n }, (): Array<[K, V]> => []);
    for (const [k, v] of old) this.buckets[this.hashCode(k) % n].push([k, v]);
    this.rehashes++;
  }
  get size(): number { return this.count; }
  entries(): Array<[K, V]> { return this.buckets.flat().map(([k, v]) => [k, v] as [K, V]); }
  values(): V[] { return this.buckets.flat().map(([, v]) => v); }
  stats(): HashStats {
    return { entries: this.count, buckets: this.buckets.length, load: this.count / this.buckets.length,
      rehashes: this.rehashes, collisions: this.collisions, maxProbe: this.maxProbe,
      avgProbe: this.probeOps > 0 ? this.probeTotal / this.probeOps : 0 };
  }
}
function makeRng(seed: number): () => number { // mulberry32
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function cellKey(x: number, y: number): string { return x + "," + y; }
function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}
/** BFS: 从 (sx, sy) 出发可达格子及距离; blocked 中列出的格子视为墙。 */
function bfs(cells: HashMap<string, Cell>, sx: number, sy: number, blocked?: HashMap<string, boolean>): HashMap<string, number> {
  const dist = new HashMap<string, number>();
  const queue: Array<[number, number]> = [[sx, sy]];
  dist.set(cellKey(sx, sy), 0);
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head], d = dist.get(cellKey(x, y)) ?? 0;
    for (const [dx, dy] of STEPS) {
      const nx = x + dx, ny = y + dy, key = cellKey(nx, ny), cell = cells.get(key);
      if (blocked?.has(key) || !cell || cell.wall || dist.has(key)) continue;
      dist.set(key, d + 1); queue.push([nx, ny]);
    }
  }
  return dist;
}
/** 验证存在不踩陷阱的必胜路线: 先到钥匙 (门关着) -> 开门 -> 到达出口和所有宝物。 */
function winnable(cells: HashMap<string, Cell>, items: HashMap<string, Item>, traps: string[], startKey: string, keyKey: string, doorKey: string, exitKey: string): boolean {
  const wall = new HashMap<string, boolean>();
  for (const t of traps) wall.set(t, true); if (doorKey) wall.set(doorKey, true);
  const [sx, sy] = startKey.split(",").map(Number);
  if (!bfs(cells, sx, sy, wall).has(keyKey)) return false;
  wall.delete(doorKey);
  const all = bfs(cells, sx, sy, wall);
  if (!all.has(exitKey)) return false;
  for (const [k, item] of items.entries()) if (item === "treasure" && !all.has(k)) return false;
  return true;
}
function generate(seed: number): { cells: HashMap<string, Cell>; items: HashMap<string, Item>; sx: number; sy: number } {
  const rng = makeRng(seed);
  const cells = new HashMap<string, Cell>();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells.set(cellKey(x, y), { wall: true, exit: false, door: false, room: false });
  // 3x2 宏网格各放一间房, 按蛇形顺序相连: 房间互不重叠, 连通性稳定
  const rooms: Room[] = [];
  for (const [col, row] of ROOM_ORDER) {
    const w = 4 + Math.floor(rng() * 3), h = 3 + Math.floor(rng() * 2);
    const x = col * 9 + 1 + Math.floor(rng() * (9 - w)), y = row * 6 + 1 + Math.floor(rng() * (6 - h));
    rooms.push({ x, y, w, h });
  }
  const carve = (x: number, y: number, room = false): void => {
    const c = cells.get(cellKey(x, y)); if (c) { c.wall = false; if (room) c.room = true; }
  };
  for (const r of rooms) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) carve(x, y, true);
  const center = (r: Room): [number, number] => [r.x + (r.w >> 1), r.y + (r.h >> 1)];
  const line = (x: number, y: number, tx: number, ty: number): void => {
    while (x !== tx) carve((x += Math.sign(tx - x)), y);
    while (y !== ty) carve(x, (y += Math.sign(ty - y)));
  };
  for (let i = 1; i < rooms.length; i++) {
    const [ax, ay] = center(rooms[i - 1]), [bx, by] = center(rooms[i]);
    if (rng() < 0.5) { line(ax, ay, bx, ay); line(bx, ay, bx, by); } else { line(ax, ay, ax, by); line(ax, by, bx, by); }
  }
  const [sx, sy] = center(rooms[0]), [ex, ey] = center(rooms[rooms.length - 1]);
  const exitCell = cells.get(cellKey(ex, ey)); if (exitCell) exitCell.exit = true;
  // 锁门选在真正的关口: 屏蔽它后至少 2 格不可达 (门自身 + 门后区域);
  // 钥匙放在门前可达区, 拿钥匙开门即可走遍全图, 保证必定可通关。
  const startKey = cellKey(sx, sy), exitKey = cellKey(ex, ey);
  const fullReach = bfs(cells, sx, sy);
  const candidates = shuffle(fullReach.entries().map(([k]) => k).filter((k) => k !== startKey && k !== exitKey), rng);
  let doorKey = "", reachable = fullReach;
  for (const candidate of candidates.slice(0, 80)) {
    const [dx, dy] = candidate.split(",").map(Number), cut = new HashMap<string, boolean>(); cut.set(candidate, true);
    const blocked = bfs(cells, sx, sy, cut);
    const roomFront = blocked.entries().filter(([k]) => k !== startKey && k !== exitKey && cells.get(k)?.room === true).length;
    if (blocked.size >= TREASURE_COUNT + KEY_COUNT + 2 && roomFront >= TREASURE_COUNT + KEY_COUNT + TRAP_COUNT && fullReach.size - blocked.size >= (blocked.has(exitKey) ? 2 : 3)) {
      doorKey = candidate; reachable = blocked; break;
    }
  }
  if (doorKey) { const doorCell = cells.get(doorKey); if (doorCell) doorCell.door = true; }
  const front = shuffle(reachable.entries().map(([k]) => k).filter((k) => k !== startKey && k !== exitKey && k !== doorKey), rng);
  const items = new HashMap<string, Item>();
  let p = 0, keyKey = "";
  for (let i = 0; i < (doorKey ? TREASURE_COUNT - 1 : TREASURE_COUNT); i++) items.set(front[p++], "treasure");
  for (let i = 0; i < KEY_COUNT; i++) { keyKey = front[p++]; items.set(keyKey, "key"); }
  if (doorKey) {
    const guarded = shuffle(fullReach.entries().map(([k]) => k).filter((k) => k !== doorKey && k !== exitKey && !reachable.has(k)), rng);
    items.set(guarded[0], "treasure");
  }
  // 陷阱只放房间地板, 且每放一个都验证仍存在不踩陷阱的必胜路线
  const frontRooms = shuffle(front.slice(p).filter((k) => cells.get(k)?.room === true), rng);
  const traps: string[] = [];
  for (const k of frontRooms) {
    if (traps.length >= TRAP_COUNT) break;
    items.set(k, "trap"); traps.push(k);
    if (!winnable(cells, items, traps, startKey, keyKey, doorKey, exitKey)) { traps.pop(); items.delete(k); }
  }
  return { cells, items, sx, sy };
}
const MOVES = new HashMap<string, [number, number]>(7);
const KEYMAP = new HashMap<string, string>(17);
for (const [dir, dx, dy] of [["w", 0, -1], ["s", 0, 1], ["a", -1, 0], ["d", 1, 0]] as Array<[string, number, number]>) {
  MOVES.set(dir, [dx, dy]); KEYMAP.set(dir, dir);
}
for (const [key, dir] of [["up", "w"], ["down", "s"], ["left", "a"], ["right", "d"]] as Array<[string, string]>) KEYMAP.set(key, dir);
function dirLabel(dir: string): string {
  return dir === "w" ? "W ↑" : dir === "s" ? "S ↓" : dir === "a" ? "A ←" : dir === "d" ? "D →" : dir;
}
class Game {
  inventory = new HashMap<string, number>(5);
  flags = new HashMap<string, boolean>(5);
  hp = PLAYER_HP;
  steps = 0;
  seed: number; cells: HashMap<string, Cell>; items: HashMap<string, Item>; px: number; py: number;
  constructor(seed: number) {
    this.seed = seed;
    const d = generate(seed);
    this.cells = d.cells; this.items = d.items; this.px = d.sx; this.py = d.sy;
    this.inventory.set("keys", 0); this.inventory.set("treasures", 0);
  }
  over(): boolean { return this.flags.has("won") || this.flags.has("lost"); }
  result(): string {
    if (this.flags.has("won")) return `胜利! 带着 ${this.inventory.get("treasures")} 件宝物逃出地牢`;
    return this.flags.has("lost") ? "失败! 你倒在了陷阱中" : "未结束 (脚本已执行完)";
  }
  private add(key: string, delta: number): number {
    const next = (this.inventory.get(key) ?? 0) + delta; this.inventory.set(key, next); return next;
  }
  step(dir: string): string[] {
    const events: string[] = [];
    if (this.over()) return events;
    const delta = MOVES.get(dir);
    if (!delta) return [`未知指令: ${dir}`];
    const nx = this.px + delta[0], ny = this.py + delta[1], key = cellKey(nx, ny);
    const cell = this.cells.get(key);
    if (!cell || cell.wall) return ["撞墙了，无法前进"];
    if (cell.door) {
      const keys = this.inventory.get("keys") ?? 0;
      if (keys === 0) return ["锁门挡路，需要先找到钥匙 K"];
      cell.door = false; this.inventory.set("keys", keys - 1);
      events.push("用掉 1 把钥匙打开了锁门");
    }
    this.px = nx; this.py = ny; this.steps++;
    const item = this.items.get(key);
    if (item) {
      this.items.delete(key);
      if (item === "treasure") events.push(`拾取宝物! 现有宝物 ${this.add("treasures", 1)} 件`);
      else if (item === "key") events.push(`拾取钥匙! 现有钥匙 ${this.add("keys", 1)} 把`);
      else { this.hp = Math.max(0, this.hp - TRAP_DAMAGE); events.push(`踩中陷阱! HP -${TRAP_DAMAGE} (剩余 ${this.hp})`); }
    }
    if (this.hp === 0) { this.flags.set("lost", true); events.push("你倒在了陷阱里…… 游戏失败"); return events; }
    if (cell.exit) {
      const treasures = this.inventory.get("treasures") ?? 0;
      if (treasures >= 1) { this.flags.set("won", true); events.push(`带着 ${treasures} 件宝物抵达出口，寻宝成功!`); }
      else events.push("已到出口，但至少要带 1 件宝物才能离开");
    }
    return events;
  }
  render(): string {
    const rows: string[] = [];
    for (let y = 0; y < H; y++) {
      let row = "";
      for (let x = 0; x < W; x++) {
        const key = cellKey(x, y), cell = this.cells.get(key), item = this.items.get(key);
        row += x === this.px && y === this.py ? "@" : !cell || cell.wall ? "#" : item === "treasure" ? "T"
          : item === "key" ? "K" : item === "trap" ? "^" : cell.door ? "D" : cell.exit ? "E" : ".";
      }
      rows.push(row);
    }
    return rows.join("\n");
  }
  hud(): string {
    return `HP ${this.hp}/${PLAYER_HP} | 钥匙 ${this.inventory.get("keys") ?? 0} | 宝物 ${this.inventory.get("treasures") ?? 0}/${TREASURE_COUNT} | 步数 ${this.steps}`;
  }
  statsLines(): string {
    const m = this.cells.stats(), it = this.items.stats(), inv = this.inventory.stats();
    return `哈希表(地图): entries=${m.entries} buckets=${m.buckets} load=${m.load.toFixed(3)} rehashes=${m.rehashes} collisions=${m.collisions} avgProbe=${m.avgProbe.toFixed(2)} maxProbe=${m.maxProbe}\n` +
      `哈希表(其他): 道具 entries=${it.entries} buckets=${it.buckets} collisions=${it.collisions} | 背包 entries=${inv.entries} buckets=${inv.buckets} | 标记 entries=${this.flags.size} buckets=${this.flags.stats().buckets}`;
  }
}
function runScript(game: Game, script: string, label: string): void {
  console.log(`== 地牢寻宝 / Hash Dungeon ==\n种子: ${game.seed} | 模式: ${label} | 地图: ${W}x${H}`);
  console.log("图例: @玩家 #墙 .地板 E出口 T宝物 K钥匙 D锁门 ^陷阱");
  console.log(game.render());
  console.log(`${game.hud()}\n${game.statsLines()}\n`);
  const moves = script.split("");
  let processed = 0;
  for (let i = 0; i < moves.length && !game.over(); i++) {
    const dir = moves[i];
    processed = i + 1;
    if (dir === "q") { console.log(`[指令 ${i + 1}] q → 主动退出`); break; }
    const events = game.step(dir);
    console.log(`[回合 ${i + 1}] ${dirLabel(dir)} → (${game.px},${game.py}) ${events.length ? events.join("; ") : "移动"}`);
  }
  console.log(`\n== 结束 ==\n结果: ${game.result()}\n最终状态: ${game.hud()}`);
  console.log(game.render());
  console.log(game.statsLines());
  console.log(`脚本共 ${moves.length} 条指令，已处理 ${processed} 条，跳过 ${moves.length - processed} 条`);
}
function runInteractive(game: Game): void {
  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  let msg = "用 WASD 或方向键移动，q 退出", done = false;
  const draw = (): void => {
    process.stdout.write([`\x1b[2J\x1b[H== 地牢寻宝 (种子 ${game.seed}) ==`, game.hud(), game.render(),
      `提示: ${msg}`, game.statsLines(), "操作: W/A/S/D 或方向键移动 | q 退出"].join("\n") + "\n");
  };
  const quit = (tail: string): void => {
    if (done) return;
    done = true;
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.stdin.pause(); process.stdin.removeListener("keypress", onKey);
    process.stdout.write(`\n${tail}\n`); process.exit(0);
  };
  const onKey = (str: string | undefined, key: KeyInfo | undefined): void => {
    if (key?.ctrl && key.name === "c") return quit("已退出游戏。");
    const name = (key?.name ?? "").toLowerCase(), ch = (str ?? name).toLowerCase();
    if (name === "q" || ch === "q") return quit("已退出游戏。");
    const dir = KEYMAP.get(name) ?? KEYMAP.get(ch);
    if (!dir) return;
    const events = game.step(dir);
    msg = events.length > 0 ? events.join("; ") : `向 ${dirLabel(dir)} 移动了一步`;
    if (game.over()) { draw(); return quit(`结果: ${game.result()}\n最终状态: ${game.hud()}`); }
    draw();
  };
  process.stdin.on("keypress", onKey);
  draw();
}
function usage(): string {
  return [
    "hash-dungeon — 终端地牢寻宝 (手写 HashMap 存储)",
    "  交互: node src/main.ts                               (TTY: WASD/方向键移动, q 退出)",
    "  演示: node src/main.ts --demo                        (固定种子 + 内置脚本)",
    '  脚本: node src/main.ts --seed <n> --script "<wasd>"  (非交互)',
    "  帮助: node src/main.ts --help",
    "图例: @玩家 #墙 .地板 E出口 T宝物 K钥匙 D锁门 ^陷阱",
    "规则: 带着至少 1 件宝物走到 E 出口获胜; 钥匙开锁门; 陷阱扣 2 HP; HP 归零失败。",
  ].join("\n");
}
function parseArgs(argv: string[]): Options {
  let demo = false, help = false, seed = DEFAULT_SEED, seedSet = false, script: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--demo") demo = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--seed") {
      const value = argv[++i];
      if (value === undefined || !/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error("--seed 需要一个整数");
      seed = Number(value); seedSet = true;
    } else if (arg === "--script") {
      const value = argv[++i];
      if (value === undefined) throw new Error("--script 需要一个移动字符串");
      script = value.replace(/[\s,]+/g, "").toLowerCase();
      if (!/^[wasdq]*$/.test(script)) throw new Error(`--script 只能包含 W/A/S/D/Q，收到: ${value}`);
    } else throw new Error(`未知参数: ${arg}`);
  }
  if (demo && script !== null) throw new Error("--demo 不能与 --script 同时使用");
  if (demo && seedSet) throw new Error("--demo 使用固定种子，不能与 --seed 同时使用");
  return { demo, seed, script, help };
}
function main(): void {
  let opts: Options;
  try { opts = parseArgs(process.argv.slice(2)); }
  catch (err) { console.error(`参数错误: ${(err as Error).message}\n\n${usage()}`); process.exit(1); }
  if (opts.help) { console.log(usage()); return; }
  if (opts.demo) { runScript(new Game(DEFAULT_SEED), DEMO_SCRIPT, "demo"); return; }
  if (opts.script !== null) { runScript(new Game(opts.seed), opts.script, `seed=${opts.seed}`); return; }
  if (process.stdin.isTTY) { runInteractive(new Game(opts.seed)); return; }
  console.error(`stdin 不是 TTY，无法进入交互模式；请使用 --demo 或 --seed <n> --script "..."。\n\n${usage()}`);
  process.exit(1);
}

main();
