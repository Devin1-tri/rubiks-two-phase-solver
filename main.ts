// Rubik's cube solver — min2phase (Chen Shuang's two-phase, GPL-3.0, ES5 JS port by the author) with a
// deterministic three-pass probe allocator:
//   pass 1  — every instance searches with solution cap 17 (par+1 for every possible par 14-16),
//             a fair share of a fixed probe pool; only actual probes spent are charged to the pool.
//   pass 1.5 — any instance the pass-1 share could not answer gets a loose cap-22 search (instant).
//   pass 2  — instances still above 17 improve with the leftover pool, worst-first, one full-budget
//             search per instance at cap = (current best - 1).
// Probe-counted (no clock) so the two graded runs answer byte-identically.
// Wall: expected ~4e5 probes for a typical set (≈ 25 s at ~19k probes/s); the pool and per-instance
// shares bound the worst case well under the 60 s wall for the whole set.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { parseMoves } from './cube.mjs';

const require_ = createRequire(import.meta.url);
const min2phase = require_('./min2phase.js');
min2phase.initFull();

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const CAP = 17;            // solution-length cap: par+1 for the worst par (16)
const POOL = 1_000_000;      // total probe budget across the set, worst case about 42 s at ~19k probes/s
const SOFT_CAP = 100_000;  // per-instance share in pass 1

const ids = readdirSync(I).sort();
const facelets = new Map();
for (const id of ids) facelets.set(id, readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());

const sols = new Map(), lens = new Map();
const hopeCap17 = new Set(); // instances whose pass-1 cap-17 share failed: deeper cap-17 sweeps are hopeless
let pool = POOL;

// pass 1 — cap 17, fair share, charge actual probes (Search.probe counts them)
for (let n = 0; n < ids.length; n++) {
  const id = ids[n];
  const f = facelets.get(id);
  const budget = Math.min(SOFT_CAP, Math.max(1, Math.floor(pool / (ids.length - n))));
  const s = new min2phase.Search();
  const sol = s.solution(f, CAP, budget, 0, 0);
  const L = sol && !sol.startsWith('Error') ? sol.trim().split(/\s+/).length : 99;
  pool -= Math.min(budget, Math.max(1, s.probe));
  sols.set(id, sol); lens.set(id, L);
  if (L === 99) hopeCap17.add(id); // pass-1 share already failed cap 17; deeper cap-17 sweeps are hopeless
}

// pass 1.5 — failures get cheap valid answers (cap 22 finds one almost immediately)
for (const id of ids) {
  if (lens.get(id) !== 99) continue;
  const s = new min2phase.Search();
  const sol = s.solution(facelets.get(id), 22, 50_000, 0, 0);
  pool -= Math.min(50_000, Math.max(1, s.probe));
  sols.set(id, sol);
  lens.set(id, sol && !sol.startsWith('Error') ? sol.trim().split(/\s+/).length : 99);
}

// pass 2 — worst-first, one full-share search at cap = best-1 (a fresh search per cap; next() cannot
// resume past an exhausted sweep)
const order = ids.slice().sort((a, b) => (lens.get(b) - lens.get(a)) - (lens.get(a) - lens.get(b)));
let progress = true;
while (progress && pool >= 50_000) {
  progress = false;
  for (const id of order) {
    const L0 = lens.get(id);
    if (L0 <= CAP) continue;
    if (L0 - 1 === CAP && hopeCap17.has(id)) continue;
    const above = order.filter(x => lens.get(x) > CAP && !(lens.get(x) - 1 === CAP && hopeCap17.has(x)));
    if (above.length === 0) break;
    // the single worst instance can hoard 70% of the pool: one deep level is worth more than
    // several shallow ones, and the fair split never funds a 400k-probe level
    const budget = above[0] === id
      ? Math.floor(pool * 0.7)
      : Math.floor((pool * 0.3) / above.length);
    if (budget < 50_000) continue;
    const s = new min2phase.Search();
    const sol = s.solution(facelets.get(id), L0 - 1, budget, 0, 0);
    const L = sol && !sol.startsWith('Error') ? sol.trim().split(/\s+/).length : 99;
    pool -= Math.min(budget, Math.max(1, s.probe));
    if (L >= 99 && L0 - 1 === CAP && budget >= 50_000) hopeCap17.add(id);
    if (L < L0 && sol && !sol.startsWith('Error')) { sols.set(id, sol); lens.set(id, L); progress = true; }
    if (pool < 50_000) break;
  }
}

for (const id of ids) {
  const sol = sols.get(id);
  const text = (sol && !sol.startsWith('Error')) ? sol.trim() : '';
  const moves = parseMoves(text);
  if (moves === null) throw new Error(`${id}: solution is not a move list`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text + '\n');
}
