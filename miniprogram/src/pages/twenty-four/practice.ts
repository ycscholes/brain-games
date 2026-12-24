import groups from "./packs.json";
import { shuffle } from "../../utils/shuffle";
import { solveTwentyFour, type GeneratedRound } from "./gameLogic";

export const MASTERY_KEY = "twenty_four_independent_v1";
export const SOLVABLE_COUNT = 566;

// These ten hands have no solution using only integer intermediate results.
export const FRACTION_HANDS = [
  "1,3,4,6",
  "1,4,5,6",
  "1,5,5,5",
  "1,6,6,8",
  "2,4,10,10",
  "2,5,5,10",
  "2,7,7,10",
  "3,3,7,7",
  "3,3,8,8",
  "4,4,7,7",
];

export function handKey(round: GeneratedRound) {
  return round.cards
    .map((card) => card.value)
    .sort((a, b) => a - b)
    .join(",");
}

export function allHands() {
  const hands: string[] = [];
  for (let a = 1; a <= 10; a++)
    for (let b = a; b <= 10; b++)
      for (let c = b; c <= 10; c++)
        for (let d = c; d <= 10; d++) hands.push([a, b, c, d].join(","));
  return hands;
}

export function readMastery(raw: unknown) {
  return new Set<string>(Array.isArray(raw) ? raw.filter((key) => typeof key === "string") : []);
}

export const REVIEW_KEY = "twenty_four_review_v1";
export const packs = [...groups, FRACTION_HANDS];
export const packNames = ["加乘入门", "减法构造", "整除进阶", "分数难题"];
export function readPending(raw: unknown) {
  return [...readMastery(raw)].filter((key) => packs.some((pack) => pack.includes(key)));
}
export function drawPractice(
  mastered: Set<string>,
  fractions: boolean,
  recent: string[] = [],
  pool?: string[],
) {
  const hands = shuffle(pool?.length ? [...pool] : fractions ? [...FRACTION_HANDS] : packs.flat());
  // Keep skipped hands in rotation, but allow a second pass after the deck is complete.
  const rank = (key: string) => (recent.includes(key) ? 2 : 0) + Number(mastered.has(key));
  hands.sort((a, b) => rank(a) - rank(b));
  for (const key of hands) {
    const values = shuffle(key.split(",").map(Number));
    const tier = packs.findIndex((pack) => pack.includes(key));
    const solution = solveTwentyFour(values, tier);
    if (solution)
      return { cards: values.map((value) => ({ value, label: String(value) })), solution };
  }
  throw new Error("练习牌组缺少可解题");
}

export function firstStep(solution: string) {
  return solution.match(/\((\d+[+×÷-]\d+)\)/)?.[1];
}
