import { dailyPlan, day, due, review } from "../../src/domain/training/plan";
import { collect, type Card } from "../../src/domain/training/notebook";
import type { TrainingRecord } from "../../src/domain/training/types";

const now = new Date(2026, 11, 31, 23, 59);
const card: Card = {
  gameId: "mental-math",
  prompt: "3 + 4",
  expected: "7",
  given: "8",
  count: 2,
  mastered: false,
};
const record: TrainingRecord = {
  id: "one",
  gameId: "mental-math",
  score: 3,
  awardedPoints: 3,
  playedAt: now.toISOString(),
  outcome: "completed",
};

test("local calendar intervals, early repeats, overdue review and graduation", () => {
  let c = review(card, true, now);
  expect(c.due).toBe("2027-01-01");
  expect(review(c, true, now)).toBe(c);
  expect(due(c, day(now, 2))).toBe(true);
  for (const [date, next] of [
    [2, 5],
    [5, 12],
    [12, 26],
  ]) {
    c = review(c, true, new Date(2027, 0, date));
    expect(c.due).toBe(day(now, next));
  }
  const final = review(c, true, new Date(2027, 0, 26));
  expect(final.mastered).toBe(true);
  expect(due(final, "2030-01-01")).toBe(false);
  expect(review(final, false, now)).toMatchObject({ stage: 0, mastered: false, due: day(now) });
});
test("new game errors restore a scheduled card", () => {
  const c = review(card, true, now);
  const result = collect({ cards: [c], runs: [] }, card.gameId, "two", [
    { prompt: card.prompt, given: "6", expected: "7" },
  ]);
  expect(due(result.cards[0], day(now))).toBe(true);
  expect(result.cards[0].count).toBe(3);
});
test("plan targets repeat errors and varies categories, including old books", () => {
  const plan = dailyPlan([], [card, { ...card, mastered: true }], now);
  expect(plan.ready).toBe(1);
  expect(plan.areas[0].focus).toMatchObject({ id: "mental-math", ready: 1 });
  expect(plan.areas[0]).toMatchObject({ id: "math", repeat: 1, open: 1 });
  expect(plan.picks[0].game.id).toBe("mental-math");
  expect(plan.picks[1].game.category).not.toBe("math");
  expect(dailyPlan([], [], now).picks).toHaveLength(3);
});
test("unavailable games do not generate review reminders or training picks", () => {
  const hidden: Card["gameId"][] = [
    "music-theory",
    "word-scramble",
    "pattern",
    "pattern-completion",
    "color-trap",
    "spatial-rotation",
    "sumplete-grid",
  ];
  const cards = hidden.map((gameId) => ({ ...card, gameId }));
  const plan = dailyPlan([], cards, now);
  expect(plan.ready).toBe(0);
  expect(dailyPlan([], [...cards, { ...card, gameId: "head-count" }], now).ready).toBe(1);
  expect(plan.areas.every((a) => !a.focus && a.id !== "language")).toBe(true);
  expect(plan.picks).toEqual(dailyPlan([], [], now).picks);
});
test("digits and stars count as one daily game but include both histories", () => {
  const plan = dailyPlan(
    [
      { ...record, gameId: "digit-span" },
      { ...record, gameId: "number-order" },
    ],
    [{ ...card, gameId: "number-order" }],
    now,
  );
  expect(plan.completed).toBe(1);
  expect(plan.areas[0]).toMatchObject({ sessions: 2, ready: 1, focus: { id: "digit-span" } });
  expect(plan.picks).toHaveLength(2);
  expect(plan.picks[0].game.id).not.toBe("digit-span");
});
test("distinct completed games only, excludes interrupted, future and expired sessions", () => {
  const plan = dailyPlan(
    [
      record,
      record,
      { ...record, gameId: "digit-span", outcome: "interrupted" },
      { ...record, playedAt: new Date(2026, 11, 17).toISOString() },
      { ...record, playedAt: new Date(2027, 0, 1).toISOString() },
    ],
    [],
    now,
  );
  expect(plan.completed).toBe(1);
  expect(plan.areas.find((a) => a.id === "math")?.sessions).toBe(2);
  expect(plan.picks).toHaveLength(2);
  expect(plan.picks[0].game.id).not.toBe("mental-math");
  expect(dailyPlan([record, { ...record, gameId: "digit-span" }], [], now).picks).toHaveLength(1);
});

test("three areas once each, including completed alternatives", () => {
  const games = dailyPlan([], [], now).picks.map((p) => p.game.category);
  expect(new Set(games)).toEqual(new Set(["math", "memory", "reasoning"]));
  const plan = dailyPlan(
    [
      record,
      { ...record, gameId: "twenty-four" },
      { ...record, gameId: "netwalk" },
      { ...record, gameId: "rock-paper-scissors" },
    ],
    [],
    now,
  );
  expect(plan.completed).toBe(3);
  expect(plan.picks).toHaveLength(0);
});
