import { campaignPuzzles } from "../../src/pages/traffic-escape/campaign.generated";
import { randomBoards } from "../../src/pages/traffic-escape/random.generated";
import { randomPuzzle } from "../../src/pages/traffic-escape/random";
import {
  applyTrafficEscapeMove,
  createTrafficEscapeState,
  getTrafficEscapeLegalMoves,
  solveTrafficEscapePuzzleForHint,
  isTrafficEscapeSolved,
  createSeededRandom,
} from "../../src/pages/traffic-escape/gameLogic";

test("every opening drag matches stepwise collision checks and hints recover from an alternate opening", () => {
  const rng = createSeededRandom(904);
  for (const puzzle of [...campaignPuzzles, ...randomBoards.map((_, i) => randomPuzzle(i, rng))]) {
    const start = createTrafficEscapeState(puzzle);
    const legal = getTrafficEscapeLegalMoves(puzzle, start);
    const expected = [];
    for (const car of start.vehicles) {
      for (const sign of [-1, 1]) {
        for (let d = 1; d < puzzle.size; d++) {
          const move = { vehicleId: car.id, delta: sign * d };
          if (applyTrafficEscapeMove(puzzle, start, move).moved) expected.push(move);
        }
      }
    }
    expect(legal).toEqual(expected);
    const first = puzzle.solutionMoves[0];
    const alternate = legal.find((m) => m.vehicleId !== first.vehicleId || m.delta !== first.delta);
    const state = alternate ? applyTrafficEscapeMove(puzzle, start, alternate).state : start;
    const path = solveTrafficEscapePuzzleForHint(puzzle, state);
    if (!path) throw Error(puzzle.id);
    const end = path.reduce((s, m) => {
      const next = applyTrafficEscapeMove(puzzle, s, m);
      if (!next.moved) throw Error(puzzle.id);
      return next.state;
    }, state);
    expect(isTrafficEscapeSolved(puzzle, end)).toBe(true);
    expect(getTrafficEscapeLegalMoves(puzzle, end)).toEqual([]);
    expect(path.length).toBeLessThanOrEqual(puzzle.solutionMoves.length + 1);
  }
});
