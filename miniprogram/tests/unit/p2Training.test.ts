import { practiceStart } from "../../src/pages/digit-span/practice";
import { createHidatoPuzzle, hasUniqueHidatoSolution } from "../../src/pages/hidato/gameLogic";
import {
  nextChallenge,
  referenceHand,
  requiredHand,
  type Challenge,
} from "../../src/pages/rock-paper-scissors/gameLogic";
import {
  trackingReplay,
  getBoardSize,
  buildCircles,
  advanceTracking,
} from "../../src/pages/multiple-object-tracking/gameLogic";
test("practice warms up one digit below best within limits", () => {
  expect(practiceStart("normal", 0)).toBe(3);
  expect(practiceStart("hard", NaN)).toBe(4);
  expect(practiceStart("hard", 8)).toBe(7);
  expect(practiceStart("normal", 50)).toBe(12);
});
test("replay supports arbitrary seeking without changing the original board", () => {
  const board = getBoardSize(375),
    circles = buildCircles(3, 2, board);
  const original = JSON.stringify(circles);
  const seek = trackingReplay(circles, board);
  for (const time of [0, 490, 501, 2300, 1780, 5200, 100, 6000])
    expect(seek(time)).toEqual(advanceTracking({ circles, steps: 0 }, board, time).circles);
  expect(JSON.stringify(circles)).toBe(original);
});
test("puzzle rating counts the actual ambiguous intervals of a globally unique path", () => {
  for (const level of ["normal", "hard"] as const)
    for (let i = 0; i < 20; i++) {
      const p = createHidatoPuzzle(level),
        metrics = { branches: 0, chains: 0 };
      expect(hasUniqueHidatoSolution(p.path, p.givenValues, metrics)).toBe(true);
      expect(p.reasoning).toEqual(metrics);
      expect(metrics.chains).toBe(
        p.givenValues.filter((n, j) => j > 0 && n - p.givenValues[j - 1] >= 3).length,
      );
    }
});
test("the pace optimizer uses actual answers even for transformed and remembered hands", () => {
  for (const variant of ["classic", "recall", "chain"] as const) {
    let last: Challenge | undefined;
    const answers: string[] = [];
    for (let i = 0; i < 54; i++) {
      const q: Challenge = nextChallenge(variant, last);
      answers.push(requiredHand(referenceHand(q), q.goal));
      expect(q.recentAnswers).toEqual(answers.slice(-5));
      last = q;
    }
  }
});

test("whole-deck scheduling limits runs and short cycles without making repeats impossible", () => {
  let seed = 42;
  const random = jest
    .spyOn(Math, "random")
    .mockImplementation(() => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
  try {
    for (const variant of ["classic", "recall", "chain"] as const) {
      let q: Challenge | undefined;
      const a: string[] = [];
      let triples = 0,
        pairs = 0,
        cycles = 0;
      for (let i = 0; i < 1800; i++) {
        q = nextChallenge(variant, q);
        a.push(requiredHand(referenceHand(q), q.goal));
        if (a[i] === a[i - 1]) pairs++;
        if (a[i] === a[i - 1] && a[i] === a[i - 2]) triples++;
        for (const n of [2, 3])
          if (i >= 2 * n - 1 && a.slice(i - n + 1).every((x, j) => x === a[i - 2 * n + 1 + j]))
            cycles++;
      }
      expect(pairs).toBeGreaterThan(100);
      expect(triples).toBeLessThan(variant === "chain" ? 5 : 25);
      expect(cycles).toBeLessThan(variant === "chain" ? 45 : 125);
    }
  } finally {
    random.mockRestore();
  }
});
