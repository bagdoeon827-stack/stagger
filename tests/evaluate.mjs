// Stagger — evaluation. Run with `npm run evaluate`.
//
// Two questions, answered with numbers:
//   1. Is the solver exact?  Compare it with exhaustive search.
//   2. Does exactness matter on term-sized boards?  Compare it with the
//      one-move-at-a-time baseline on simulated terms.
//
// The simulated terms are SYNTHETIC. They come from the generator below,
// whose settings were chosen by hand to look like a busy term; they are not
// school records. They say how the solver behaves, not how often real
// classes have pile-ups.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { solve, bruteForce, greedy } from '../src/solver.js';
import { buildCalendar, plan, sanitiseBoard, addDays } from '../src/model.js';
import { rng, randomProblem } from './helpers.js';

const TERMS = 2000;
const CROSS = 2000;

// ---------------------------------------------------------------- 1. exactness
function crossCheck() {
  const rand = rng(20261221);
  let mismatches = 0;
  let combos = 0;
  for (let k = 0; k < CROSS; k++) {
    const p = randomProblem(rand);
    const exact = bruteForce(p);
    combos += exact.visited;
    if (solve(p).cost !== exact.cost) mismatches++;
  }
  return { boards: CROSS, mismatches, schedulesTried: combos };
}

// ---------------------------------------------------------------- 2. simulated terms
// A 16-week term. Weeks 8 and 16 are exam weeks and take no assessments.
// Eight subjects; six meet on 3 or 4 weekdays, two on 1 or 2. Each teacher
// sets 3 to 5 assessments, never two in one week, and independently of the
// others. With probability CRUNCH an assessment lands in the fortnight
// before an exam week (teachers finishing units at the same time);
// otherwise in any teaching week. 15% of dates are fixed.
const CRUNCH = 0.45;
const FIXED = 0.15;
const START = '2027-03-01';

function makeTerm(rand, { back = 0, capWeek = 0 } = {}) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const teaching = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14];
  const crunch = [5, 6, 13, 14];
  const subjects = [];
  const items = [];
  for (let s = 0; s < 8; s++) {
    const count = s < 6 ? 3 + Math.floor(rand() * 2) : 1 + Math.floor(rand() * 2);
    const meets = [0, 1, 2, 3, 4].sort(() => rand() - 0.5).slice(0, count).sort();
    subjects.push({ code: 'S' + (s + 1), name: 'Subject ' + (s + 1), teacher: '', meets });
    const weeks = new Set();
    const n = 3 + Math.floor(rand() * 3);
    while (weeks.size < n) weeks.add(rand() < CRUNCH ? pick(crunch) : pick(teaching));
    for (const w of weeks) {
      items.push({ s, title: 'Assessment', date: addDays(START, w * 7 + pick(meets)), fixed: rand() < FIXED });
    }
  }
  return sanitiseBoard({
    name: 'Simulated term', start: START, end: addDays(START, 15 * 7 + 4),
    capDay: 2, capWeek, flex: 3, back,
    blocked: [
      { from: addDays(START, 49), to: addDays(START, 53), label: 'Exams' },
      { from: addDays(START, 105), to: addDays(START, 109), label: 'Exams' },
    ],
    subjects, items,
  });
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);

function scenario(label, opts, seed) {
  const rand = rng(seed);
  let items = 0;
  let piled = 0;
  let fullFix = 0;
  let greedyFull = 0;
  let greedyWorse = 0;
  let greedyStuck = 0;
  let greedyExtraMoves = 0;
  const moves = [];
  const times = [];
  for (let k = 0; k < TERMS; k++) {
    const board = makeTerm(rand, opts);
    const cal = buildCalendar(board);
    const p = plan(board, cal);
    items += board.items.length;
    times.push(p.stats.ms);
    if (p.before.over === 0) continue;
    piled++;
    const g = greedy(p.problem);
    if (p.after.over === 0) { fullFix++; moves.push(p.after.moves); }
    if (g.over === 0) greedyFull++;
    if (g.over > p.after.over) { greedyWorse++; greedyStuck++; } else if (g.moves > p.after.moves) { greedyWorse++; greedyExtraMoves++; }
    if (g.cost < p.after.cost) throw new Error('The baseline beat the exact solver: that must never happen.');
  }
  return {
    label, terms: TERMS,
    meanAssessments: Math.round((10 * items) / TERMS) / 10,
    withPileUp: piled, pctWithPileUp: pct(piled, TERMS),
    pctFullFix: pct(fullFix, piled),
    medianMoves: median(moves), p90Moves: quantile(moves, 0.9), maxMoves: Math.max(0, ...moves),
    pctGreedyFullFix: pct(greedyFull, piled),
    pctGreedyWorse: pct(greedyWorse, piled),
    pctGreedyStuck: pct(greedyStuck, piled),
    pctGreedyExtraMoves: pct(greedyExtraMoves, piled),
    msMedian: Math.round(100 * median(times)) / 100,
    msP95: Math.round(100 * quantile(times, 0.95)) / 100,
    msMax: Math.round(100 * Math.max(...times)) / 100,
  };
}

// Warm up the JIT so timings describe steady state.
{ const rand = rng(1); for (let i = 0; i < 200; i++) { const b = makeTerm(rand); plan(b, buildCalendar(b)); } }

const cross = crossCheck();
const scenarios = [
  scenario('Two a day; dates may move up to 3 weekdays later', {}, 11),
  scenario('Two a day; up to 3 weekdays later or earlier', { back: 3 }, 12),
  scenario('Two a day and five a week; up to 3 weekdays later', { capWeek: 5 }, 13),
];

console.log(`Exactness: ${cross.boards} random small boards, ${cross.schedulesTried.toLocaleString('en')} schedules tried by brute force, ${cross.mismatches} mismatches.`);
console.log('');
console.log(`Simulated terms (SYNTHETIC, ${TERMS} per scenario):`);
for (const s of scenarios) {
  console.log(`\n  ${s.label}`);
  console.log(`    assessments per term (mean)            ${s.meanAssessments}`);
  console.log(`    terms with something over the limit    ${s.withPileUp} (${s.pctWithPileUp}%)`);
  console.log(`    of those, fully fixable                ${s.pctFullFix}%`);
  console.log(`    date changes in a full fix             median ${s.medianMoves}, 90th pct ${s.p90Moves}, max ${s.maxMoves}`);
  console.log(`    baseline reaches a full fix            ${s.pctGreedyFullFix}%`);
  console.log(`    baseline worse than exact              ${s.pctGreedyWorse}%  (still over: ${s.pctGreedyStuck}%, extra moves: ${s.pctGreedyExtraMoves}%)`);
  console.log(`    solve time, ms                         median ${s.msMedian}, 95th pct ${s.msP95}, max ${s.msMax}`);
}

const evidence = {
  generated: new Date().toISOString().slice(0, 10),
  crossCheck: cross,
  synthetic: scenarios[0],
  scenarios,
};
const out = fileURLToPath(new URL('../src/evidence.js', import.meta.url));
writeFileSync(out,
  '// Written by `npm run evaluate` (tests/evaluate.mjs). Do not edit by hand.\n' +
  '// The simulated terms are synthetic; see the README for what that means.\n' +
  `export const EVIDENCE = ${JSON.stringify(evidence, null, 2)};\n`);
console.log(`\nWrote ${out}`);
