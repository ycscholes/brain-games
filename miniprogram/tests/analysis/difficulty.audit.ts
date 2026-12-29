// Opt-in, offline: node_modules/.bin/jest --runInBand --testRegex 'difficulty\.audit\.ts$'
import * as lights from "../../src/pages/flip-lights/gameLogic";
import * as traffic from "../../src/pages/traffic-escape/gameLogic";
import * as network from "../../src/pages/netwalk/gameLogic";
import * as loop from "../../src/pages/loop-line/gameLogic";
import * as camp from "../../src/pages/tents-camp/gameLogic";
import * as path from "../../src/pages/hidato/gameLogic";
import * as birds from "../../src/pages/bird-count/gameLogic";
import * as tracking from "../../src/pages/multiple-object-tracking/gameLogic";
import * as memory from "../../src/pages/memory-challenge/gameLogic";
import * as math from "../../src/pages/mental-math/mathStages";
import { chooseProblem, expressionKey } from "../../src/pages/mental-math/coach";
import * as cards from "../../src/pages/twenty-four/gameLogic";
import * as hands from "../../src/pages/rock-paper-scissors/gameLogic";
import * as stars from "../../src/pages/number-order/gameLogic";
import { practiceStart } from "../../src/pages/digit-span/practice";

const sample = <T>(size: number, draw: (index: number) => T) =>
  Array.from({ length: size }, (_, i) => draw(i));
function range(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return [sorted[0], sorted[Math.floor(sorted.length / 2)], sorted[sorted.length - 1]];
}
function repeats(keys: string[], window = 5) {
  return {
    total: keys.length,
    unique: new Set(keys).size,
    recent: keys.filter((k, i) => keys.slice(Math.max(0, i - window), i).includes(k)).length,
  };
}
const key = (values: unknown[]) =>
  values
    .map((v) => JSON.stringify(v))
    .sort()
    .join("|");
beforeEach(() => {
  jest.spyOn(Math, "random").mockImplementation(traffic.createSeededRandom(20261229));
});
afterEach(() => {
  jest.restoreAllMocks();
});

test("lights: all permanent levels", () => {
  for (const tier of lights.FLIP_LIGHTS_TIERS) {
    const levels = tier.levels;
    for (const l of levels)
      expect(lights.shortestSolution(l.board, l.columns)?.length).toBe(l.target);
    console.log(
      tier.label,
      repeats(levels.map((l) => l.board)),
      levels.map((l) => l.target).join(","),
    );
  }
});

for (const d of ["normal", "hard"] as const) {
  test(
    d + " boards",
    () => {
      const seed = traffic.createSeededRandom(20261229);
      const roads =
        d === "normal"
          ? sample(200, () => traffic.createTrafficEscapePuzzle(d, Math.floor(seed() * 2 ** 32)))
          : traffic.getTrafficEscapePuzzlePool(d);
      const fallback = new Set(
        traffic.getTrafficEscapePuzzlePool("normal").map(traffic.trafficLayoutKey),
      );
      const nets = sample(network.networkSize(d), (i) => network.createNetwalkPuzzle(d, i));
      const loops = sample(loop.loopSize(d), (i) => loop.createLoopLinePuzzle(d, i));
      const camps = camp.createTentsCampSession(
        d,
        sample(camp.campSize(d), (i) => i),
      );
      console.log(d, {
        roads: repeats(roads.map(traffic.trafficLayoutKey)),
        fallbackLayouts: roads.filter((p) => fallback.has(traffic.trafficLayoutKey(p))).length,
        moves: range(roads.map((p) => p.solutionMoves.length)),
        networks: repeats(
          nets.map((p) =>
            key(p.solutionTiles.map((t) => [t.row, t.col, t.isServer, [...t.connections].sort()])),
          ),
        ),
        rotations: range(nets.map((p) => p.minimumMoves)),
        loops: repeats(loops.map((p) => key(p.clues))),
        clues: range(loops.map((p) => p.clues.length)),
        edges: range(loops.map((p) => p.solutionEdges.length)),
        camps: repeats(camps.map((p) => key(p.trees) + JSON.stringify([p.rowCounts, p.colCounts]))),
        campLoad: [camps[0].tents.length, camps[0].timeLimitMs],
      });
      const puzzles = sample(200, () => path.createHidatoPuzzle(d));
      const branches = puzzles.map((p) => p.reasoning!.branches);
      console.log(
        d,
        "hidato",
        repeats(puzzles.map((p) => p.cells.map((c) => (c.given ? c.value : 0)).join(","))),
        range(branches),
        branches.filter((n) => n >= 7).length,
      );
      for (const p of puzzles)
        expect(
          path.hasUniqueHidatoSolution(
            p.path,
            p.cells.filter((c) => c.given).map((c) => c.value),
          ),
        ).toBe(true);
    },
    120000,
  );
  test(d + " load", () => {
    const sessions = sample(200, () => birds.createBirdCountSession(d));
    const count = tracking.INITIAL_TARGET_COUNT[d];
    const speed = tracking.BASE_SPEED + (d === "hard" ? tracking.HARD_SPEED_BONUS : 0);
    const boards = sample(200, () =>
      tracking.buildCircles(count, speed, tracking.getBoardSize(375)),
    );
    console.log(d, {
      density: [0, 7].map((i) =>
        range(sessions.map((s) => +((1000 * s[i].totalPets) / s[i].scrollMs).toFixed(2))),
      ),
      tracking: [count, boards[0].length, speed, tracking.TRACKING_DURATION[d]],
      layouts: repeats(
        boards.map((b) => key(b.map((c) => [Math.round(c.x), Math.round(c.y), c.isTarget]))),
      ),
      digits: [0, 6, 15].map((n) => practiceStart(d, n)),
      stars: [0, 7].map((i) => [
        stars.getNumberOrderSequenceLength(d, i),
        stars.getNumberOrderPlaybackInterval(d, i),
      ]),
    });
  });
}
test("math and memory", () => {
  for (const stage of math.MATH_STAGES) {
    const recent: string[] = [];
    const keys = sample(1000, () => {
      const p = chooseProblem(() => math.generateMathProblem(stage.id), recent);
      const k = expressionKey(p);
      recent.push(k);
      if (recent.length > 5) recent.shift();
      return k;
    });
    console.log(stage.id, repeats(keys));
  }
  const history: memory.MemoryChallengeItem[] = [];
  const answers = sample(5000, () => {
    const item = memory.selectMemoryItem("calculation", [], history);
    history.push(item);
    if (history.length > 5) history.shift();
    return item.answerId;
  });
  console.log("calculation", repeats(answers, 2));
});
test("timed 24 and hand streaks", () => {
  const keys = sample(1000, () =>
    cards
      .generateRound()
      .cards.map((c) => c.value)
      .sort((a, b) => a - b)
      .join(","),
  );
  const groups = [0, 0, 0, 0];
  for (const k of keys) {
    const tier = groups.findIndex(
      (_, i) => cards.solveTwentyFour(k.split(",").map(Number), i) !== null,
    );
    if (tier < 0) throw new Error(k);
    groups[tier]++;
  }
  console.log("24", repeats(keys, 4), groups);
  for (const mode of ["classic", "recall", "chain"] as const) {
    let last: hands.Challenge | undefined;
    const sequence = sample(9000, () => {
      last = hands.nextChallenge(mode, last);
      return hands.requiredHand(hands.referenceHand(last), last.goal);
    });
    console.log(
      mode,
      sequence.filter((v, i) => v === sequence[i - 1] && v === sequence[i - 2]).length,
      sequence.filter(
        (v, i) =>
          i >= 3 &&
          v === sequence[i - 2] &&
          v !== sequence[i - 1] &&
          sequence[i - 1] === sequence[i - 3],
      ).length,
    );
  }
}, 60000);
