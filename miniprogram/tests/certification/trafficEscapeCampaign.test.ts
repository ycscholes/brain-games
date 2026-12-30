import { campaignPuzzles } from "../../src/pages/traffic-escape/campaign.generated";
import { analyzeTrafficEscapePuzzle } from "../../src/pages/traffic-escape/puzzleQuality";

describe("campaign shortest paths using the gameplay solver", () => {
  test.each(campaignPuzzles)("$id", (puzzle) => {
    const analysis = analyzeTrafficEscapePuzzle(puzzle);
    expect(analysis?.shortestMoveCount).toBe(puzzle.solutionMoves.length);
    expect(analysis?.optimalFirstMoveCount).toBeLessThanOrEqual(
      puzzle.solutionMoves.length > 8 ? 2 : 3,
    );
  });
});
