// Solver tests. Run with `npm test` (Node 20+, no dependencies).
import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, evaluate, bruteForce, greedy, alternatives, moveCost, MOVE, OVER } from '../src/solver.js';
import { rng, weeksOf, randomProblem } from './helpers.js';

function problem(items, { days = 10, capDay = 2, capWeek = Infinity } = {}) {
  return {
    items: items.map(([orig, cands], i) => ({ id: 'i' + i, orig, cands: cands ? [orig, ...cands.filter((c) => c !== orig)] : [orig] })),
    dayWeek: weeksOf(days),
    capDay,
    capWeek,
  };
}

function assertValid(p, result) {
  for (const it of p.items) {
    assert.ok(result.assign.has(it.id), 'every assessment has a day');
    assert.ok(it.cands.includes(result.assign.get(it.id)), 'the day is inside the window');
  }
  const again = evaluate(p, result.assign);
  assert.equal(again.cost, result.cost, 'reported cost matches the schedule');
  assert.equal(again.over, result.over);
  assert.equal(again.moves, result.moves);
}

test('a board that is already fine needs no moves', () => {
  const p = problem([[0, [1, 2]], [0, [1]], [1, [2]], [3, [4]]]);
  const r = solve(p);
  assertValid(p, r);
  assert.equal(r.over, 0);
  assert.equal(r.moves, 0);
  assert.equal(r.cost, 0);
});

test('one item too many moves to the nearest free day, later before earlier', () => {
  // Three on day 2; the third may go to day 1 or day 3, both empty.
  const p = problem([[2], [2], [2, [1, 3]]]);
  const r = solve(p);
  assertValid(p, r);
  assert.equal(r.over, 0);
  assert.equal(r.moves, 1);
  assert.equal(r.assign.get('i2'), 3, 'equal distance: prefers the later day');
});

test('it moves the fewest dates, not the shortest total distance', () => {
  // Day 0 holds three. Item a can only go far (day 3). Items b and c can go
  // near (day 1) but day 1 is full with a fixed pair. One far move beats
  // anything that needs two.
  const p = problem([[0, [3]], [0, [1]], [0, [1]], [1], [1]]);
  const r = solve(p);
  assertValid(p, r);
  assert.equal(r.over, 0);
  assert.equal(r.moves, 1);
  assert.equal(r.assign.get('i0'), 3);
});

test('it finds a chain: B moves to make room for A', () => {
  // Day 0: three items, only A may move, and only to day 1.
  // Day 1: already full, but B can move on to day 2.
  const p = problem([[0, [1]], [0], [0], [1, [2]], [1]]);
  const r = solve(p);
  assertValid(p, r);
  assert.equal(r.over, 0);
  assert.equal(r.moves, 2);
  assert.equal(r.assign.get('i0'), 1);
  assert.equal(r.assign.get('i3'), 2);
  // The one-step-at-a-time baseline cannot see this.
  const g = greedy(p);
  assert.equal(g.over, 1);
});

test('when no full fix exists it reports what is left over', () => {
  // Three fixed items on one day can never meet a limit of two.
  const p = problem([[0], [0], [0], [1, [2]]]);
  const r = solve(p);
  assertValid(p, r);
  assert.equal(r.over, 1);
  assert.equal(r.moves, 0, 'and it does not move anything pointlessly');
  assert.deepEqual(r.daysOver, [0]);
});

test('weekly limits are respected and can force a move across a week', () => {
  // Five items spread over one week, no day above two, weekly limit four.
  const p = problem([[0, [1]], [1, [2]], [2, [3]], [3, [4]], [4, [5, 6]]], { capWeek: 4 });
  const before = evaluate(p, new Map());
  assert.equal(before.overDay, 0);
  assert.equal(before.overWeek, 1);
  const r = solve(p);
  assertValid(p, r);
  assert.equal(r.over, 0);
  assert.equal(r.moves, 1);
  assert.equal(r.assign.get('i4'), 5, 'the Friday item moves to the next Monday');
});

test('moveCost orders plans: over-limit, then moves, then distance, then later-first', () => {
  assert.equal(moveCost(4, 4), 0);
  assert.ok(moveCost(4, 5) < moveCost(4, 3), 'later wins a tie');
  assert.ok(moveCost(4, 3) < moveCost(4, 6), 'nearer beats later');
  assert.ok(2 * MOVE > MOVE + 2 * 10 + 1, 'one long move is cheaper than two short ones');
  assert.ok(OVER > 300 * (MOVE + 21), 'no number of moves is worth leaving a limit broken');
});

test('alternatives lists other days that keep the plan intact', () => {
  const p = problem([[2], [2], [2, [3, 4, 5]], [3], [3]]);
  const r = solve(p);
  assert.equal(r.assign.get('i2'), 4, 'day 3 is full, so day 4');
  assert.deepEqual(alternatives(p, r.assign, 'i2'), [5]);
});

test('matches exhaustive search on 2,000 random small boards', () => {
  const rand = rng(20261221);
  let needingMoves = 0;
  let unsolvable = 0;
  let chains = 0;
  let combos = 0;
  for (let k = 0; k < 2000; k++) {
    const p = randomProblem(rand);
    const r = solve(p);
    assertValid(p, r);
    const b = bruteForce(p);
    combos += b.visited;
    assert.equal(r.cost, b.cost, `board ${k}: solver cost ${r.cost} but the true optimum is ${b.cost}`);
    assert.equal(r.over, b.over);
    assert.equal(r.moves, b.moves);
    assert.equal(r.shift, b.shift);
    const g = greedy(p);
    assert.ok(r.cost <= g.cost, 'the exact plan is never worse than the baseline');
    if (r.moves > 0) needingMoves++;
    if (r.over > 0) unsolvable++;
    if (g.over > r.over) chains++;
  }
  // Make sure the random boards actually exercise the interesting cases.
  assert.ok(needingMoves > 600, `only ${needingMoves} boards needed moves`);
  assert.ok(unsolvable > 100, `only ${unsolvable} boards were unsolvable`);
  assert.ok(chains > 10, `only ${chains} boards needed a chain`);
  console.log(`      cross-check: 2000 boards, ${needingMoves} needed moves, ${unsolvable} had no full fix, ` +
    `${chains} beat the one-step baseline`);
});

function termProblem(rand, n, weeks) {
  const days = weeks * 5;
  const items = [];
  for (let i = 0; i < n; i++) {
    const orig = Math.floor(rand() * days);
    const cands = [orig];
    if (rand() > 0.15) {
      for (let d = orig + 1; d <= Math.min(days - 1, orig + 3); d++) if (rand() > 0.3) cands.push(d);
    }
    items.push({ id: 't' + i, orig, cands });
  }
  return { items, dayWeek: weeksOf(days), capDay: 2, capWeek: rand() < 0.5 ? Infinity : 6 };
}

test('term-sized boards: valid, never worse than the baseline, same answer every run', () => {
  const rand = rng(7);
  for (let k = 0; k < 200; k++) {
    const p = termProblem(rand, 30 + Math.floor(rand() * 40), 18);
    const r = solve(p);
    assertValid(p, r);
    const g = greedy(p);
    assert.ok(r.over <= g.over);
    assert.ok(r.cost <= g.cost);
    const again = solve(p);
    assert.deepEqual([...again.assign], [...r.assign], 'deterministic');
  }
});

test('the largest board allowed (300 assessments, 30 weeks) solves quickly', () => {
  const p = termProblem(rng(99), 300, 30);
  const r = solve(p);
  assertValid(p, r);
  assert.ok(r.stats.ms < 2000, `took ${r.stats.ms.toFixed(0)} ms`);
  assert.throws(() => solve({ ...p, items: [...p.items, { id: 'x', orig: 0, cands: [0] }] }), /Too many/);
});
