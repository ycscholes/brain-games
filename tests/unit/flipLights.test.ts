import { flip, deal, scoreRound } from "../../src/pages/flip-lights/gameLogic";

test("crosses respect edges and all 512 switch subsets produce distinct boards", () => {
  expect(flip(0, 2)).toBe(4 + 2 + 32);
  const boards = new Set<number>();
  for (let mask = 0; mask < 512; mask++) {
    let board = 0;
    for (let i = 0; i < 9; i++) if (mask & (1 << i)) board = flip(board, i);
    boards.add(board);
  }
  expect(boards.size).toBe(512);
});

test.each([3, 5])("reverse deal has a %i press solution", target => {
  let board = deal(target, () => 0);
  for (let i = 0; i < target; i++) board = flip(board, i);
  expect(board).toBe(0);
});

test("score reflects excess moves", () => {
  expect(scoreRound(3, 3)).toBe(50);
  expect(scoreRound(7, 5)).toBe(44);
  expect(scoreRound(99, 3)).toBe(10);
});
