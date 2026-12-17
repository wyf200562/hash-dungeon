/**
 * hash-dungeon Web UI — 浏览器版地牢寻宝 (Hash Dungeon)
 * 单文件游戏 + 界面逻辑：不使用模块语法，由 scripts/build.mjs 剥离类型后
 * 直接内联进 index.html 的普通 <script> 中，file:// 双击即可运行。
 * 规则与 CLI (src/main.ts) 一致：@玩家 #墙 .地板 E出口 T宝物 K钥匙 D锁门 ^陷阱。
 * 存储：cells / items / inventory / flags / MOVES / KEYMAP 全部是手写 HashMap
 * （链地址法 + 素数桶数 + 装载因子 0.75 扩容 + 全量 rehash + 探测长度统计），
 * 游戏数据不使用任何 JS 内置字典容器，也不使用普通对象当字典。
 */

const W = 29, H = 13, DEFAULT_SEED = 20261217, LOAD_LIMIT = 0.75;
const PLAYER_HP = 6, TRAP_DAMAGE = 2, TREASURE_COUNT = 3, KEY_COUNT = 1, TRAP_COUNT = 3;
const DEMO_SCRIPT = "sdsdddddsddwddddddddddsssssaaaaaaaasaaaaaaaawaa"; // 种子 20261217 的通关路线
const DEMO_INTERVAL = 180;
const MAX_LOG = 24;

type Cell = { wall: boolean; exit: boolean; door: boolean; room: boolean };
type Item = "treasure" | "key" | "trap";
type Room = { x: number; y: number; w: number; h: number };
type HashStats = { entries: number; buckets: number; load: number; rehashes: number; collisions: number; avgProbe: number; maxProbe: number };
type LogKind = "info" | "good" | "bad" | "door" | "win" | "lose";
type GameEvent = { text: string; kind: LogKind };
type StepResult = { moved: boolean; events: GameEvent[]; damaged: boolean };
type LogEntry = { turn: number; text: string; kind: LogKind };
type TileKind = "wall" | "floor" | "exit" | "treasure" | "key" | "trap" | "door" | "player";
type Tile = { glyph: string; kind: TileKind };

const STEPS: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ROOM_ORDER: Array<[number, number]> = [[0, 0], [1, 0], [2, 0], [2, 1], [1, 1], [0, 1]];

function isPrime(n: number): boolean {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
  return true;
}
function nextPrime(n: number): number { let p = Math.max(3, n | 1); while (!isPrime(p)) p += 2; return p; }

/** 手写哈希表：链地址法 + 素数桶数 + 装载因子 0.75 扩容；支持 string / number 键。 */
class HashMap<K, V> {
  private buckets: Array<Array<[K, V]>> = [];
  count = 0;
  collisions = 0;
  rehashes = 0;
  probeTotal = 0;
  probeOps = 0;
  maxProbe = 0;
  constructor(initialBuckets = 11) {
    const n = nextPrime(initialBuckets);
    for (let i = 0; i < n; i++) this.buckets.push([]);
  }
  private hashCode(key: K): number {
    if (typeof key === "string") { // FNV-1a 32-bit
      let h = 0x811c9dc5;
      for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
      return h >>> 0;
    }
    if (typeof key === "number") { // 整数混合终结器
      let h = key | 0;
      h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
      h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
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
    this.probeTotal += probes;
    this.probeOps++;
    if (probes > this.maxProbe) this.maxProbe = probes;
  }
  get(key: K): V | undefined {
    const found = this.locate(key);
    const chain = found[0], i = found[1];
    this.track(i >= 0 ? i + 1 : chain.length + 1);
    return i >= 0 ? chain[i][1] : undefined;
  }
  has(key: K): boolean { return this.locate(key)[1] >= 0; }
  set(key: K, value: V): void {
    const found = this.locate(key);
    const chain = found[0], i = found[1];
    if (i >= 0) { chain[i][1] = value; this.track(i + 1); return; }
    chain.push([key, value]);
    this.count++;
    this.track(chain.length);
    if (chain.length > 1) this.collisions++;
    if (this.count / this.buckets.length > LOAD_LIMIT) this.rehash();
  }
  delete(key: K): boolean {
    const found = this.locate(key);
    const chain = found[0], i = found[1];
    this.track(i >= 0 ? i + 1 : chain.length + 1);
    if (i < 0) return false;
    chain.splice(i, 1);
    this.count--;
    return true;
  }
  private rehash(): void {
    const old = this.entries();
    const n = nextPrime(this.buckets.length * 2);
    this.buckets = [];
    for (let i = 0; i < n; i++) this.buckets.push([]);
    for (const pair of old) this.buckets[this.hashCode(pair[0]) % n].push([pair[0], pair[1]]);
    this.rehashes++;
  }
  get size(): number { return this.count; }
  entries(): Array<[K, V]> {
    const out: Array<[K, V]> = [];
    for (const chain of this.buckets) {
      for (const pair of chain) out.push([pair[0], pair[1]]);
    }
    return out;
  }
  values(): V[] {
    const out: V[] = [];
    for (const chain of this.buckets) {
      for (const pair of chain) out.push(pair[1]);
    }
    return out;
  }
  stats(): HashStats {
    return {
      entries: this.count,
      buckets: this.buckets.length,
      load: this.count / this.buckets.length,
      rehashes: this.rehashes,
      collisions: this.collisions,
      maxProbe: this.maxProbe,
      avgProbe: this.probeOps > 0 ? this.probeTotal / this.probeOps : 0,
    };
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
    const pos = queue[head];
    const x = pos[0], y = pos[1];
    const d = dist.get(cellKey(x, y)) ?? 0;
    for (const step of STEPS) {
      const nx = x + step[0], ny = y + step[1], key = cellKey(nx, ny), cell = cells.get(key);
      if ((blocked ? blocked.has(key) : false) || !cell || cell.wall || dist.has(key)) continue;
      dist.set(key, d + 1);
      queue.push([nx, ny]);
    }
  }
  return dist;
}
/** 验证存在不踩陷阱的必胜路线: 先到钥匙 (门关着) -> 开门 -> 到达出口和所有宝物。 */
function winnable(cells: HashMap<string, Cell>, items: HashMap<string, Item>, traps: string[], startKey: string, keyKey: string, doorKey: string, exitKey: string): boolean {
  const wall = new HashMap<string, boolean>();
  for (const t of traps) wall.set(t, true);
  if (doorKey) wall.set(doorKey, true);
  const start = startKey.split(",");
  const sx = Number(start[0]), sy = Number(start[1]);
  if (!bfs(cells, sx, sy, wall).has(keyKey)) return false;
  wall.delete(doorKey);
  const all = bfs(cells, sx, sy, wall);
  if (!all.has(exitKey)) return false;
  for (const pair of items.entries()) if (pair[1] === "treasure" && !all.has(pair[0])) return false;
  return true;
}
function generate(seed: number): { cells: HashMap<string, Cell>; items: HashMap<string, Item>; sx: number; sy: number } {
  const rng = makeRng(seed);
  const cells = new HashMap<string, Cell>();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) cells.set(cellKey(x, y), { wall: true, exit: false, door: false, room: false });
  }
  // 3x2 宏网格各放一间房, 按蛇形顺序相连: 房间互不重叠, 连通性稳定
  const rooms: Room[] = [];
  for (const slot of ROOM_ORDER) {
    const col = slot[0], row = slot[1];
    const w = 4 + Math.floor(rng() * 3), h = 3 + Math.floor(rng() * 2);
    const x = col * 9 + 1 + Math.floor(rng() * (9 - w));
    const y = row * 6 + 1 + Math.floor(rng() * (6 - h));
    rooms.push({ x, y, w, h });
  }
  const carve = (x: number, y: number, room = false): void => {
    const c = cells.get(cellKey(x, y));
    if (c) { c.wall = false; if (room) c.room = true; }
  };
  for (const r of rooms) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) carve(x, y, true);
    }
  }
  const center = (r: Room): [number, number] => [r.x + (r.w >> 1), r.y + (r.h >> 1)];
  const line = (x: number, y: number, tx: number, ty: number): void => {
    while (x !== tx) carve((x += Math.sign(tx - x)), y);
    while (y !== ty) carve(x, (y += Math.sign(ty - y)));
  };
  for (let i = 1; i < rooms.length; i++) {
    const a = center(rooms[i - 1]), b = center(rooms[i]);
    if (rng() < 0.5) { line(a[0], a[1], b[0], a[1]); line(b[0], a[1], b[0], b[1]); }
    else { line(a[0], a[1], a[0], b[1]); line(a[0], b[1], b[0], b[1]); }
  }
  const startPos = center(rooms[0]), endPos = center(rooms[rooms.length - 1]);
  const sx = startPos[0], sy = startPos[1], ex = endPos[0], ey = endPos[1];
  const exitCell = cells.get(cellKey(ex, ey));
  if (exitCell) exitCell.exit = true;
  // 锁门选在真正的关口: 屏蔽它后至少 2 格不可达 (门自身 + 门后区域);
  // 钥匙放在门前可达区, 拿钥匙开门即可走遍全图, 保证必定可通关。
  const startKey = cellKey(sx, sy), exitKey = cellKey(ex, ey);
  const fullReach = bfs(cells, sx, sy);
  const fullKeys: string[] = [];
  for (const pair of fullReach.entries()) if (pair[0] !== startKey && pair[0] !== exitKey) fullKeys.push(pair[0]);
  const candidates = shuffle(fullKeys, rng);
  let doorKey = "", reachable = fullReach;
  for (const candidate of candidates.slice(0, 80)) {
    const cut = new HashMap<string, boolean>();
    cut.set(candidate, true);
    const blocked = bfs(cells, sx, sy, cut);
    let roomFront = 0;
    for (const pair of blocked.entries()) {
      if (pair[0] !== startKey && pair[0] !== exitKey) {
        const c = cells.get(pair[0]);
        if (c && c.room) roomFront++;
      }
    }
    if (blocked.size >= TREASURE_COUNT + KEY_COUNT + 2 && roomFront >= TREASURE_COUNT + KEY_COUNT + TRAP_COUNT && fullReach.size - blocked.size >= (blocked.has(exitKey) ? 2 : 3)) {
      doorKey = candidate;
      reachable = blocked;
      break;
    }
  }
  if (doorKey) {
    const doorCell = cells.get(doorKey);
    if (doorCell) doorCell.door = true;
  }
  const frontKeys: string[] = [];
  for (const pair of reachable.entries()) {
    if (pair[0] !== startKey && pair[0] !== exitKey && pair[0] !== doorKey) frontKeys.push(pair[0]);
  }
  const front = shuffle(frontKeys, rng);
  const items = new HashMap<string, Item>();
  let p = 0, keyKey = "";
  for (let i = 0; i < (doorKey ? TREASURE_COUNT - 1 : TREASURE_COUNT); i++) items.set(front[p++], "treasure");
  for (let i = 0; i < KEY_COUNT; i++) { keyKey = front[p++]; items.set(keyKey, "key"); }
  if (doorKey) {
    const guardedKeys: string[] = [];
    for (const pair of fullReach.entries()) {
      if (pair[0] !== doorKey && pair[0] !== exitKey && !reachable.has(pair[0])) guardedKeys.push(pair[0]);
    }
    const guarded = shuffle(guardedKeys, rng);
    items.set(guarded[0], "treasure");
  }
  // 陷阱只放房间地板, 且每放一个都验证仍存在不踩陷阱的必胜路线
  const frontRoomKeys: string[] = [];
  for (let i = p; i < front.length; i++) {
    const c = cells.get(front[i]);
    if (c && c.room) frontRoomKeys.push(front[i]);
  }
  const frontRooms = shuffle(frontRoomKeys, rng);
  const traps: string[] = [];
  for (const k of frontRooms) {
    if (traps.length >= TRAP_COUNT) break;
    items.set(k, "trap");
    traps.push(k);
    if (!winnable(cells, items, traps, startKey, keyKey, doorKey, exitKey)) {
      traps.pop();
      items.delete(k);
    }
  }
  return { cells, items, sx, sy };
}

const MOVES = new HashMap<string, [number, number]>(7);
const KEYMAP = new HashMap<string, string>(17);
const DIR_SETS: Array<[string, number, number]> = [["w", 0, -1], ["s", 0, 1], ["a", -1, 0], ["d", 1, 0]];
for (const entry of DIR_SETS) {
  MOVES.set(entry[0], [entry[1], entry[2]]);
  KEYMAP.set(entry[0], entry[0]);
}
const ARROW_SETS: Array<[string, string]> = [["arrowup", "w"], ["arrowdown", "s"], ["arrowleft", "a"], ["arrowright", "d"]];
for (const entry of ARROW_SETS) KEYMAP.set(entry[0], entry[1]);

function dirLabel(dir: string): string {
  return dir === "w" ? "向上" : dir === "s" ? "向下" : dir === "a" ? "向左" : dir === "d" ? "向右" : dir;
}

class Game {
  inventory = new HashMap<string, number>(5);
  flags = new HashMap<string, boolean>(5);
  hp = PLAYER_HP;
  steps = 0;
  seed: number;
  cells: HashMap<string, Cell>;
  items: HashMap<string, Item>;
  px: number;
  py: number;
  constructor(seed: number) {
    this.seed = seed;
    const d = generate(seed);
    this.cells = d.cells;
    this.items = d.items;
    this.px = d.sx;
    this.py = d.sy;
    this.inventory.set("keys", 0);
    this.inventory.set("treasures", 0);
  }
  over(): boolean { return this.flags.has("won") || this.flags.has("lost"); }
  result(): string {
    if (this.flags.has("won")) return `胜利! 带着 ${this.inventory.get("treasures")} 件宝物逃出地牢`;
    return this.flags.has("lost") ? "失败! 你倒在了陷阱中" : "未结束";
  }
  private add(key: string, delta: number): number {
    const next = (this.inventory.get(key) ?? 0) + delta;
    this.inventory.set(key, next);
    return next;
  }
  step(dir: string): StepResult {
    const events: GameEvent[] = [];
    if (this.over()) return { moved: false, events, damaged: false };
    const delta = MOVES.get(dir);
    if (!delta) {
      events.push({ text: `未知指令: ${dir}`, kind: "info" });
      return { moved: false, events, damaged: false };
    }
    const nx = this.px + delta[0], ny = this.py + delta[1], key = cellKey(nx, ny);
    const cell = this.cells.get(key);
    if (!cell || cell.wall) {
      events.push({ text: "撞墙了，无法前进", kind: "info" });
      return { moved: false, events, damaged: false };
    }
    if (cell.door) {
      const keys = this.inventory.get("keys") ?? 0;
      if (keys === 0) {
        events.push({ text: "锁门挡路，需要先找到钥匙 K", kind: "door" });
        return { moved: false, events, damaged: false };
      }
      cell.door = false;
      this.inventory.set("keys", keys - 1);
      events.push({ text: "用掉 1 把钥匙打开了锁门", kind: "door" });
    }
    this.px = nx;
    this.py = ny;
    this.steps++;
    let damaged = false;
    const item = this.items.get(key);
    if (item) {
      this.items.delete(key);
      if (item === "treasure") {
        events.push({ text: `拾取宝物! 现有宝物 ${this.add("treasures", 1)} 件`, kind: "good" });
      } else if (item === "key") {
        events.push({ text: `拾取钥匙! 现有钥匙 ${this.add("keys", 1)} 把`, kind: "good" });
      } else {
        this.hp = Math.max(0, this.hp - TRAP_DAMAGE);
        damaged = true;
        events.push({ text: `踩中陷阱! HP -${TRAP_DAMAGE} (剩余 ${this.hp})`, kind: "bad" });
      }
    }
    if (this.hp === 0) {
      this.flags.set("lost", true);
      events.push({ text: "你倒在了陷阱里…… 游戏失败", kind: "lose" });
      return { moved: true, events, damaged };
    }
    if (cell.exit) {
      const treasures = this.inventory.get("treasures") ?? 0;
      if (treasures >= 1) {
        this.flags.set("won", true);
        events.push({ text: `带着 ${treasures} 件宝物抵达出口，寻宝成功!`, kind: "win" });
      } else {
        events.push({ text: "已到出口，但至少要带 1 件宝物才能离开", kind: "info" });
      }
    }
    return { moved: true, events, damaged };
  }
  tileAt(x: number, y: number): Tile {
    if (x === this.px && y === this.py) return { glyph: "@", kind: "player" };
    const key = cellKey(x, y);
    const cell = this.cells.get(key), item = this.items.get(key);
    if (!cell || cell.wall) return { glyph: "#", kind: "wall" };
    if (item === "treasure") return { glyph: "T", kind: "treasure" };
    if (item === "key") return { glyph: "K", kind: "key" };
    if (item === "trap") return { glyph: "^", kind: "trap" };
    if (cell.door) return { glyph: "D", kind: "door" };
    if (cell.exit) return { glyph: "E", kind: "exit" };
    return { glyph: ".", kind: "floor" };
  }
  hud(): string {
    return `HP ${this.hp}/${PLAYER_HP} | 钥匙 ${this.inventory.get("keys") ?? 0} | 宝物 ${this.inventory.get("treasures") ?? 0}/${TREASURE_COUNT} | 步数 ${this.steps}`;
  }
}

/* ------------------------------ 浏览器界面 ------------------------------ */

let currentGame: Game | null = null;
let logEntries: LogEntry[] = [];
let demoTimer: number | null = null;
let demoIndex = 0;

let boardEl: HTMLElement | null = null;
let boardStageEl: HTMLElement | null = null;
let overlayEl: HTMLElement | null = null;
let overlayTitleEl: HTMLElement | null = null;
let overlaySubtitleEl: HTMLElement | null = null;
let overlayEmblemEl: HTMLElement | null = null;
let overlayTreasuresEl: HTMLElement | null = null;
let overlayStepsEl: HTMLElement | null = null;
let overlayHpEl: HTMLElement | null = null;
let overlaySeedEl: HTMLElement | null = null;
let seedValueEl: HTMLElement | null = null;
let seedInlineEl: HTMLElement | null = null;
let hpHeartsEl: HTMLElement | null = null;
let hpTextEl: HTMLElement | null = null;
let keysValueEl: HTMLElement | null = null;
let treasuresValueEl: HTMLElement | null = null;
let stepsValueEl: HTMLElement | null = null;
let statusValueEl: HTMLElement | null = null;
let stEntriesEl: HTMLElement | null = null;
let stBucketsEl: HTMLElement | null = null;
let stLoadEl: HTMLElement | null = null;
let loadFillEl: HTMLElement | null = null;
let loadBarEl: HTMLElement | null = null;
let loadHintEl: HTMLElement | null = null;
let stRehashesEl: HTMLElement | null = null;
let stCollisionsEl: HTMLElement | null = null;
let stAvgProbeEl: HTMLElement | null = null;
let stMaxProbeEl: HTMLElement | null = null;
let stItemsEl: HTMLElement | null = null;
let stInventoryEl: HTMLElement | null = null;
let stFlagsEl: HTMLElement | null = null;
let logListEl: HTMLElement | null = null;
let logCountEl: HTMLElement | null = null;
let btnDemoEl: HTMLButtonElement | null = null;
let cellEls: HTMLElement[] = [];
let heartEls: HTMLElement[] = [];
let hurtTimer: number | null = null;

function randomSeed(avoid: number): number {
  let s = 100000000 + Math.floor(Math.random() * 900000000);
  for (let tries = 0; s === avoid && tries < 8; tries++) s = 100000000 + Math.floor(Math.random() * 900000000);
  if (s === avoid) s = avoid + 1;
  return s;
}

function updateSeedDisplay(game: Game): void {
  if (seedValueEl) seedValueEl.textContent = String(game.seed);
  if (seedInlineEl) seedInlineEl.textContent = String(game.seed);
}

function updateBoard(game: Game): void {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const el = cellEls[y * W + x];
      if (!el) continue;
      const tile = game.tileAt(x, y);
      el.textContent = tile.glyph;
      el.className = "cell cell-" + tile.kind;
    }
  }
}

function updateHud(game: Game): void {
  const hp = game.hp;
  for (let i = 0; i < heartEls.length; i++) heartEls[i].className = i < hp ? "heart" : "heart off";
  if (hpTextEl) {
    hpTextEl.textContent = hp + "/" + PLAYER_HP;
    hpTextEl.setAttribute("aria-label", "生命值 " + hp + " / " + PLAYER_HP);
  }
  if (keysValueEl) keysValueEl.textContent = String(game.inventory.get("keys") ?? 0);
  if (treasuresValueEl) treasuresValueEl.textContent = (game.inventory.get("treasures") ?? 0) + "/" + TREASURE_COUNT;
  if (stepsValueEl) stepsValueEl.textContent = String(game.steps);
  updateSeedDisplay(game);
  const won = game.flags.has("won"), lost = game.flags.has("lost");
  if (statusValueEl) {
    statusValueEl.textContent = won ? "寻宝成功" : lost ? "倒下了" : "探索中";
    statusValueEl.className = "status-text" + (won ? " won" : lost ? " lost" : "");
  }
}

function updateStats(game: Game): void {
  const m = game.cells.stats(), it = game.items.stats(), inv = game.inventory.stats(), fl = game.flags.stats();
  if (stEntriesEl) stEntriesEl.textContent = String(m.entries);
  if (stBucketsEl) stBucketsEl.textContent = String(m.buckets);
  if (stLoadEl) stLoadEl.textContent = m.load.toFixed(3);
  const ratio = Math.min(1, m.load / LOAD_LIMIT);
  if (loadFillEl) {
    loadFillEl.style.width = (ratio * 100).toFixed(1) + "%";
    loadFillEl.className = "load-fill" + (ratio >= 0.7 ? " hot" : "");
  }
  if (loadBarEl) {
    loadBarEl.setAttribute("aria-valuenow", m.load.toFixed(3));
    loadBarEl.setAttribute("aria-valuetext", "装载因子 " + m.load.toFixed(3) + " / 0.75");
  }
  if (loadHintEl) {
    const pct = Math.round(ratio * 100);
    loadHintEl.textContent = "装载因子 " + m.load.toFixed(3) + " / 0.75（" + pct + "%）· 超过 0.75 自动扩桶并 rehash";
  }
  if (stRehashesEl) stRehashesEl.textContent = String(m.rehashes);
  if (stCollisionsEl) stCollisionsEl.textContent = String(m.collisions);
  if (stAvgProbeEl) stAvgProbeEl.textContent = m.avgProbe.toFixed(2);
  if (stMaxProbeEl) stMaxProbeEl.textContent = String(m.maxProbe);
  if (stItemsEl) stItemsEl.textContent = "entries " + it.entries + " · buckets " + it.buckets + " · collisions " + it.collisions;
  if (stInventoryEl) stInventoryEl.textContent = "entries " + inv.entries + " · buckets " + inv.buckets;
  if (stFlagsEl) stFlagsEl.textContent = "entries " + fl.entries + " · buckets " + fl.buckets;
}

function renderAll(): void {
  const game = currentGame;
  if (!game) return;
  updateBoard(game);
  updateHud(game);
  updateStats(game);
}

function addLog(events: GameEvent[], turn: number): void {
  for (const ev of events) logEntries.unshift({ turn, text: ev.text, kind: ev.kind });
  if (logEntries.length > MAX_LOG) logEntries.length = MAX_LOG;
  renderLog();
}

function renderLog(): void {
  if (!logListEl) return;
  logListEl.textContent = "";
  const frag = document.createDocumentFragment();
  for (const entry of logEntries) {
    const li = document.createElement("li");
    li.className = "log-entry log-" + entry.kind;
    const turn = document.createElement("span");
    turn.className = "log-turn";
    turn.textContent = entry.turn > 0 ? "#" + entry.turn : "开场";
    const dot = document.createElement("span");
    dot.className = "log-dot";
    const text = document.createElement("span");
    text.className = "log-text";
    text.textContent = entry.text;
    li.appendChild(turn);
    li.appendChild(dot);
    li.appendChild(text);
    frag.appendChild(li);
  }
  logListEl.appendChild(frag);
  if (logCountEl) logCountEl.textContent = "最近 " + logEntries.length + " 条";
}

const INTRO_EVENTS: GameEvent[] = [
  { text: "钥匙 K 可打开锁门 D；陷阱 ^ 扣 2 HP；带着至少 1 件宝物抵达出口 E 即获胜。", kind: "info" },
  { text: "欢迎来到地牢寻宝！用 WASD / 方向键或下方方向键移动。", kind: "info" },
];

function hideOverlay(): void {
  if (!overlayEl) return;
  overlayEl.className = "overlay hidden";
}

function showOverlay(game: Game): void {
  const won = game.flags.has("won");
  const treasures = game.inventory.get("treasures") ?? 0;
  if (overlayEmblemEl) overlayEmblemEl.textContent = won ? "✦" : "✖";
  if (overlayTitleEl) overlayTitleEl.textContent = won ? "寻宝成功！" : "倒在了陷阱中";
  if (overlaySubtitleEl) {
    overlaySubtitleEl.textContent = won
      ? `带着 ${treasures} 件宝物逃出了地牢，共走了 ${game.steps} 步。`
      : "HP 归零，下次记得绕开陷阱 ^ 再试一次。";
  }
  if (overlayTreasuresEl) overlayTreasuresEl.textContent = treasures + "/" + TREASURE_COUNT;
  if (overlayStepsEl) overlayStepsEl.textContent = String(game.steps);
  if (overlayHpEl) overlayHpEl.textContent = game.hp + "/" + PLAYER_HP;
  if (overlaySeedEl) overlaySeedEl.textContent = String(game.seed);
  if (overlayEl) overlayEl.className = "overlay " + (won ? "win" : "lose");
}

function flashHurt(): void {
  if (!boardStageEl) return;
  boardStageEl.classList.remove("hurt");
  // 强制回流以重新触发动画
  void boardStageEl.offsetWidth;
  boardStageEl.classList.add("hurt");
  if (hurtTimer !== null) window.clearTimeout(hurtTimer);
  hurtTimer = window.setTimeout((): void => {
    if (boardStageEl) boardStageEl.classList.remove("hurt");
    hurtTimer = null;
  }, 460);
}

function stopDemo(): void {
  if (demoTimer !== null) {
    window.clearInterval(demoTimer);
    demoTimer = null;
  }
  if (btnDemoEl) {
    btnDemoEl.textContent = "▶ 自动演示";
    btnDemoEl.classList.remove("active");
  }
}

function setGame(game: Game): void {
  stopDemo();
  currentGame = game;
  logEntries = [];
  hideOverlay();
  if (boardStageEl) boardStageEl.classList.remove("hurt");
  renderAll();
  addLog(INTRO_EVENTS, 0);
}

function doMove(dir: string): void {
  const game = currentGame;
  if (!game) return;
  if (game.over()) return;
  const res = game.step(dir);
  if (res.damaged) flashHurt();
  renderAll();
  if (res.events.length > 0) addLog(res.events, game.steps);
  if (game.over()) {
    stopDemo();
    showOverlay(game);
  }
}

function startDemo(): void {
  stopDemo();
  const game = new Game(DEFAULT_SEED);
  setGame(game);
  demoIndex = 0;
  addLog([{ text: "自动演示开始：固定种子 " + DEFAULT_SEED + "，将自动走完通关路线", kind: "info" }], 0);
  if (btnDemoEl) {
    btnDemoEl.textContent = "■ 停止演示";
    btnDemoEl.classList.add("active");
  }
  demoTimer = window.setInterval((): void => {
    const g = currentGame;
    if (!g || g.over() || demoIndex >= DEMO_SCRIPT.length) { stopDemo(); return; }
    const ch = DEMO_SCRIPT.charAt(demoIndex);
    demoIndex++;
    doMove(ch);
    if (!currentGame || currentGame.over() || demoIndex >= DEMO_SCRIPT.length) stopDemo();
  }, DEMO_INTERVAL);
}

function newGame(): void {
  stopDemo();
  const prev = currentGame ? currentGame.seed : 0;
  const game = new Game(randomSeed(prev));
  setGame(game);
  addLog([{ text: "开始新游戏，随机种子 " + game.seed, kind: "info" }], 0);
}

function replayGame(): void {
  stopDemo();
  const seed = currentGame ? currentGame.seed : DEFAULT_SEED;
  const game = new Game(seed);
  setGame(game);
  addLog([{ text: "重玩本局，种子 " + seed, kind: "info" }], 0);
}

function boot(): void {
  const byId = (id: string): HTMLElement => {
    const node = document.getElementById(id);
    if (!node) throw new Error("缺少页面元素 #" + id);
    return node;
  };
  boardEl = byId("board");
  boardStageEl = byId("board-stage");
  overlayEl = byId("overlay");
  overlayTitleEl = byId("overlay-title");
  overlaySubtitleEl = byId("overlay-subtitle");
  overlayEmblemEl = byId("overlay-emblem");
  overlayTreasuresEl = byId("overlay-treasures");
  overlayStepsEl = byId("overlay-steps");
  overlayHpEl = byId("overlay-hp");
  overlaySeedEl = byId("overlay-seed");
  seedValueEl = byId("seed-value");
  seedInlineEl = byId("seed-inline");
  hpHeartsEl = byId("hp-hearts");
  hpTextEl = byId("hp-text");
  keysValueEl = byId("keys-value");
  treasuresValueEl = byId("treasures-value");
  stepsValueEl = byId("steps-value");
  statusValueEl = byId("status-value");
  stEntriesEl = byId("st-entries");
  stBucketsEl = byId("st-buckets");
  stLoadEl = byId("st-load");
  loadFillEl = byId("load-fill");
  loadBarEl = byId("load-bar");
  loadHintEl = byId("load-hint");
  stRehashesEl = byId("st-rehashes");
  stCollisionsEl = byId("st-collisions");
  stAvgProbeEl = byId("st-avgprobe");
  stMaxProbeEl = byId("st-maxprobe");
  stItemsEl = byId("st-items");
  stInventoryEl = byId("st-inventory");
  stFlagsEl = byId("st-flags");
  logListEl = byId("log-list");
  logCountEl = byId("log-count");
  btnDemoEl = byId("btn-demo") as HTMLButtonElement;

  cellEls = [];
  if (boardEl) {
    boardEl.textContent = "";
    for (let i = 0; i < W * H; i++) {
      const cell = document.createElement("div");
      cell.className = "cell";
      cell.setAttribute("aria-hidden", "true");
      boardEl.appendChild(cell);
      cellEls.push(cell);
    }
  }

  heartEls = [];
  if (hpHeartsEl) {
    hpHeartsEl.textContent = "";
    for (let i = 0; i < PLAYER_HP; i++) {
      const heart = document.createElement("span");
      heart.className = "heart";
      heart.textContent = "♥";
      hpHeartsEl.appendChild(heart);
      heartEls.push(heart);
    }
  }

  const padButtons = document.querySelectorAll("[data-dir]");
  for (let i = 0; i < padButtons.length; i++) {
    const btn = padButtons[i] as HTMLElement;
    btn.addEventListener("click", (): void => {
      const dir = btn.getAttribute("data-dir");
      if (!dir) return;
      stopDemo();
      doMove(dir);
    });
  }

  byId("btn-new").addEventListener("click", (): void => { newGame(); });
  byId("btn-replay").addEventListener("click", (): void => { replayGame(); });
  byId("btn-again").addEventListener("click", (): void => { newGame(); });
  byId("btn-replay-overlay").addEventListener("click", (): void => { replayGame(); });
  if (btnDemoEl) btnDemoEl.addEventListener("click", (): void => { if (demoTimer !== null) stopDemo(); else startDemo(); });

  window.addEventListener("keydown", (ev: KeyboardEvent): void => {
    const key = ev.key;
    const isArrow = key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight";
    if (isArrow) ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const mapped = KEYMAP.get(key.toLowerCase());
    if (!mapped) return;
    stopDemo();
    doMove(mapped);
  });

  const first = new Game(DEFAULT_SEED);
  setGame(first);
  addLog([{ text: "初始地牢种子 " + DEFAULT_SEED + "，点击「新游戏」换一张随机地图。", kind: "info" }], 0);
}

const debugApi = {
  HashMap,
  Game,
  generate,
  bfs,
  makeRng,
  DEMO_SCRIPT,
  DEMO_INTERVAL,
  DEFAULT_SEED,
  W,
  H,
  PLAYER_HP,
  TREASURE_COUNT,
  dirLabel,
  getGame: (): Game | null => currentGame,
  getLog: (): LogEntry[] => logEntries,
};
(globalThis as unknown as { __hashDungeon: unknown }).__hashDungeon = debugApi;

if (typeof document !== "undefined") boot();
