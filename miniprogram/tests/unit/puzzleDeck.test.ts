import { drawDeck } from "../../src/utils/puzzleDeck";
import {
  campConflict,
  createTentsCampSession,
  scoreTentsCampPuzzle,
} from "../../src/pages/tents-camp/gameLogic";
import {
  canExtend,
  createLoopLineState,
  cycleLoopLineEdge,
  getLoopLineHint,
  getLoopLinePuzzlePool,
  getLoopLineBoardStatus,
} from "../../src/pages/loop-line/gameLogic";
import {
  createNetwalkPuzzle,
  createNetwalkState,
  getNetwalkHint,
  isNetwalkSolved,
  rotateNetwalkTile,
} from "../../src/pages/netwalk/gameLogic";
import {
  nextChallenge,
  referenceHand,
  requiredHand,
  type Challenge,
} from "../../src/pages/rock-paper-scissors/gameLogic";

test.each([1, 4])("draws complete cycles of 96, persisting batches of %i", (count) => {
  let saved: unknown = { order: [1, 1], cursor: -2 };
  let previous: number[] = [];
  for (let cycle = 0; cycle < 5; cycle++) {
    const all: number[] = [];
    while (all.length < 96) {
      const { draw, next } = drawDeck(96, count, saved);
      all.push(...draw);
      saved = JSON.parse(JSON.stringify(next));
    }
    expect(new Set(all).size).toBe(96);
    expect(all.slice(0, 48).some((i) => previous.slice(-24).includes(i))).toBe(false);
    previous = all;
  }
});

for (const difficulty of ["normal", "hard"] as const) {
  test(difficulty + " camp solutions satisfy pairing, quotas and separation", () => {
    const puzzles = createTentsCampSession(
      difficulty,
      Array.from({ length: 96 }, (_, i) => i),
    );
    expect(new Set(puzzles.map((p) => JSON.stringify(p.trees))).size).toBe(96);
    for (const puzzle of puzzles) {
      expect(campConflict(puzzle, puzzle.tents)).toBe("");
      expect(
        scoreTentsCampPuzzle({
          puzzle,
          selectedTents: puzzle.tents,
          answerMs: 5000,
          currentCombo: 0,
        }).correct,
      ).toBe(true);
    }
  });
  test(
    difficulty + " continuous paths can be completed from the middle in either direction",
    () => {
      const puzzles = getLoopLinePuzzlePool(difficulty);
      expect(puzzles).toHaveLength(96);
      for (const puzzle of puzzles) {
        const first = puzzle.solutionEdges[Math.floor(puzzle.solutionEdges.length / 2)];
        let state = cycleLoopLineEdge(createLoopLineState(), first);
        expect(canExtend(state, first)).toBe(false);
        for (let i = 1; i < puzzle.solutionEdges.length; i++) {
          const edge = getLoopLineHint(puzzle, state, true)!;
          state = cycleLoopLineEdge(state, edge);
        }
        expect(getLoopLineBoardStatus(puzzle, state).solved).toBe(true);
      }
    },
  );
  test(difficulty + " all network rotations resolve in the advertised number of steps", () => {
    const layouts = new Set();
    for (let i = 0; i < 96; i++) {
      const puzzle = createNetwalkPuzzle(difficulty, i);
      layouts.add(JSON.stringify(puzzle.solutionTiles.map((t) => t.connections)));
      let state = createNetwalkState(puzzle);
      for (let step = 0; step < puzzle.minimumMoves; step++) {
        state = rotateNetwalkTile(state, getNetwalkHint(puzzle, state)!.tileId);
      }
      expect(isNetwalkSolved(puzzle, state)).toBe(true);
    }
    expect(layouts.size).toBe(96);
  });
}
test("recall keeps the displayed hand, chain derives the unseen opponent, neither repeats the same prompt", () => {
  for (const variant of ["recall", "chain", "classic"] as const) {
    let last: Challenge | undefined;
    for (let i = 0; i < 100; i++) {
      const q = nextChallenge(variant, last);
      expect([q.shown, q.goal]).not.toEqual([last?.shown, last?.goal]);
      expect(referenceHand(q)).toBe(
        variant === "recall" && last
          ? last.shown
          : variant === "chain"
            ? requiredHand(q.shown, q.transform!)
            : q.shown,
      );
      last = q;
    }
  }
});

test("chain covers every two-stage instruction before repeating", () => {
  let question: Challenge | undefined;
  for (let cycle = 0; cycle < 8; cycle++) {
    const seen = new Set();
    for (let i = 0; i < 18; i++) {
      question = nextChallenge("chain", question);
      seen.add([question.shown, question.goal, question.transform].join("/"));
    }
    expect(seen.size).toBe(18);
  }
});
