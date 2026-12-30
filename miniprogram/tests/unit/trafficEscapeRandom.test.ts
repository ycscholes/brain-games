import { profile } from "../../scripts/trafficCampaign";
import { campaignPuzzles } from "../../src/pages/traffic-escape/campaign.generated";
import { randomBoards } from "../../src/pages/traffic-escape/random.generated";
import { challengeRange, chooseBoard, randomPuzzle } from "../../src/pages/traffic-escape/random";
import {
  createSeededRandom,
  createTrafficEscapeState,
  applyTrafficEscapeMove,
  isTrafficEscapeSolved,
  scoreTrafficEscapeGame,
  trafficRewardScore,
} from "../../src/pages/traffic-escape/gameLogic";

test("all packed puzzles replay, exclude campaign lanes and mirrored variants", () => {
  const lanes = new Set(campaignPuzzles.map((p) => profile(p).lanes));
  const distances = new Set<number>();
  expect(randomBoards.length).toBeGreaterThanOrEqual(600);
  for (const i of randomBoards.keys()) {
    const p = randomPuzzle(i);
    const f = profile(p);
    expect(lanes.has(f.lanes)).toBe(false);
    lanes.add(f.lanes);
    distances.add(p.solutionMoves.length);
    if (p.solutionMoves.length <= 6) expect(f.path.slice(0, -1)).not.toContain("进");
    if (p.solutionMoves.length <= 9) expect(f.path).not.toContain("退");
    expect(p.vehicles.filter((v) => v.appearance === "sport").map((v) => v.id)).toEqual(["target"]);
    const end = p.solutionMoves.reduce((s, m) => {
      const next = applyTrafficEscapeMove(p, s, m);
      if (!next.moved) throw Error(p.id);
      return next.state;
    }, createTrafficEscapeState(p));
    expect(isTrafficEscapeSolved(p, end)).toBe(true);
  }
  expect(distances.size).toBe(24);
});

test("each progress band keeps a 30-board cooldown and varied solution families", () => {
  const rng = createSeededRandom(456);
  const recent: number[] = [];
  let avg = 0;
  for (const [start, end, low, high] of [
    [0, 10, 2, 4],
    [11, 20, 3, 6],
    [21, 30, 5, 9],
    [31, 40, 7, 12],
    [41, 50, 9, 16],
    [51, 59, 12, 20],
    [60, 60, 12, 25],
  ]) {
    expect(challengeRange(start)).toEqual([low, high]);
    expect(challengeRange(end)).toEqual([low, high]);
    const profiles: ReturnType<typeof profile>[] = [];
    let sum = 0;
    const buckets = [0, 0, 0];
    for (let n = 0; n < 500; n++) {
      const index = chooseBoard(start, recent, rng);
      expect(recent).not.toContain(index);
      recent.push(index);
      if (recent.length > 30) recent.shift();
      const p = randomPuzzle(index, rng);
      const f = profile(p);
      const steps = p.solutionMoves.length;
      expect(steps).toBeGreaterThanOrEqual(low);
      expect(steps).toBeLessThanOrEqual(high);
      const width = Math.round((high - low + 1) / 3);
      buckets[steps < low + width ? 0 : steps > high - width ? 2 : 1]++;
      expect(f.kind).not.toBe(profiles[n - 1]?.kind);
      profiles.push(f);
      if (n >= 4)
        expect(new Set(profiles.slice(-5).map((x) => x.kind)).size).toBeGreaterThanOrEqual(3);
      sum += steps;
    }
    expect(buckets[0]).toBeGreaterThan(60);
    expect(buckets[2]).toBeGreaterThan(60);
    expect(sum / 500).toBeGreaterThan(avg);
    avg = sum / 500;
    expect(buckets[1]).toBeGreaterThan(220);
  }
});

test("optimal solutions earn full efficiency at every length, hints and overtime reduce points", () => {
  for (const optimalMoves of [2, 6, 9, 10, 15, 22, 25]) {
    const difficulty = optimalMoves >= 10 ? "hard" : "normal";
    const params = {
      difficulty,
      optimalMoves,
      elapsedSeconds: 30 + 10 * optimalMoves,
      moveCount: optimalMoves,
      completed: true,
      hintCount: 0,
    } as const;
    const score = scoreTrafficEscapeGame(params);
    expect(score).toBe(difficulty === "hard" ? 50 : 34 + Math.min(6, optimalMoves));
    expect(scoreTrafficEscapeGame({ ...params, moveCount: optimalMoves + 1 })).toBe(score - 2);
    expect(scoreTrafficEscapeGame({ ...params, hintCount: 1 })).toBe(score - 4);
    expect(scoreTrafficEscapeGame({ ...params, elapsedSeconds: params.elapsedSeconds + 1 })).toBe(
      score - 3,
    );
    expect(scoreTrafficEscapeGame({ ...params, elapsedSeconds: params.elapsedSeconds * 2 })).toBe(
      score - 6,
    );
    expect(scoreTrafficEscapeGame({ ...params, completed: false })).toBe(0);
    expect(trafficRewardScore(score, difficulty)).toBeLessThanOrEqual(40);
  }
});

test("post-campaign rotations reach rare boards without frequent seven-step jumps", () => {
  const rng = createSeededRandom(774);
  const recent: number[] = [];
  const seen = new Set<number>();
  const available = randomBoards.filter((row) => row.split(":")[1].length >= 24).length;
  let previous = 0,
    jumps = 0;
  for (let i = 0; i < 5000; i++) {
    const index = chooseBoard(60, recent, rng);
    const distance = randomBoards[index].split(":")[1].length / 2;
    if (i && Math.abs(distance - previous) >= 7) jumps++;
    previous = distance;
    seen.add(index);
    recent.push(index);
    if (recent.length > 30) recent.shift();
  }
  expect(seen.size / available).toBeGreaterThan(0.95);
  expect(jumps).toBeLessThan(50);
});
