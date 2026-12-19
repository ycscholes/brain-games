import { remainingSeconds, requiredHand } from "../../src/pages/rock-paper-scissors/gameLogic";

test("all nine prompts give the requested outcome from the player's perspective", () => {
  const targets = ["win", "draw", "lose"] as const;
  expect(targets.map(t => requiredHand("rock", t))).toEqual(["paper", "rock", "scissors"]);
  expect(targets.map(t => requiredHand("paper", t))).toEqual(["scissors", "paper", "rock"]);
  expect(targets.map(t => requiredHand("scissors", t))).toEqual(["rock", "scissors", "paper"]);
});

test("delayed ticks use the wall clock and expire exactly at the deadline", () => {
  expect(remainingSeconds(1000, 3, 500)).toBe(3);
  expect(remainingSeconds(1000, 3, 3700)).toBeCloseTo(0.3);
  expect(remainingSeconds(1000, 3, 4000)).toBe(0);
  expect(remainingSeconds(1000, 3, 9000)).toBe(0);
});
