const mockStorage = new Map<string, unknown>();

jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    getStorageSync: (key: string) => mockStorage.get(key) ?? "",
    setStorageSync: (key: string, value: unknown) => mockStorage.set(key, value),
  },
}));

jest.mock("../../src/services/gameSettlementService", () => ({
  settleGame: jest.fn(({ score }) => ({ awardedPoints: score })),
}));

import {
  createDailyLightsRun,
  readDailyBest,
  abandonFlipLightsRun,
  applyFlipLightsTool,
  createFlipLightsRun,
  getFlipLightsRunLevel,
  pressFlipLightsSwitch,
  readFlipLightsCleared,
  readBestMoves,
  readFlipLightsProgress,
  readFlipLightsRun,
} from "../../src/pages/flip-lights/run";
import { dailyLights, shortestSolution } from "../../src/pages/flip-lights/gameLogic";
import { settleGame } from "../../src/services/gameSettlementService";
import { createGameRun } from "../../src/utils/gameFlowSession";
import { FLIP_LIGHTS_CLEARED_KEY } from "../../src/utils/trainingStorage";

beforeEach(() => {
  mockStorage.clear();
  jest.clearAllMocks();
});

test("clearing a board unlocks exactly the next level and settles once", () => {
  expect(createFlipLightsRun(2)).toBeNull();
  const first = createFlipLightsRun(1)!;
  expect(pressFlipLightsSwitch(first.runId, 0)).toMatchObject({
    status: "settled",
    result: { moves: 1, score: 50, awardedPoints: 50 },
  });
  expect(pressFlipLightsSwitch(first.runId, 0)).toBeNull();
  abandonFlipLightsRun(first.runId);
  expect(settleGame).toHaveBeenCalledTimes(1);
  expect(settleGame).toHaveBeenCalledWith(
    expect.objectContaining({
      gameId: "flip-lights",
      difficulty: "normal",
      mode: "cross-campaign",
      score: 50,
      outcome: "completed",
    }),
  );

  expect(readFlipLightsCleared(0)).toBe(1);
  expect(createFlipLightsRun(2)).toMatchObject({ payload: { levelId: 2 } });
  expect(createFlipLightsRun(3)).toBeNull();
  const replay = createFlipLightsRun(1)!;
  expect(replay.payload.board).toBe(first.payload.board);
  pressFlipLightsSwitch(replay.runId, 0);
  expect(readFlipLightsCleared(0)).toBe(1);
});

test("tracks the fewest moves per current board and keeps it after slower replays", () => {
  for (const [moves, expected] of [[[4, 4, 0], 3], [[0], 1], [[4, 4, 0], 1]] as const) {
    const run = createFlipLightsRun(1)!;
    for (const cell of moves) pressFlipLightsSwitch(run.runId, cell);
    expect(readBestMoves()).toEqual({ 1: expected });
  }
});

test("persists active moves and records one zero-score interruption without unlocking", () => {
  const run = createFlipLightsRun(1)!;
  pressFlipLightsSwitch(run.runId, 4);
  expect(readFlipLightsRun(run.runId)).toMatchObject({ status: "active", payload: { moves: 1 } });
  abandonFlipLightsRun(run.runId);
  abandonFlipLightsRun(run.runId);

  expect(readFlipLightsRun(run.runId)?.status).toBe("abandoned");
  expect(pressFlipLightsSwitch(run.runId, 4)).toBeNull();
  expect(readFlipLightsCleared(0)).toBe(0);
  expect(settleGame).toHaveBeenCalledTimes(1);
  expect(settleGame).toHaveBeenCalledWith(
    expect.objectContaining({
      outcome: "interrupted",
      score: 0,
    }),
  );
});

test("tiers unlock independently and preserve legacy beginner progress", () => {
  mockStorage.set(FLIP_LIGHTS_CLEARED_KEY, 8);
  expect(readFlipLightsCleared(0)).toBe(8);
  expect(readFlipLightsCleared(1)).toBe(0);
  expect(getFlipLightsRunLevel(createFlipLightsRun(9)!.payload)).toMatchObject({
    columns: 3,
    target: 5,
  });
  expect(createFlipLightsRun(9)).not.toBeNull();
  expect(createFlipLightsRun(10)).toBeNull();
  const middle = createFlipLightsRun(11)!;
  expect(createFlipLightsRun(12)).toBeNull();
  expect(createFlipLightsRun(21)).not.toBeNull();
  expect(createFlipLightsRun(22)).toBeNull();

  let completed: ReturnType<typeof pressFlipLightsSwitch> = null;
  for (const cell of [0, 3, 7]) {
    completed = pressFlipLightsSwitch(middle.runId, cell);
  }
  expect(completed).toMatchObject({ status: "settled", result: { moves: 3, score: 50 } });
  expect(settleGame).toHaveBeenCalledWith(
    expect.objectContaining({ difficulty: "hard", mode: "cross-campaign" }),
  );
  expect(readFlipLightsProgress()).toEqual([8, 1, 0]);
  expect(createFlipLightsRun(12)).not.toBeNull();
  expect(createFlipLightsRun(13)).toBeNull();
});

test("the older 7×7 campaign keeps its target, large cell indices and tier progress", () => {
  mockStorage.set(FLIP_LIGHTS_CLEARED_KEY, [8, 3, 9]);
  const last = createGameRun("flip-lights", {
    levelId: 30,
    board: "1011110101000001000001010010000010000001110111010",
    moves: 0,
    startedAt: Date.now(),
  });
  expect(getFlipLightsRunLevel(readFlipLightsRun(last.runId)!.payload)).toMatchObject({
    columns: 7,
    target: 30,
  });
  expect(pressFlipLightsSwitch(last.runId, 49)).toBeNull();

  let completed: ReturnType<typeof pressFlipLightsSwitch> = null;
  const solution = [
    0, 1, 4, 5, 7, 11, 12, 13, 14, 16, 17, 18, 22, 24, 25, 27, 28, 29, 31, 32, 33, 34, 36, 38, 39,
    40, 41, 45, 46, 47,
  ];
  for (const cell of solution) completed = pressFlipLightsSwitch(last.runId, cell);

  expect(completed).toMatchObject({ status: "settled", result: { moves: 30, score: 50 } });
  expect(readFlipLightsRun(last.runId)).toMatchObject({ status: "settled" });
  expect(readFlipLightsProgress()).toEqual([8, 3, 10]);
  expect(readBestMoves()).toEqual({});
});

test("an existing numeric-board run continues with its original rules", () => {
  const legacy = createGameRun("flip-lights", {
    levelId: 1,
    board: 186,
    moves: 0,
    startedAt: Date.now(),
  });
  expect(readFlipLightsRun(legacy.runId)?.payload.board).toBe("010111010");
  expect(pressFlipLightsSwitch(legacy.runId, 0)?.status).toBe("active");
  expect(pressFlipLightsSwitch(legacy.runId, 0)?.status).toBe("active");
  expect(pressFlipLightsSwitch(legacy.runId, 4)).toMatchObject({
    status: "settled",
    result: { moves: 3, score: 44 },
  });
  expect(settleGame).toHaveBeenCalledWith(expect.objectContaining({ mode: "cross-3x3" }));
  expect(readFlipLightsCleared(0)).toBe(1);
  expect(readFlipLightsCleared(1)).toBe(0);
});

test("an existing campaign run keeps its partial row and settlement", () => {
  const saved = createGameRun("flip-lights", {
    levelId: 2,
    board: "1001100001",
    moves: 0,
    startedAt: Date.now(),
  });
  const run = readFlipLightsRun(saved.runId);
  expect(run?.status).toBe("active");
  expect(getFlipLightsRunLevel(run!.payload)).toMatchObject({ columns: 3, target: 2 });
  expect(pressFlipLightsSwitch(saved.runId, 9)?.status).toBe("active");
  expect(pressFlipLightsSwitch(saved.runId, 3)).toMatchObject({
    status: "settled",
    result: { moves: 2, score: 50 },
  });
  expect(readFlipLightsRun(saved.runId)?.status).toBe("settled");
  expect(settleGame).toHaveBeenCalledWith(expect.objectContaining({ mode: "cross-campaign" }));
  expect(readFlipLightsProgress()).toEqual([2, 0, 0]);
});

test("the new final level keeps its 5×5 layout and 12-move target after saving presses", () => {
  mockStorage.set(FLIP_LIGHTS_CLEARED_KEY, [8, 3, 9]);
  const last = createFlipLightsRun(30)!;
  expect(pressFlipLightsSwitch(last.runId, 25)).toBeNull();
  const solution = [4, 5, 7, 8, 10, 11, 16, 17, 21, 22, 23, 24];

  let completed: ReturnType<typeof pressFlipLightsSwitch> = null;
  for (const cell of solution) completed = pressFlipLightsSwitch(last.runId, cell);

  expect(completed).toMatchObject({ status: "settled", result: { moves: 12, score: 50 } });
  expect(getFlipLightsRunLevel(readFlipLightsRun(last.runId)!.payload)).toMatchObject({
    columns: 5,
    target: 12,
  });
  expect(readFlipLightsProgress()).toEqual([8, 3, 10]);
  expect(readBestMoves()).toEqual({ 30: 12 });
});

test("an older numeric level keeps its original target after saving presses", () => {
  const saved = createGameRun("flip-lights", {
    levelId: 2,
    board: 427,
    moves: 0,
    startedAt: Date.now(),
  });
  expect(pressFlipLightsSwitch(saved.runId, 4)?.status).toBe("active");
  expect(getFlipLightsRunLevel(readFlipLightsRun(saved.runId)!.payload)).toMatchObject({
    columns: 3,
    target: 2,
    mode: "cross-3x3",
  });
});

test("tools restore the board and step count without renewing a hint or settling twice", () => {
  const { runId, payload } = createFlipLightsRun(1)!;
  expect(applyFlipLightsTool(runId, "undo")).toBeNull();
  expect(applyFlipLightsTool(runId, "hint")?.payload.hint).toBe(0);
  pressFlipLightsSwitch(runId, 4);
  expect(applyFlipLightsTool(runId, "undo")?.payload).toMatchObject({ ...payload, hint: null });
  pressFlipLightsSwitch(runId, 8);
  pressFlipLightsSwitch(runId, 1);
  expect(applyFlipLightsTool(runId, "reset")?.payload).toMatchObject({ ...payload, hint: null });
  expect(applyFlipLightsTool(runId, "hint")).toBeNull();
  expect(settleGame).not.toHaveBeenCalled();
  pressFlipLightsSwitch(runId, 0);
  expect(readFlipLightsRun(runId)?.payload).toMatchObject({ board: "000000000", moves: 1 });
  expect(applyFlipLightsTool(runId, "undo")).toBeNull();
  expect(applyFlipLightsTool(runId, "reset")).toBeNull();
  expect(settleGame).toHaveBeenCalledTimes(1);
});

test("daily boards are deterministic, solvable and have verified targets", () => {
  for (let tier = 0; tier < 3; tier++) {
    const boards = new Set();
    for (let day=20000; day<20031; day++) {
      const daily = dailyLights(tier,day);
      expect(dailyLights(tier,day)).toEqual(daily);
      expect(shortestSolution(daily.board, tier+3)?.length).toBe(daily.target);
      expect(daily.target).toBeGreaterThanOrEqual([3,5,8][tier]);
      boards.add(daily.board);
    }
    expect(boards.size).toBeGreaterThan(25);
  }
});

test("daily play has its own reset and best, without campaign progress or points", () => {
  for (let tier=0;tier<3;tier++) {
    const {runId,payload} = createDailyLightsRun(tier);
    pressFlipLightsSwitch(runId,0);
    expect(applyFlipLightsTool(runId,"reset")?.payload.board).toBe(payload.board);
    const path = shortestSolution(payload.board,tier+3)!;
    for (const cell of path) pressFlipLightsSwitch(runId,cell);
    expect(readDailyBest(tier)).toBe(path.length);
    expect(readFlipLightsRun(runId)?.result?.awardedPoints).toBe(0);
  }
  abandonFlipLightsRun(createDailyLightsRun(0).runId);
  expect(readFlipLightsProgress()).toEqual([0,0,0]);
  expect(readBestMoves()).toEqual({});
  expect(settleGame).not.toHaveBeenCalled();
});
