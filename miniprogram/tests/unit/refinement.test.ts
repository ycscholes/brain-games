import { HOME_GAME_ITEMS, groupGames } from "../../src/config/gameCatalog";
import {
  createLoopLinePuzzle,
  toggleEdge,
  getLoopLineBoardStatus,
  createLoopLineState,
  loopLineEdgeKey,
} from "../../src/pages/loop-line/gameLogic";
import { packs, readPending, drawPractice, handKey } from "../../src/pages/twenty-four/practice";
import { skillOf, updateDrills, weakest } from "../../src/pages/mental-math/coach";
import {
  catsOnly,
  createHeadCountQuestion,
  peakSession,
} from "../../src/pages/head-count/gameLogic";
import { memoryError } from "../../src/pages/memory-challenge/gameLogic";
import {
  arrangeNetworks,
  branchCount,
  NETWALK_TEMPLATES,
  perfectBoards,
} from "../../src/pages/netwalk/gameLogic";
import { campReason } from "../../src/pages/tents-camp/gameLogic";
import { FLIP_LIGHTS_TIERS, getFlipLightsLevel } from "../../src/pages/flip-lights/gameLogic";

test("both home surfaces follow the curated sequence", () => {
  expect(groupGames(HOME_GAME_ITEMS, "").flatMap((g) => g.games)).toEqual(HOME_GAME_ITEMS);
});
test("free edges can switch tools or clear in one tap, disconnected cycles are flagged", () => {
  const p = createLoopLinePuzzle("normal", 0);
  const k = "horizontal:0:0";
  const marked = toggleEdge(createLoopLineState(), k, true);
  expect(marked.blockedEdges).toEqual([k]);
  const line = toggleEdge(marked, k, false);
  expect(line.blockedEdges).toEqual([]);
  expect(toggleEdge(line, k, false)).toEqual(createLoopLineState());
  const early = {
    selectedEdges: [k, "vertical:0:0", "horizontal:1:0", "vertical:0:1", "horizontal:3:3"],
    blockedEdges: [],
  };
  expect(getLoopLineBoardStatus(p, early).prematureLoop).toBe(true);
  expect(
    getLoopLineBoardStatus(p, { ...early, selectedEdges: p.solutionEdges.map(loopLineEdgeKey) })
      .prematureLoop,
  ).toBe(false);
});
test("packs partition the solvable hands and pending practice stays inside its pool", () => {
  expect(packs.map((p) => p.length)).toEqual([190, 315, 51, 10]);
  expect(new Set(packs.flat()).size).toBe(566);
  const key = packs[1][0];
  const list = readPending([key, key, "x"]);
  expect(list).toEqual([key]);
  expect(handKey(drawPractice(new Set(), false, [], list))).toBe(key);
});
test("math drills weight repeated mistakes over slow questions, then retire on success", () => {
  const p = { operation: "add" as const, question: "18 + 4 = ?", answer: 22 };
  const q = { operation: "subtract" as const, question: "103 - 16 = ?", answer: 87 };
  expect(skillOf(q)).toBe("退位减法");
  let list = updateDrills([], p, false, 300);
  list = updateDrills(list, p, false, 400);
  list = updateDrills(list, q, true, 6600);
  expect(list).toHaveLength(2);
  expect(weakest(list)).toBe("进位加法");
  expect(weakest(updateDrills(list, p, true, 500))).toBe("退位减法");
});
test("cat traffic ignores both dog groups and peaks include the starting count", () => {
  for (const difficulty of ["normal", "hard"] as const) {
    for (const q of peakSession(difficulty, "fast"))
      expect(q.answer).toBe(Math.max(q.initialCount, ...q.events.map((e) => e.afterCount)));
    for (let i = 0; i < 40; i++) {
      const q = catsOnly(createHeadCountQuestion(difficulty, i % 8));
      let cats = q.initialCount,
        dogs = 0;
      for (const event of q.events) {
        const delta = event.delta * (event.direction === "enter" ? 1 : -1);
        if (event.dog) dogs += delta;
        else cats += delta;
        expect(event.afterCount).toBe(cats);
        expect(dogs).toBeGreaterThanOrEqual(0);
      }
      expect(cats).toBe(q.answer);
      expect(q.options).toContain(cats + dogs);
      expect(new Set(q.options).size).toBe(4);
    }
  }
});
test("memory review distinguishes timing and distractors", () => {
  const history = ["a", "b", "c"].map((answerId) => ({ answerId }));
  expect(memoryError(history, "c", 1)).toContain("当前题");
  expect(memoryError(history, "a", 1)).toContain("前 2 题");
  expect(memoryError(history, "d", 1)).toContain("不在");
});
test("network blocks grow in junction count without losing layouts", () => {
  const templates = NETWALK_TEMPLATES.filter((t) => t.difficulty === "normal");
  const order = arrangeNetworks(
    templates.map((_, i) => i),
    "normal",
  );
  expect(new Set(order).size).toBe(96);
  order.forEach((id, i) => {
    if (i % 8)
      expect(branchCount(templates[id])).toBeGreaterThanOrEqual(
        branchCount(templates[order[i - 1]]),
      );
  });
  expect(perfectBoards([templates[0].id, templates[0].id, "invalid"]).size).toBe(1);
});
test("tree reasoning honors player exclusions without reading a solution", () => {
  const p = {
    id: "demo",
    size: 2,
    trees: [{ row: 0, col: 0 }],
    tents: [],
    rowCounts: [1, 0],
    colCounts: [0, 1],
    timeLimitMs: 1,
  };
  expect(campReason(p, [], [])).toContain("只剩一个");
  expect(campReason(p, [], ["demo/0:1"])).toContain("无处");
});
test("extended lights preserve every old id and unlock the new half in order", () => {
  FLIP_LIGHTS_TIERS.forEach((t, i) =>
    t.levels.forEach((l, j) => {
      expect(l.number).toBe(j + 1);
      const oldId = i * 10 + (j % 10) + 1 + (j >= 10 ? 30 : 0);
      const old = getFlipLightsLevel(oldId);
      expect(old).toMatchObject({ id: oldId, tierIndex: i, number: j + 1 });
      expect(l.id).toBe(old?.board === l.board ? oldId : oldId + 100);
      expect(getFlipLightsLevel(l.id)).toEqual(l);
    }),
  );
});

test("every hand has a hint compatible with its tier, and no simpler tier solves it", () => {
  const { solveTwentyFour } = require("../../src/pages/twenty-four/gameLogic");
  for (const [tier, group] of packs.entries())
    for (const key of group) {
      const values = key.split(",").map(Number);
      expect(solveTwentyFour(values, tier)).toBeTruthy();
      if (tier) expect(solveTwentyFour(values, tier - 1)).toBeNull();
    }
});
test("a focused draw can avoid swapped addends and favor carrying", () => {
  const { chooseProblem, expressionKey } = require("../../src/pages/mental-math/coach");
  const a = { operation: "add", question: "3 + 5 = ?", answer: 8 };
  const b = { ...a, question: "5 + 3 = ?" };
  const c = { ...a, question: "6 + 5 = ?", answer: 11 };
  const list = [b, a, c];
  expect(expressionKey(a)).toBe(expressionKey(b));
  expect(chooseProblem(() => list.shift() ?? a, [expressionKey(a)], "进位加法")).toEqual(c);
});
