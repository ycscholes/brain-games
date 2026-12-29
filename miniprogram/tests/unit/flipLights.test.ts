import {
  FLIP_LIGHTS_LEVELS,
  FLIP_LIGHTS_TIERS,
  flip,
  scoreRound,
  shortestSolution,
} from "../../src/pages/flip-lights/gameLogic";

test("a press in a ragged last row flips only real orthogonal neighbors", () => {
  expect(flip("0000000000", 3, 9)).toBe("0000001001");
  expect(flip("0000000000", 3, 8)).toBe("0000010110");
  expect(flip("0".repeat(38), 6, 37)).toBe(
    Array.from({ length: 38 }, (_, cell) => ([31, 36, 37].includes(cell) ? "1" : "0")).join(""),
  );
});

// The top row is the only free choice. For any top row, every light with
// a cell below it forces that next-row press, including in a partial row.
function fewestPresses(board: string, columns: number) {
  let minimum = Infinity;
  for (let top = 0; top < 2 ** columns; top++) {
    const presses = Array.from(board, (_, cell) => cell < columns && Boolean(top & (1 << cell)));
    for (let cell = 0; cell < board.length - columns; cell++) {
      const lit = Number(board[cell]);
      const own = Number(presses[cell]);
      const up = Number(presses[cell - columns] ?? false);
      const left = Number(cell % columns > 0 && presses[cell - 1]);
      const right = Number(cell % columns < columns - 1 && presses[cell + 1]);
      presses[cell + columns] = Boolean(lit ^ own ^ up ^ left ^ right);
    }
    const result = presses.reduce(
      (state, pressed, cell) => (pressed ? flip(state, columns, cell) : state),
      board,
    );
    if (!result.includes("1")) {
      minimum = Math.min(minimum, presses.filter(Boolean).length);
    }
  }
  return minimum;
}

test("three tiers each contain twenty fixed levels with square boards and optimal targets", () => {
  expect(FLIP_LIGHTS_TIERS.map((tier) => tier.levels.length)).toEqual([20, 20, 20]);
  expect(FLIP_LIGHTS_TIERS.flatMap((tier) => tier.levels)).toEqual(expect.arrayContaining(FLIP_LIGHTS_LEVELS));
  expect(FLIP_LIGHTS_LEVELS).toHaveLength(60);
  expect(new Set(FLIP_LIGHTS_LEVELS.map(({ board }) => board)).size).toBe(60);
  expect(FLIP_LIGHTS_TIERS.map(({ levels }) => levels.map(({ target }) => target))).toEqual([
    [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5,5,5,5,6,6,6,6,7,7],
    [3, 3, 4, 4, 5, 5, 5, 5, 6, 6, 6,6,6,6,6,7,7,7,7,7],
    [5, 6, 6, 7, 8, 8, 8, 8, 9, 9, 9,10,10,10,11,11,11,12,12,12],
  ]);
  FLIP_LIGHTS_LEVELS.forEach(({ id, board, columns, target }, index) => {
    expect(id % 100).toBe(index + 1);
    expect(columns).toBe(3 + Math.floor((index%30) / 10));
    expect(board).toHaveLength(columns ** 2);
    expect(fewestPresses(board, columns)).toBe(target);
  });
});

test("score reflects excess moves", () => {
  expect(scoreRound(9, 9)).toBe(50);
  expect(scoreRound(7, 5)).toBe(44);
  expect(scoreRound(99, 3)).toBe(10);
});

test("hints follow a shortest path even after a detour", () => {
  for (const { board, columns, target } of FLIP_LIGHTS_LEVELS) {
    const path = shortestSolution(board, columns)!;
    expect(path).toHaveLength(target);
    expect(path.reduce((state, cell) => flip(state, columns, cell), board)).toBe(
      "0".repeat(board.length),
    );
    const changed = flip(board, columns, columns + 1);
    expect(shortestSolution(changed, columns)).toHaveLength(fewestPresses(changed, columns));
  }
});
