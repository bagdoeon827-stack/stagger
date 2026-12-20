// Written by `npm run evaluate` (tests/evaluate.mjs). Do not edit by hand.
// The simulated terms are synthetic; see the README for what that means.
export const EVIDENCE = {
  "generated": "2026-12-20",
  "crossCheck": {
    "boards": 2000,
    "mismatches": 0,
    "schedulesTried": 69965
  },
  "synthetic": {
    "label": "Two a day; dates may move up to 3 weekdays later",
    "terms": 2000,
    "meanAssessments": 32.1,
    "withPileUp": 1397,
    "pctWithPileUp": 69.9,
    "pctFullFix": 82.9,
    "medianMoves": 1,
    "p90Moves": 3,
    "maxMoves": 7,
    "pctGreedyFullFix": 80,
    "pctGreedyWorse": 3.3,
    "pctGreedyStuck": 3.3,
    "pctGreedyExtraMoves": 0,
    "msMedian": 0.16,
    "msP95": 0.27,
    "msMax": 2.55
  },
  "scenarios": [
    {
      "label": "Two a day; dates may move up to 3 weekdays later",
      "terms": 2000,
      "meanAssessments": 32.1,
      "withPileUp": 1397,
      "pctWithPileUp": 69.9,
      "pctFullFix": 82.9,
      "medianMoves": 1,
      "p90Moves": 3,
      "maxMoves": 7,
      "pctGreedyFullFix": 80,
      "pctGreedyWorse": 3.3,
      "pctGreedyStuck": 3.3,
      "pctGreedyExtraMoves": 0,
      "msMedian": 0.16,
      "msP95": 0.27,
      "msMax": 2.55
    },
    {
      "label": "Two a day; up to 3 weekdays later or earlier",
      "terms": 2000,
      "meanAssessments": 31.9,
      "withPileUp": 1426,
      "pctWithPileUp": 71.3,
      "pctFullFix": 97.1,
      "medianMoves": 1,
      "p90Moves": 3,
      "maxMoves": 6,
      "pctGreedyFullFix": 96.4,
      "pctGreedyWorse": 0.8,
      "pctGreedyStuck": 0.8,
      "pctGreedyExtraMoves": 0,
      "msMedian": 0.18,
      "msP95": 0.29,
      "msMax": 0.77
    },
    {
      "label": "Two a day and five a week; up to 3 weekdays later",
      "terms": 2000,
      "meanAssessments": 32.1,
      "withPileUp": 1705,
      "pctWithPileUp": 85.3,
      "pctFullFix": 32.4,
      "medianMoves": 1,
      "p90Moves": 3,
      "maxMoves": 7,
      "pctGreedyFullFix": 31.7,
      "pctGreedyWorse": 2.9,
      "pctGreedyStuck": 2.9,
      "pctGreedyExtraMoves": 0,
      "msMedian": 0.16,
      "msP95": 0.25,
      "msMax": 0.66
    }
  ]
};
