import {
  missingOperand,
  generateMathProblem,
  MATH_STAGES,
} from "../../src/pages/mental-math/mathStages";
import { practiceAnswer } from "../../src/pages/digit-span/practice";
import {
  selectMemoryItem,
  withMemoryLures,
  createVisualOptions,
} from "../../src/pages/memory-challenge/gameLogic";
import {
  asPeakQuestion,
  createHeadCountQuestion,
  yardTrace,
} from "../../src/pages/head-count/gameLogic";
import { createBirdCountQuestion } from "../../src/pages/bird-count/gameLogic";
import { createHidatoPuzzle, hasUniqueHidatoSolution } from "../../src/pages/hidato/gameLogic";
import {
  hiddenDuringTracking,
  TRACKING_DURATION,
} from "../../src/pages/multiple-object-tracking/gameLogic";

test("missing operands restore the exact source expression in every stage", () => {
  for (const stage of MATH_STAGES)
    for (let i = 0; i < 50; i++) {
      const source = generateMathProblem(stage.id);
      const blank = missingOperand(source);
      expect(blank.question.replace("?", String(blank.answer))).toBe(
        source.question.replace("?", String(source.answer)),
      );
    }
  expect(
    missingOperand({ question: "(0 + 0) × 8 = ?", answer: 0, operation: "mixed" }, () => 0.99)
      .answer,
  ).toBe(0);
});
test("digit transformations preserve leading zeroes and duplicate digits", () => {
  expect(practiceAnswer("39500", "ordered")).toBe("00359");
  expect(practiceAnswer("39500", "reverse")).toBe("00593");
});
test("nearby lures keep exactly one correct answer and avoid recent repeats", () => {
  const pool = ["a", "b", "c", "d", "e"].map((id) => ({
    id,
    answerId: id,
    answerLabel: id,
    prompt: id,
  }));
  const history = pool.slice(0, 3);
  const item = selectMemoryItem("shape", pool, history);
  expect(["b", "c"]).not.toContain(item.id);
  const ids = withMemoryLures(createVisualOptions(pool[1], pool), pool[1], history).map(
    (o) => o.id,
  );
  expect(new Set(ids).size).toBe(4);
  expect(ids).toEqual(expect.arrayContaining(["a", "b", "c"]));
});
test("peak includes the starting count and intermediate counts, not just the final total", () => {
  const base = {
    ...createHeadCountQuestion("normal", 0),
    initialCount: 4,
    events: [
      { direction: "enter" as const, delta: 2, afterCount: 6 },
      { direction: "leave" as const, delta: 1, afterCount: 5 },
    ],
  };
  const q = asPeakQuestion(base);
  expect(q.answer).toBe(6);
  expect(q.options.filter((value) => value === 6)).toHaveLength(1);
  expect(yardTrace(q)).toBe("4 → 6 → 5");
  expect(asPeakQuestion({ ...base, initialCount: 6, events: base.events.slice(1) }).answer).toBe(6);
});
test("a lone pet still has different decoys", () => {
  const q = createBirdCountQuestion("normal", 0, ["cat"]);
  expect(q.pets.filter((p) => p.skin === "cat")).toHaveLength(q.answer);
});
test("global path validation rejects swapping blanks across two gaps", () => {
  const path = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [0, 2],
  ].map(([row, col], i) => ({ row, col, value: i + 1, id: String(i), given: i % 2 === 0 }));
  expect(hasUniqueHidatoSolution(path, [1, 3, 5])).toBe(true);
  path[4].col = 0;
  path[4].row = 2;
  expect(hasUniqueHidatoSolution(path, [1, 3, 5])).toBe(false);
});
for (const difficulty of ["normal", "hard"] as const) {
  test(difficulty + " puzzles have exactly one complete route", () => {
    for (let i = 0; i < 25; i++) {
      const puzzle = createHidatoPuzzle(difficulty);
      expect(hasUniqueHidatoSolution(puzzle.path, puzzle.givenValues)).toBe(true);
    }
  });
  test(difficulty + " tracking has predictable gaps and a visible finish", () => {
    for (const completed of [0, 4, 30]) {
      const visible = Array.from(
        { length: 101 },
        (_, i) =>
          !hiddenDuringTracking((TRACKING_DURATION[difficulty] * i) / 100, difficulty, completed),
      );
      expect(visible[0] && visible[100]).toBe(true);
      expect(visible.filter((v, i) => !v && visible[i - 1])).toHaveLength(
        difficulty === "hard" || completed >= 3 ? 2 : 1,
      );
    }
  });
}
