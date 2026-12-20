// Stagger — the exact solver.
//
// Problem. Each assessment sits on a school day and may move to a small set
// of other school days (its window). A day may hold at most `capDay`
// assessments and a calendar week at most `capWeek`. Find new dates that
//   1. leave as few assessments over the limits as possible (0 when a full
//      fix exists),
//   2. change as few dates as possible,
//   3. move those dates as short a distance as possible,
//   4. and, between otherwise equal plans, move later rather than earlier.
//
// Method. This is a minimum-cost flow. One unit of flow per assessment runs
//   source -> assessment -> day -> week -> sink.
// Keeping the original day costs 0; any other day costs MOVE plus a small
// distance term. Each day and week also has an "overflow" edge with a huge
// cost, so the network always carries every assessment and the price says
// how far over the limits the best possible schedule still is.
// Because day limits nest inside week limits, the constraints form a
// laminar family and the flow optimum is the true optimum: no schedule
// inside the windows does better on (1), then (2), then (3), then (4).
// tests/solver.test.js checks that claim against exhaustive search.

export const MOVE = 10000; // cost of changing one date
export const OVER = 10000000; // cost of one assessment over a limit
export const MAX_ITEMS = 300;
export const MAX_SHIFT = 10;

export function moveCost(orig, day) {
  if (day === orig) return 0;
  const dist = Math.abs(day - orig);
  return MOVE + 2 * dist + (day < orig ? 1 : 0);
}

function clock() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * @param {{items:{id:string,orig:number,cands:number[]}[], dayWeek:number[],
 *          capDay:number, capWeek:number}} problem
 *   `orig` and `cands` are indexes into the list of open school days;
 *   `cands` always contains `orig`. `capWeek` may be Infinity.
 */
export function solve(problem) {
  const t0 = clock();
  const { items, dayWeek, capDay, capWeek } = problem;
  const n = items.length;
  if (n > MAX_ITEMS) throw new Error(`Too many assessments (${n}); the limit is ${MAX_ITEMS}.`);

  const dayNode = new Map();
  const weekNode = new Map();
  for (const it of items) {
    for (const d of it.cands) {
      if (Math.abs(d - it.orig) > MAX_SHIFT) throw new Error('Window wider than the solver allows.');
      if (!dayNode.has(d)) dayNode.set(d, 0);
    }
  }
  const days = [...dayNode.keys()].sort((a, b) => a - b);
  days.forEach((d, i) => dayNode.set(d, 1 + n + i));
  const weeks = [...new Set(days.map((d) => dayWeek[d]))].sort((a, b) => a - b);
  weeks.forEach((w, i) => weekNode.set(w, 1 + n + days.length + i));
  const S = 0;
  const T = 1 + n + days.length + weeks.length;
  const N = T + 1;

  // Edge list with paired reverse edges (edge e and e ^ 1).
  const head = new Int32Array(N).fill(-1);
  const to = [];
  const cap = [];
  const cost = [];
  const next = [];
  const addEdge = (u, v, c, w) => {
    to.push(v); cap.push(c); cost.push(w); next.push(head[u]); head[u] = to.length - 1;
    to.push(u); cap.push(0); cost.push(-w); next.push(head[v]); head[v] = to.length - 1;
  };

  const itemEdges = [];
  items.forEach((it, i) => {
    addEdge(S, 1 + i, 1, 0);
    const list = [];
    // Original day first, then nearest days, so equal-cost ties resolve the
    // same way on every run.
    const cands = [...it.cands].sort((a, b) => moveCost(it.orig, a) - moveCost(it.orig, b));
    for (const d of cands) {
      list.push([d, to.length]);
      addEdge(1 + i, dayNode.get(d), 1, moveCost(it.orig, d));
    }
    itemEdges.push(list);
  });
  for (const d of days) {
    const u = dayNode.get(d);
    const v = weekNode.get(dayWeek[d]);
    addEdge(u, v, Math.max(0, capDay), 0);
    addEdge(u, v, n, OVER);
  }
  for (const w of weeks) {
    const u = weekNode.get(w);
    if (Number.isFinite(capWeek)) {
      addEdge(u, T, Math.max(0, capWeek), 0);
      addEdge(u, T, n, OVER);
    } else {
      addEdge(u, T, n, 0);
    }
  }

  // Successive shortest paths; Bellman-Ford with a queue copes with the
  // negative reverse edges. Every augmentation carries exactly one unit.
  const dist = new Float64Array(N);
  const inQueue = new Uint8Array(N);
  const prevEdge = new Int32Array(N);
  let totalCost = 0;
  let relaxations = 0;
  for (let k = 0; k < n; k++) {
    dist.fill(Infinity);
    prevEdge.fill(-1);
    dist[S] = 0;
    const queue = [S];
    inQueue[S] = 1;
    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi];
      inQueue[u] = 0;
      for (let e = head[u]; e !== -1; e = next[e]) {
        if (cap[e] > 0 && dist[u] + cost[e] < dist[to[e]]) {
          dist[to[e]] = dist[u] + cost[e];
          prevEdge[to[e]] = e;
          relaxations++;
          if (!inQueue[to[e]]) { inQueue[to[e]] = 1; queue.push(to[e]); }
        }
      }
    }
    if (dist[T] === Infinity) throw new Error('No route for an assessment; every item needs at least one candidate day.');
    for (let v = T; v !== S; v = to[prevEdge[v] ^ 1]) {
      const e = prevEdge[v];
      cap[e] -= 1;
      cap[e ^ 1] += 1;
    }
    totalCost += dist[T];
  }

  const assign = new Map();
  items.forEach((it, i) => {
    for (const [d, e] of itemEdges[i]) {
      if (cap[e] === 0) { assign.set(it.id, d); break; }
    }
  });

  const score = evaluate(problem, assign);
  if (score.cost !== totalCost) throw new Error('Internal check failed: flow cost and schedule cost differ.');
  return {
    assign,
    ...score,
    stats: {
      nodes: N,
      edges: to.length / 2,
      relaxations,
      ms: clock() - t0,
    },
  };
}

/** Score any assignment (id -> day index) with the same cost the solver minimises. */
export function evaluate(problem, assign) {
  const { items, dayWeek, capDay, capWeek } = problem;
  const dayLoad = new Map();
  const weekLoad = new Map();
  let moves = 0;
  let shift = 0;
  let earlier = 0;
  let moveCosts = 0;
  for (const it of items) {
    const d = assign.has(it.id) ? assign.get(it.id) : it.orig;
    dayLoad.set(d, (dayLoad.get(d) || 0) + 1);
    const w = dayWeek[d];
    weekLoad.set(w, (weekLoad.get(w) || 0) + 1);
    if (d !== it.orig) {
      moves++;
      shift += Math.abs(d - it.orig);
      if (d < it.orig) earlier++;
      moveCosts += moveCost(it.orig, d);
    }
  }
  let overDay = 0;
  let overWeek = 0;
  const daysOver = [];
  const weeksOver = [];
  let peak = 0;
  for (const [d, load] of dayLoad) {
    if (load > peak) peak = load;
    if (load > capDay) { overDay += load - capDay; daysOver.push(d); }
  }
  if (Number.isFinite(capWeek)) {
    for (const [w, load] of weekLoad) {
      if (load > capWeek) { overWeek += load - capWeek; weeksOver.push(w); }
    }
  }
  daysOver.sort((a, b) => a - b);
  weeksOver.sort((a, b) => a - b);
  const over = overDay + overWeek;
  return {
    over, overDay, overWeek, daysOver, weeksOver, peak,
    moves, shift, earlier,
    cost: over * OVER + moveCosts,
    dayLoad, weekLoad,
  };
}

/**
 * Exhaustive search over every combination of candidate days.
 * Only for small problems; used by the tests to cross-check `solve`.
 */
export function bruteForce(problem) {
  const { items } = problem;
  const assign = new Map();
  let bestCost = Infinity;
  let best = null;
  let visited = 0;
  const walk = (i, partial) => {
    if (partial >= bestCost) return;
    if (i === items.length) {
      visited++;
      const s = evaluate(problem, assign);
      if (s.cost < bestCost) { bestCost = s.cost; best = { assign: new Map(assign), ...s }; }
      return;
    }
    const it = items[i];
    for (const d of it.cands) {
      assign.set(it.id, d);
      walk(i + 1, partial + moveCost(it.orig, d));
    }
    assign.delete(it.id);
  };
  walk(0, 0);
  return { ...best, visited };
}

/**
 * What a careful person does by hand: look at the calendar, make the single
 * date change that helps most (shortest distance on ties), repeat until
 * nothing helps. It never plans two moves ahead, so it cannot see chains
 * ("move B to make room for A"). Used only as the evaluation baseline.
 */
export function greedy(problem) {
  const { items } = problem;
  const assign = new Map(items.map((it) => [it.id, it.orig]));
  let current = evaluate(problem, assign);
  for (let guard = 0; guard < items.length * 4 && current.over > 0; guard++) {
    let pick = null;
    for (const it of items) {
      const here = assign.get(it.id);
      for (const d of it.cands) {
        if (d === here) continue;
        assign.set(it.id, d);
        const s = evaluate(problem, assign);
        if (s.over < current.over) {
          const dist = Math.abs(d - it.orig);
          if (!pick || s.over < pick.over || (s.over === pick.over && dist < pick.dist)) {
            pick = { id: it.id, d, over: s.over, dist };
          }
        }
      }
      assign.set(it.id, here);
    }
    if (!pick) break;
    assign.set(pick.id, pick.d);
    current = evaluate(problem, assign);
  }
  return { assign, ...current };
}

/**
 * Other days a moved assessment could go to without breaking the plan:
 * every other date stays as planned and no limit is exceeded.
 */
export function alternatives(problem, assign, id) {
  const it = problem.items.find((x) => x.id === id);
  if (!it) return [];
  const planned = assign.get(id);
  const base = evaluate(problem, assign);
  const out = [];
  for (const d of it.cands) {
    if (d === planned || d === it.orig) continue;
    const trial = new Map(assign);
    trial.set(id, d);
    const s = evaluate(problem, trial);
    if (s.over <= base.over) out.push(d);
  }
  return out.sort((a, b) => Math.abs(a - it.orig) - Math.abs(b - it.orig) || a - b);
}
