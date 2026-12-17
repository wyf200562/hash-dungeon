# How hash-dungeon Works — Understanding Notes

## 1. Context

This document is a new pitch of the discussion about `hash-dungeon`. It gives the full context first, then the details.

`hash-dungeon` is a small dungeon treasure-hunt game in TypeScript. The goal of the project is to show one algorithm in real use. The algorithm is a **hand-written HashMap**. The game stores all of its data in hand-written HashMap instances. The code does not use the JavaScript `Map`, `Set`, `WeakMap`, or `WeakSet`. It does not use a plain object as a dictionary. It does not use a 2D array for the map.

The project has two front ends with the same rules:

- Terminal version: `src/main.ts`, 374 lines. Run `node src/main.ts --demo`.
- Browser version: `web/main.ts` is the TypeScript source. `scripts/build.mjs` removes the types and inlines the result into one self-contained file, `index.html`. Open `index.html` directly in a browser. No server and no network are necessary.

About the glossary: this repository has no `GLOSSARY.md` and no `GLOSSARY-MAP.md`. Section 2 therefore defines the words that this document uses. Metric names are the same as the names in the interface and in the code.

## 2. Terms

| Term | Meaning |
| --- | --- |
| HashMap | The hand-written hash table class in the code. It uses separate chaining. |
| bucket | One slot in the bucket array. A bucket holds one chain. |
| chain | A JavaScript array of `[key, value]` tuples. A chain holds all pairs that map to the same bucket. |
| entry | One `[key, value]` tuple in a HashMap. |
| map table | The `cells` HashMap. Key: coordinate key. Value: cell object. |
| item table | The `items` HashMap. Key: coordinate key. Value: `treasure`, `key`, or `trap`. |
| backpack table | The `inventory` HashMap. Keys: `keys`, `treasures`. Values: counts. |
| flag table | The `flags` HashMap. Keys: `won`, `lost`. Values: booleans. |
| move table | The `MOVES` HashMap. Key: direction letter. Value: `[dx, dy]`. |
| key map | The `KEYMAP` HashMap. Key: arrow key name. Value: direction letter. |
| coordinate key | A string of the form `"x,y"`. Example: `"5,2"`. It is the key of one map position. |
| cell | The object `{ wall, exit, door, room }` for one map position. |
| player position | Two integer fields, `px` and `py`. The player is not an entry in a HashMap. |
| load | `entries / buckets`. |
| rehash | Move all entries to a new bucket array with a new bucket count. |
| collision | A new key goes into a bucket that is not empty. |
| probe | One key comparison during one HashMap operation. |
| probe length | The number of probes in one operation. |

## 3. The HashMap in Detail

### 3.1 Data layout

The bucket array has the type `Array<Array<[K, V]>>`. Each bucket is a JavaScript array. That array is the chain. The chain is not a linked list with `next` pointers. Each pair is a two-element tuple `[key, value]`.

The constructor takes `initialBuckets` (default 11). It sets the bucket count to `nextPrime(initialBuckets)`. `nextPrime(n)` returns the first prime number that is not smaller than `n | 1`.

The game uses these start sizes:

| Table | Start buckets |
| --- | --- |
| map table (`cells`) | 11 |
| item table (`items`) | 11 |
| move table (`MOVES`) | 7 |
| key map (`KEYMAP`) | 17 |
| backpack table (`inventory`) | 5 |
| flag table (`flags`) | 5 |

Local tables in BFS and check functions use the default 11 buckets.

### 3.2 Hash functions

`hashCode(key)` accepts only string keys and number keys. Other key types throw an error.

String keys use 32-bit FNV-1a:

```text
h = 0x811c9dc5
for each character c in the string:
    h = Math.imul(h XOR c.charCodeAt(0), 0x01000193)
return h >>> 0
```

Number keys use an integer mixer:

```text
h = key | 0
h = Math.imul(h XOR (h >>> 16), 0x45d9f3b)
h = Math.imul(h XOR (h >>> 16), 0x45d9f3b)
return (h XOR (h >>> 16)) >>> 0
```

`Math.imul` keeps the multiplication in 32-bit integer arithmetic. `>>> 0` converts the result to an unsigned 32-bit integer.

### 3.3 Bucket index and locate

The bucket index is `hashCode(key) % buckets.length`. The bucket count is always a prime number. A prime bucket count and a mixed hash make the index more random.

`locate(key)` does these steps:

1. Compute the bucket index.
2. Get the chain at that index.
3. Compare `chain[i][0] === key` for i = 0, 1, ..., chain.length - 1.
4. Return `[chain, i]` on a match. Return `[chain, -1]` on no match.

Each chain is short in this game. In the default demo seed, the map table has 377 entries in 797 buckets. The longest chain needs 4 probes.

### 3.4 Operations and counters

Each operation measures its probe length and updates the counters through `track(probes)`:

- `get`: call `locate`. Probe length is `i + 1` on a match and `chain.length + 1` when the key is absent. Return the value or `undefined`.
- `set`, key exists: replace the value in the same tuple. Probe length is `i + 1`. The entry count does not change.
- `set`, new key: push the pair to the chain. Entry count + 1. Probe length is `chain.length` after the push. If `chain.length > 1`, collisions + 1. Then, if `load > 0.75`, call `rehash`.
- `delete`: call `locate`. Probe length is the same as for `get`. If the key is found, remove the tuple with `splice` and decrease the entry count by 1. The chain is not shrunk. No tombstone is used.
- `has`: call `locate` only. Return true or false. It does not call `track`. Thus `has` does not change `avgProbe` or `maxProbe`. Game checks such as `flags.has("won")` use this operation.
- `entries` and `values`: scan the bucket array in index order, and each chain in its array order.

Probe counters: `probeTotal` is the sum of probe lengths. `probeOps` is the number of tracked operations. `maxProbe` is the largest single probe length. `avgProbe = probeTotal / probeOps` (0 when `probeOps` is 0).

`collisions` has one rule: it increases only when a new key goes into a chain that already has at least one pair. An update of an existing key does not increase `collisions`. A rehash does not increase `collisions`.

### 3.5 Resize and rehash

`set` calls `rehash()` after it adds a new entry if `count / buckets.length > 0.75`. The condition is strictly greater than 0.75.

`rehash()` does these steps:

1. Collect all entries into an array with `entries()`.
2. Set `n = nextPrime(oldBucketCount * 2)`.
3. Make `n` new empty chains. Replace the bucket array.
4. For each old pair, push it directly into `hashCode(key) % n`. This step does not call `set`. It does not count collisions and does not track probes.
5. Increase `rehashes` by 1.

`rehash()` does not reset `collisions`, `probeTotal`, `probeOps`, or `maxProbe`. These are lifetime counters for the table.

The map table grows as follows when a game with seed 20261217 starts. The generator inserts all 377 cells as walls first.

| Rehash | Old buckets | New buckets | Trigger entry count | Load at trigger |
| --- | --- | --- | --- | --- |
| 1 | 11 | 23 | 9 | 9 / 11 = 0.818 |
| 2 | 23 | 47 | 18 | 18 / 23 = 0.783 |
| 3 | 47 | 97 | 36 | 36 / 47 = 0.766 |
| 4 | 97 | 197 | 73 | 73 / 97 = 0.753 |
| 5 | 197 | 397 | 148 | 148 / 197 = 0.751 |
| 6 | 397 | 797 | 298 | 298 / 397 = 0.751 |

After the last insert: `entries = 377`, `buckets = 797`, `load = 377 / 797 = 0.473`.

The collision count on the initial screen is 154. This number is the total of collisions during these 377 insertions. After the insertions, the generator changes cell fields in place (`wall = false`, `exit = true`, `door = true`). The map table does not add or remove entries after that. Thus `entries`, `buckets`, `rehashes`, and `collisions` for the map table stay constant during play.

### 3.6 Complexity

Let n = number of entries and b = number of buckets.

| Operation | Average | Worst or note |
| --- | --- | --- |
| `get`, `set`, `has`, `delete` | O(1) | O(n) when one chain holds all keys |
| `set` that calls `rehash` | O(1) amortized | O(n) for that one insert |
| Space | O(n + b) | bucket array plus all tuples |
| Map build for 29 x 13 | O(R x C) | 377 inserts, plus BFS and winnable checks |
| One move | O(1) | a constant number of HashMap operations |
| One full redraw | O(R x C) | 377 positions, two lookups per non-player cell |

BFS and the winnable checks also use HashMap lookups. Their expected time is O(R x C) with the short chains of this table.

### 3.7 Where the game uses the tables

| Table | Key | Value | Entries at start | Change during play |
| --- | --- | --- | --- | --- |
| map table `cells` | coordinate key | cell object | 377 | Entry count does not change. Cell fields change in place, for example `door = false`. |
| item table `items` | coordinate key | `treasure`, `key`, `trap` | 7 (3 treasures, 1 key, 3 traps) | `delete` on pickup or trap step. Entry count decreases. |
| backpack table `inventory` | `keys`, `treasures` | number | 2 | `set` to a new count on pickup or door open. |
| flag table `flags` | `won`, `lost` | boolean | 0 | `set(..., true)` on win or loss. Entry count becomes 1. |
| move table `MOVES` | `w`, `a`, `s`, `d` | `[dx, dy]` | 4 | No change. |
| key map `KEYMAP` | arrow key name | direction letter | 4 | No change. |

### 3.8 Start of a game: data first, view after

The game builds the HashMap first. It draws the board after that. It does not draw the board first. It does not create a 2D array in the middle.

1. `generate(seed)` makes an empty map table: `new HashMap<string, Cell>()`.
2. It calls `cells.set(cellKey(x, y), { wall: true, exit: false, door: false, room: false })` for all 29 x 13 coordinates. This step makes all six rehashes and sets the map table statistics.
3. It carves rooms and corridors. `carve(x, y)` calls `cells.get(cellKey(x, y))` and changes `c.wall = false` in the cell object.
4. It sets the start, the exit, and the door. It runs `bfs(cells, ...)` and `winnable(...)` on the map table. These checks use more HashMap tables for distances, blocked positions, and reachable keys. If a trap position is not safe, the generator tries again.
5. It makes the item table: `new HashMap<string, Item>()`. It calls `items.set(coordinate key, "treasure" | "key" | "trap")`.
6. `new Game(seed)` stores the two tables. It sets `px` and `py` to the start position. It sets `inventory` keys and treasures to 0. The `flags` table stays empty.
7. `setGame(game)` calls `renderAll()`. This is the first time the view reads the tables for this game.

A new game and a replay build new HashMap instances from the seed. They do not create new page elements. The 377 board elements exist from page load.

### 3.9 One move

1. A key press or a button click gives a direction. `MOVES.get(dir)` gives `[dx, dy]`.
2. The code computes `nx = px + dx`, `ny = py + dy`, and `key = "nx,ny"`.
3. `cells.get(key)` gives the cell. If the cell is absent or `cell.wall` is true, the move stops here. The step count does not change.
4. If `cell.door` is true, the code reads `inventory.get("keys")`. With 0 keys, the move stops here. With at least 1 key, the code sets `cell.door = false` in the cell object, stores `keys - 1` in the backpack table, and continues.
5. The code sets `px = nx`, `py = ny`, and increases the step count by 1.
6. `items.get(key)` gives the ground item. If an item exists, the code calls `items.delete(key)`:
   - `treasure`: `inventory.set("treasures", count + 1)`.
   - `key`: `inventory.set("keys", count + 1)`.
   - `trap`: HP decreases by 2. If HP is 0, `flags.set("lost", true)`.
7. If `cell.exit` is true, the code reads `inventory.get("treasures")`. With at least 1 treasure, `flags.set("won", true)`. With 0 treasures, the code writes a hint and the game continues.
8. `renderAll()` reads the tables again and updates the board, the HUD, the statistics card, and the log. If the flag table has `won` or `lost`, the code shows the result overlay.

### 3.10 The statistics card

The default game (seed 20261217) shows these numbers on the first screen:

`entries 377 · buckets 797 · load 0.473 · rehashes 6 · collisions 154 · avgProbe 1.21 · maxProbe 4`

| Metric | Meaning in this code | Change during play |
| --- | --- | --- |
| `entries` | Number of entries in the map table. | Does not change (377). |
| `buckets` | Length of the bucket array of the map table. | Does not change (797). |
| `load` | `entries / buckets`. The limit is 0.75. | Does not change (0.473) for the map table. |
| `rehashes` | Number of bucket-array rebuilds. | Does not change (6) for the map table. |
| `collisions` | Total of new-key inserts into a non-empty bucket during the table lifetime. | Does not change (154) for the map table. |
| `avgProbe` | `probeTotal / probeOps` for tracked `get`, `set`, and `delete` calls. | Can change a small amount because each move and redraw adds probes. |
| `maxProbe` | Largest probe length in one tracked operation. | Usually stays at 4. |

The map table numbers look quiet because the game never adds or removes map entries. The table is still in use. Each move reads the target cell. Each redraw reads all 377 positions. The probe counters increase with each read.

The three small lines below the main numbers are separate HashMap instances:

- 道具 (`items`): the item table. Entries go down from 7 as you pick up items or step on traps. With the default seed: 7 start, then 3 after the full demo script.
- 背包 (`inventory`): the backpack table. It has 2 entries, `keys` and `treasures`. The values change. `entries` and `buckets` do not change.
- 标记 (`flags`): the flag table. It has 0 entries at start. It has 1 entry after a win or a loss.

## 4. UI Summary

This section is short. The UI is only a view of the HashMap data.

- The page uses HTML, CSS, and DOM objects. It does not use Canvas and it does not use image files.
- `index.html` has one empty container `<div id="board">`. At page load, the code creates 377 `<div class="cell">` elements and appends them to this container. The elements go into a flat array, `cellEls`, in row order. This happens one time.
- CSS Grid gives the container 29 equal columns. Each cell has `aspect-ratio: 1 / 1`. The browser arranges the 377 flat elements into 29 columns and 13 rows.
- The function `updateBoard(game)` loops `y = 0..12` and `x = 0..28`. For each position it calls `game.tileAt(x, y)`. `tileAt` reads `cells.get("x,y")` and `items.get("x,y")`. It also checks the player position `px, py` and returns `@` for that cell. Each element gets a glyph with `textContent` and a style class with `className`, for example `cell-treasure` or `cell-wall`. The CSS class sets the color, the glow, and the animation.
- The same redraw updates the HUD, the statistics card, and the event log. The page also has on-screen direction buttons, `新游戏`, `重玩本局`, `自动演示`, and a win/lose overlay. Wide screens use two columns. Narrow screens stack the columns.
- For a Java developer, the view is like a `JPanel` with `GridLayout(13, 29)` and a `JLabel[]` array of 377 labels. The map table is the model. The DOM elements are only the view.

## 5. Files and Checks

| Path | Purpose |
| --- | --- |
| `web/main.ts` | Browser source: HashMap class, game rules, dungeon generator, view code |
| `web/index.template.html` | Page structure and CSS |
| `index.html` | Generated self-contained page. Open this file. |
| `scripts/build.mjs` | Removes TypeScript types and writes `index.html` |
| `scripts/test.mjs` | Node tests for HashMap, generation, rules, and rendering |
| `src/main.ts` | Terminal version, same rules and same HashMap design |
| `docs/how-it-works.md` | This document |

Commands:

```sh
open index.html             # start the browser version
node scripts/build.mjs      # rebuild index.html from web/main.ts
node scripts/test.mjs       # run logic and rule tests
node src/main.ts --demo     # run the terminal version
```

Checked facts: `node scripts/test.mjs` passes 8 of 8 tests. `node src/main.ts --demo` exits with code 0 and wins with 3 treasures in 47 steps. The demo output shows `entries=377 buckets=797 load=0.473 rehashes=6 collisions=154 avgProbe=1.21 maxProbe=4`.

## 6. Short Summary

The game stores each map position as one entry in a hand-written HashMap. The key is the text `"x,y"`. The player has a separate integer position. One move computes the next position, reads the map table for that position, changes the item, backpack, and flag tables as necessary, and redraws all 377 cells from the tables. The HashMap is the data store. The DOM is only the screen.
