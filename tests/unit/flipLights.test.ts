import { flip, FLIP_LIGHTS_LEVELS, scoreRound } from "../../src/pages/flip-lights/gameLogic";

test("a corner press flips the corner and its two neighbors", () => {
  expect(flip(0, 2)).toBe(4 + 2 + 32);
});

test("the fixed boards have unique shortest solutions of one to nine presses", () => {
  const minimumByBoard = new Map<number, number>();
  for (let mask = 0; mask < 512; mask++) {
    let board = 0;
    let moves = 0;
    for (let cell = 0; cell < 9; cell++) {
      if (!(mask & (1 << cell))) continue;
      board = flip(board, cell);
      moves++;
    }
    minimumByBoard.set(board, Math.min(moves, minimumByBoard.get(board) ?? Infinity));
  }
  expect(minimumByBoard.size).toBe(512);
  expect(
    FLIP_LIGHTS_LEVELS.map(({ board, target }) => minimumByBoard.get(board) === target && target),
  ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("score reflects excess moves", () => {
  expect(scoreRound(9, 9)).toBe(50);
  expect(scoreRound(7, 5)).toBe(44);
  expect(scoreRound(99, 3)).toBe(10);
});
