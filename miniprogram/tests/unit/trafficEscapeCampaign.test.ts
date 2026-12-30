import { getDependencyDepth } from "../../src/pages/traffic-escape/puzzleQuality";
import { campaignPuzzles as bank } from "../../src/pages/traffic-escape/campaign.generated";
import {
  applyTrafficEscapeMove,
  createTrafficEscapeState,
  isTrafficEscapeSolved,
} from "../../src/pages/traffic-escape/gameLogic";
import { chapterRanges, profile, createSampler } from "../../scripts/trafficCampaign";

test("campaign ramps monotonically and introduces target maneuvers in stages", () => {
  expect(bank).toHaveLength(60);
  bank.forEach((p, i) => {
    const [low, high, min, max] = chapterRanges[Math.floor(i / 10)];
    expect(p.id).toBe("traffic-campaign-" + (i + 1));
    expect(p.vehicles.length).toBeGreaterThanOrEqual(low);
    expect(p.vehicles.length).toBeLessThanOrEqual(high);
    expect(p.solutionMoves.length).toBeGreaterThanOrEqual(
      Math.max(min, bank[i - 1]?.solutionMoves.length ?? 0),
    );
    expect(p.solutionMoves.length).toBeLessThanOrEqual(max);
    if (i % 10 === 9) expect(p.solutionMoves).toHaveLength(max);
    if (i < 20) expect(profile(p).path.slice(0, -1)).not.toContain("进");
    if (i < 30) expect(profile(p).path).not.toContain("退");
  });
  expect(bank.slice(20, 30).some((p) => profile(p).kind === "分段前进")).toBe(true);
  expect(bank.slice(30, 40).some((p) => profile(p).kind === "红车后退")).toBe(true);
});
test("unique lanes including reflections, unique directions and varied five-level windows", () => {
  const all = bank.map(profile);
  expect(new Set(all.map((f) => f.lanes)).size).toBe(60);
  expect(new Set(all.map((f) => f.path)).size).toBe(60);
  all.forEach((f, i) => {
    expect(f.kind).not.toBe(all[i - 1]?.kind);
    expect(f.path.slice(-3)).not.toBe(all[i - 1]?.path.slice(-3));
    if (i >= 4)
      expect(new Set(all.slice(i - 4, i + 1).map((g) => g.kind)).size).toBeGreaterThanOrEqual(3);
  });
});
test("reference slides are legal and reach the exit on the last move", () => {
  for (const p of bank) {
    let state = createTrafficEscapeState(p);
    const cells = new Set<number>();
    for (const v of p.vehicles) {
      for (let k = 0; k < v.length; k++) {
        const r = v.row + (v.orientation === "vertical" ? k : 0),
          c = v.col + (v.orientation === "horizontal" ? k : 0);
        expect(r >= 0 && r < 6 && c >= 0 && c < 6 && !cells.has(6 * r + c)).toBe(true);
        cells.add(6 * r + c);
      }
    }
    for (const move of p.solutionMoves) {
      const next = applyTrafficEscapeMove(p, state, move);
      expect(next.moved).toBe(true);
      state = next.state;
    }
    expect(isTrafficEscapeSolved(p, state)).toBe(true);
  }
});

test("offline sampler reproduces the same boards and distances for a fixed seed", () => {
  const collect = () => {
    const sample = createSampler(7654);
    return Array.from({ length: 30 }, () => sample(7, 2, 6)).flat();
  };
  const candidates = collect();
  expect(candidates.length).toBeGreaterThan(0);
  expect(candidates).toEqual(collect());
  for (const { puzzle, steps, choices, optimal } of candidates) {
    expect(puzzle.solutionMoves.length).toBe(steps);
    expect(choices).toBeGreaterThanOrEqual(optimal);
    expect(optimal).toBeGreaterThan(0);
  }
});

test("chapter averages grow for dependency depth and repeated slides as well as distance", () => {
  const metrics = chapterRanges.map((_, i) => {
    const chapter = bank.slice(i * 10, i * 10 + 10);
    return chapter.reduce(
      (m, p) => ({
        depth: m.depth + getDependencyDepth(p, p.solutionMoves),
        repeats: m.repeats + profile(p).repeats,
        steps: m.steps + p.solutionMoves.length,
      }),
      { depth: 0, repeats: 0, steps: 0 },
    );
  });
  for (let i = 1; i < metrics.length; i++) {
    for (const key of ["steps", "depth", "repeats"] as const)
      expect(metrics[i][key]).toBeGreaterThan(metrics[i - 1][key]);
  }
});
