// Shared by the tests and the evaluation script.

/** Small deterministic random generator, so every run sees the same boards. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const weeksOf = (days) => Array.from({ length: days }, (_, d) => Math.floor(d / 5));

/** A random board small enough to solve by trying every combination. */
export function randomProblem(rand) {
  const days = 3 + Math.floor(rand() * 8); // 3..10 school days
  const n = 1 + Math.floor(rand() * 7); // 1..7 assessments
  const capDay = 1 + Math.floor(rand() * 2);
  const capWeek = rand() < 0.5 ? Infinity : 2 + Math.floor(rand() * 3);
  const items = [];
  for (let i = 0; i < n; i++) {
    // Skew original days towards the start so pile-ups are common.
    const orig = Math.floor(rand() * rand() * days);
    const cands = [orig];
    if (rand() > 0.2) {
      const back = Math.floor(rand() * 3);
      const fwd = Math.floor(rand() * 4);
      for (let d = Math.max(0, orig - back); d <= Math.min(days - 1, orig + fwd); d++) {
        if (d !== orig && rand() > 0.25) cands.push(d); // some days the class does not meet
      }
    }
    items.push({ id: 'r' + i, orig, cands });
  }
  return { items, dayWeek: weeksOf(days), capDay, capWeek };
}
