import {
  allHands,
  drawPractice,
  FRACTION_HANDS,
  firstStep,
  handKey,
  SOLVABLE_COUNT,
} from "../../src/pages/twenty-four/practice";
import {
  evaluateExpression,
  solveTwentyFour,
  type Token,
} from "../../src/pages/twenty-four/gameLogic";

test("the independent deck counts only solvable unordered hands", () => {
  const hands = allHands().filter((key) => solveTwentyFour(key.split(",").map(Number)));
  expect(new Set(hands).size).toBe(SOLVABLE_COUNT);
  for (const key of FRACTION_HANDS) expect(hands).toContain(key);
  const remaining = FRACTION_HANDS[0];
  const mastered = new Set(hands.filter((key) => key !== remaining));
  for (const fraction of [true, false]) {
    const round = drawPractice(mastered, fraction);
    expect(handKey(round)).toBe(remaining);
    expect(firstStep(round.solution)).toBeTruthy();
    expect(handKey(drawPractice(mastered, fraction, [remaining]))).not.toBe(remaining);
  }
});

test("a misplaced operator cannot make an invalid expression count", () => {
  const number: Token = { type: "number", value: 12, label: "12", cardIndex: 0 };
  expect(evaluateExpression([number, number, { type: "operator", value: "+" }])).toBeNull();
});
