import { randomPuzzle } from "../../src/pages/traffic-escape/random";
import { randomBoards } from "../../src/pages/traffic-escape/random.generated";
import {
  createTrafficEscapeState,
  solveTrafficEscapePuzzleForHint,
} from "../../src/pages/traffic-escape/gameLogic";

test("the gameplay BFS independently confirms every random board distance", () => {
  for (const i of randomBoards.keys()) {
    const puzzle = randomPuzzle(i);
    const route = solveTrafficEscapePuzzleForHint(puzzle, createTrafficEscapeState(puzzle));
    expect([puzzle.id, route?.length]).toEqual([puzzle.id, puzzle.solutionMoves.length]);
  }
});
