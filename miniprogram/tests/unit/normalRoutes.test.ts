import { normalRoutes } from "../../src/pages/traffic-escape/normal.generated";
import {
  applyTrafficEscapeMove, createTrafficEscapeState, drawNormalRoute,
  isTrafficEscapeSolved, loadNormalRoute, trafficLayoutKey,
} from "../../src/pages/traffic-escape/gameLogic";

test("each ordinary layout is distinct and its precomputed route clears the exit", () => {
  const layouts = normalRoutes.map((_, index) => {
    const puzzle = loadNormalRoute(index, 1);
    let state = createTrafficEscapeState(puzzle);
    expect(state.vehicles).toHaveLength(8);
    expect(puzzle.solutionMoves.length).toBeGreaterThanOrEqual(3);
    expect(puzzle.solutionMoves.length).toBeLessThan(8);
    for (const move of puzzle.solutionMoves) {
      const result = applyTrafficEscapeMove(puzzle, state, move);
      expect(result.moved).toBe(true);
      state = result.state;
    }
    expect(isTrafficEscapeSolved(puzzle, state)).toBe(true);
    return trafficLayoutKey(puzzle);
  });
  expect(new Set(layouts).size).toBe(320);
});

test("ordinary draws skip the preceding five layouts even for identical seeds", () => {
  const keys: string[] = [];
  for (let i = 0; i < 640; i++) {
    const key = trafficLayoutKey(drawNormalRoute(17));
    expect(keys.slice(-5)).not.toContain(key);
    keys.push(key);
  }
  expect(new Set(keys.slice(0, 320)).size).toBe(320);
  expect(new Set(keys.slice(320)).size).toBe(320);
});
