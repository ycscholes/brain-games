import {
  createSumpleteGridCells,
  cycleSumpleteCellState,
  evaluateSumpleteGrid,
  getSumpleteGridPuzzlePool,
  scoreSumpleteGrid,
} from "../../src/pages/sumplete-grid/gameLogic";

describe("sumplete-grid game logic", () => {
  test("hydrates row and column targets from kept cells", () => {
    const [puzzle] = getSumpleteGridPuzzlePool("normal");

    expect(puzzle.size).toBe(4);
    expect(puzzle.rowTargets).toEqual([14, 11, 9, 16]);
    expect(puzzle.colTargets).toEqual([14, 16, 10, 10]);
  });

  test("creates unknown cells and cycles through decisions", () => {
    const [puzzle] = getSumpleteGridPuzzlePool("normal");
    const cells = createSumpleteGridCells(puzzle);

    expect(cells).toHaveLength(16);
    expect(cells[0]).toEqual({ row: 0, col: 0, value: 8, state: "unknown" });
    expect(cycleSumpleteCellState("unknown")).toBe("kept");
    expect(cycleSumpleteCellState("kept")).toBe("removed");
    expect(cycleSumpleteCellState("removed")).toBe("unknown");
  });

  test("accepts the exact keep-remove solution", () => {
    const [puzzle] = getSumpleteGridPuzzlePool("normal");
    const cells = createSumpleteGridCells(puzzle).map((cell) => ({
      ...cell,
      state: puzzle.solution[cell.row][cell.col] ? "kept" as const : "removed" as const,
    }));

    expect(evaluateSumpleteGrid(puzzle, cells)).toEqual({
      complete: true,
      correct: true,
      rowSums: puzzle.rowTargets,
      colSums: puzzle.colTargets,
      wrongCellKeys: [],
    });
  });

  test("reports incomplete and wrong decisions", () => {
    const [puzzle] = getSumpleteGridPuzzlePool("normal");
    const incompleteCells = createSumpleteGridCells(puzzle);
    const wrongCells = incompleteCells.map((cell) => ({
      ...cell,
      state: "kept" as const,
    }));

    expect(evaluateSumpleteGrid(puzzle, incompleteCells).complete).toBe(false);
    expect(evaluateSumpleteGrid(puzzle, wrongCells)).toMatchObject({
      complete: true,
      correct: false,
    });
    expect(evaluateSumpleteGrid(puzzle, wrongCells).wrongCellKeys.length).toBeGreaterThan(0);
  });

  test("scores normal and hard solves inside the shared reward envelope", () => {
    expect(scoreSumpleteGrid({ difficulty: "normal", elapsedSeconds: 90, mistakes: 0 })).toBe(40);
    expect(scoreSumpleteGrid({ difficulty: "normal", elapsedSeconds: 260, mistakes: 3 })).toBe(16);
    expect(scoreSumpleteGrid({ difficulty: "hard", elapsedSeconds: 180, mistakes: 0 })).toBe(46);
    expect(scoreSumpleteGrid({ difficulty: "hard", elapsedSeconds: 500, mistakes: 20 })).toBe(8);
  });
});

test.each(["normal", "hard"] as const)("%s has 40 different boards with exactly one solution each", (difficulty) => {
  const pool = getSumpleteGridPuzzlePool(difficulty);
  expect(new Set(pool.map((puzzle) => JSON.stringify(puzzle.values))).size).toBe(40);
  for (const puzzle of pool) {
    const { size, values, rowTargets, colTargets } = puzzle;
    let solutions = 0;
    function visit(row: number, remaining: number[]) {
      if (row === size) {
        if (remaining.every((sum) => sum === 0)) solutions++;
        return;
      }
      for (let mask = 0; mask < 2 ** size; mask++) {
        const kept = values[row].map((n, col) => (mask & (1 << col) ? n : 0));
        if (kept.reduce((a, b) => a + b, 0) !== rowTargets[row]) continue;
        const next = remaining.map((sum, col) => sum - kept[col]);
        if (next.every((sum) => sum >= 0)) visit(row + 1, next);
      }
    }
    visit(0, colTargets);
    expect({ id: puzzle.id, solutions }).toEqual({ id: puzzle.id, solutions: 1 });
  }
});
