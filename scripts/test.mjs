#!/usr/bin/env node
/**
 * 无浏览器逻辑测试：从 index.html 抽出内联脚本，在 node:vm 中运行纯游戏逻辑，
 * 校验手写 HashMap、地牢生成可通关性、规则、通关与失败路径。
 * 用法: node scripts/test.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const match = html.match(/<script>\n([\s\S]*?)\n<\/script>/);
assert.ok(match, "index.html 里没有找到内联 <script>");
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(match[1], sandbox, { filename: "index.html#inline-script" });
const api = sandbox.__hashDungeon;
assert.ok(api, "内联脚本没有挂载 __hashDungeon 调试接口");

const passed = [];
function ok(name, fn) {
  fn();
  passed.push(name);
  console.log("PASS  " + name);
}

ok("HashMap: 初始素数桶数、装载因子 > 0.75 扩容到下一素数并 rehash", () => {
  const { HashMap } = api;
  const m = new HashMap(5);
  assert.equal(m.stats().buckets, 5);
  m.set("a", 1); m.set("b", 2); m.set("c", 3);
  assert.equal(m.stats().entries, 3);
  assert.equal(m.stats().load, 0.6);
  assert.equal(m.stats().rehashes, 0);
  m.set("d", 4); // 4/5 = 0.8 > 0.75 -> nextPrime(10) = 11
  let s = m.stats();
  assert.equal(s.entries, 4);
  assert.equal(s.buckets, 11);
  assert.equal(s.rehashes, 1);
  assert.ok(s.load <= 0.75);
  assert.equal(m.get("a"), 1);
  assert.equal(m.get("d"), 4);
  m.set("a", 10);
  assert.equal(m.get("a"), 10);
  assert.equal(m.size, 4);
  assert.equal(m.delete("b"), true);
  assert.equal(m.delete("b"), false);
  assert.equal(m.size, 3);
  assert.equal(m.has("c"), true);
  // 覆盖写不增加 entries / 不触发多余扩容
  assert.equal(m.stats().rehashes, 1);
});

ok("HashMap: 377 个 \"x,y\" 键的地图规模统计（链地址法冲突与探测）", () => {
  const { HashMap } = api;
  const m = new HashMap(11);
  for (let y = 0; y < 13; y++) for (let x = 0; x < 29; x++) m.set(x + "," + y, { x, y });
  const s = m.stats();
  assert.equal(s.entries, 377);
  assert.equal(s.buckets, 797);
  assert.equal(s.rehashes, 6);
  assert.equal(s.collisions, 154);
  assert.equal(s.maxProbe, 4);
  assert.ok(s.avgProbe > 1 && s.avgProbe < 3);
  assert.ok(s.load > 0.4 && s.load < 0.75);
  assert.equal(m.get("28,12").x, 28);
  assert.equal(m.get("28,12").y, 12);
  assert.equal(m.get("0,0").x, 0);
});

ok("HashMap: 同种子地牢完全一致，不同种子不同", () => {
  const { Game } = api;
  const renderTiles = (g) => {
    const out = [];
    for (let y = 0; y < api.H; y++) for (let x = 0; x < api.W; x++) out.push(g.tileAt(x, y).glyph);
    return out.join("");
  };
  const a = new Game(42), b = new Game(42), c = new Game(43);
  assert.equal(renderTiles(a), renderTiles(b));
  assert.equal(a.px, b.px); assert.equal(a.py, b.py);
  assert.notEqual(renderTiles(a), renderTiles(c));
});

ok("地牢生成: 多个种子均满足「先拿钥匙、开门后不踩陷阱可达出口与全部宝物」", () => {
  const seeds = [1, 7, 42, 99, 2026, 20261217, 314159, 88888888, 123456789, 987654321];
  for (const seed of seeds) {
    const g = new api.Game(seed);
    let doorKey = "", keyKey = "", exitKey = "", treasures = 0;
    for (let y = 0; y < api.H; y++) {
      for (let x = 0; x < api.W; x++) {
        const k = x + "," + y, cell = g.cells.get(k), item = g.items.get(k);
        if (cell.exit) exitKey = k;
        if (cell.door) doorKey = k;
        if (item === "key") keyKey = k;
        if (item === "treasure") treasures++;
      }
    }
    assert.equal(treasures, 3, "种子 " + seed + " 应有 3 件宝物");
    assert.ok(keyKey, "种子 " + seed + " 应有钥匙");
    assert.ok(exitKey, "种子 " + seed + " 应有出口");
    const wall = new api.HashMap();
    for (let y = 0; y < api.H; y++) for (let x = 0; x < api.W; x++) if (g.items.get(x + "," + y) === "trap") wall.set(x + "," + y, true);
    if (doorKey) wall.set(doorKey, true);
    assert.ok(api.bfs(g.cells, g.px, g.py, wall).has(keyKey), "种子 " + seed + " 门关着时应能拿到钥匙");
    wall.delete(doorKey);
    const reach = api.bfs(g.cells, g.px, g.py, wall);
    assert.ok(reach.has(exitKey), "种子 " + seed + " 应能到达出口");
    for (let y = 0; y < api.H; y++) for (let x = 0; x < api.W; x++) {
      if (g.items.get(x + "," + y) === "treasure") assert.ok(reach.has(x + "," + y), "种子 " + seed + " 宝物应可达");
    }
  }
});

ok("规则与通关路径: 种子 20261217 执行内置脚本获胜，统计与 CLI 对齐", () => {
  const { Game, DEMO_SCRIPT, DEFAULT_SEED } = api;
  const g = new Game(DEFAULT_SEED);
  assert.equal(g.hp, 6);
  assert.equal(g.inventory.get("keys"), 0);
  assert.equal(g.inventory.get("treasures"), 0);
  const events = [];
  for (const ch of DEMO_SCRIPT) {
    if (g.over()) break;
    events.push(...g.step(ch).events.map((e) => e.text));
  }
  assert.equal(g.flags.has("won"), true);
  assert.equal(g.flags.has("lost"), false);
  assert.equal(g.steps, 47);
  assert.equal(g.hp, 6);
  assert.equal(g.inventory.get("treasures"), 3);
  assert.equal(g.inventory.get("keys"), 0);
  assert.ok(events.some((t) => t.includes("拾取钥匙")));
  assert.ok(events.some((t) => t.includes("拾取宝物")));
  assert.ok(events.includes("用掉 1 把钥匙打开了锁门"));
  assert.ok(events.some((t) => t.includes("寻宝成功")));
  const c = g.cells.stats(), it = g.items.stats(), inv = g.inventory.stats();
  assert.equal(c.entries, 377);
  assert.equal(c.buckets, 797);
  assert.equal(c.rehashes, 6);
  assert.equal(c.collisions, 154);
  assert.equal(c.maxProbe, 4);
  assert.equal(c.load.toFixed(3), "0.473");
  assert.equal(it.entries, 3);
  assert.equal(it.buckets, 11);
  assert.equal(it.collisions, 1);
  assert.equal(inv.entries, 2);
  assert.equal(inv.buckets, 5);
  assert.equal(g.flags.size, 1);
  // 看点结束后不能继续移动
  const after = g.step("w");
  assert.equal(after.moved, false);
  assert.equal(after.events.length, 0);
  assert.match(g.result(), /胜利/);
});

ok("规则: 撞墙不计步数、非法方向不移动、未知指令有提示", () => {
  const g = new api.Game(api.DEFAULT_SEED);
  const before = g.steps;
  const bad = g.step("x");
  assert.equal(bad.moved, false);
  assert.equal(bad.events[0].text, "未知指令: x");
  assert.equal(g.steps, before);
  for (let i = 0; i < 12; i++) g.step("w");
  const stuck = g.steps;
  const bump = g.step("w");
  assert.equal(bump.moved, false);
  assert.equal(bump.events[0].text, "撞墙了，无法前进");
  assert.equal(g.steps, stuck);
});

ok("规则: 连踩 3 个陷阱扣光 6 HP，进入失败状态", () => {
  const g = new api.Game(api.DEFAULT_SEED);
  assert.equal(g.hp, 6);
  // 在测试里用普通 BFS 规划路线走向剩余的陷阱（把未开的锁门当作墙，绕开门）
  const bfsPath = (tx, ty) => {
    const start = g.px + "," + g.py, target = tx + "," + ty;
    const prev = new Map();
    const queue = [[g.px, g.py]];
    prev.set(start, null);
    for (let head = 0; head < queue.length; head++) {
      const [x, y] = queue[head];
      if (x === tx && y === ty) break;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, k = nx + "," + ny;
        if (prev.has(k)) continue;
        const cell = g.cells.get(k);
        if (!cell || cell.wall || cell.door) continue;
        prev.set(k, x + "," + y);
        queue.push([nx, ny]);
      }
    }
    if (!prev.has(target)) return null;
    const path = [];
    let cur = target;
    while (cur && cur !== start) {
      const [px, py] = prev.get(cur).split(",").map(Number);
      const [cx, cy] = cur.split(",").map(Number);
      path.push(cx > px ? "d" : cx < px ? "a" : cy > py ? "s" : "w");
      cur = prev.get(cur);
    }
    return path.reverse();
  };
  let trapHits = 0;
  for (let guard = 0; guard < 10 && !g.over(); guard++) {
    const traps = [];
    for (const [k, item] of g.items.entries()) if (item === "trap") traps.push(k);
    let path = null;
    for (const k of traps) {
      const [tx, ty] = k.split(",").map(Number);
      path = bfsPath(tx, ty);
      if (path) break;
    }
    assert.ok(path, "应该能走到某个陷阱");
    // 走到目标陷阱前一步停下，再单独踏入，确保每次只触发一个陷阱
    for (const dir of path) {
      if (g.over()) break;
      const res = g.step(dir);
      if (res.damaged) trapHits++;
    }
  }
  assert.equal(trapHits, 3);
  assert.equal(g.hp, 0);
  assert.equal(g.flags.has("lost"), true);
  assert.equal(g.flags.has("won"), false);
  assert.match(g.result(), /失败/);
});

ok("地图渲染: 初始棋盘包含玩家/宝物/钥匙/锁门/陷阱/出口/墙/地板", () => {
  const g = new api.Game(api.DEFAULT_SEED);
  const counts = { "@": 0, "#": 0, ".": 0, "E": 0, "T": 0, "K": 0, "D": 0, "^": 0 };
  for (let y = 0; y < api.H; y++) for (let x = 0; x < api.W; x++) counts[g.tileAt(x, y).glyph]++;
  assert.equal(counts["@"], 1);
  assert.equal(counts["T"], 3);
  assert.equal(counts["K"], 1);
  assert.equal(counts["D"], 1);
  assert.equal(counts["^"], 3);
  assert.equal(counts["E"], 1);
  assert.ok(counts["#"] > 100 && counts["."] > 50);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 377);
});

console.log("\n全部 " + passed.length + " 项逻辑/规则测试通过");
