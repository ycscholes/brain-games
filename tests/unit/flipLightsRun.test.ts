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
  abandonFlipLightsRun,
  createFlipLightsRun,
  pressFlipLightsSwitch,
  readFlipLightsCleared,
  readFlipLightsProgress,
  readFlipLightsRun,
} from "../../src/pages/flip-lights/run";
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
  expect(createFlipLightsRun(9)).not.toBeNull();
  expect(createFlipLightsRun(10)).toBeNull();
  const middle = createFlipLightsRun(11)!;
  expect(createFlipLightsRun(12)).toBeNull();
  expect(createFlipLightsRun(21)).not.toBeNull();
  expect(createFlipLightsRun(22)).toBeNull();

  let completed: ReturnType<typeof pressFlipLightsSwitch> = null;
  for (const cell of [2, 11, 17, 18, 1, 8, 5, 6, 14, 12, 16]) {
    completed = pressFlipLightsSwitch(middle.runId, cell);
  }
  expect(completed).toMatchObject({ status: "settled", result: { moves: 11, score: 50 } });
  expect(settleGame).toHaveBeenCalledWith(
    expect.objectContaining({ difficulty: "hard", mode: "cross-campaign" }),
  );
  expect(readFlipLightsProgress()).toEqual([8, 1, 0]);
  expect(createFlipLightsRun(12)).not.toBeNull();
  expect(createFlipLightsRun(13)).toBeNull();
});

test("the final level persists presses beyond index 31 and completes its tier", () => {
  mockStorage.set(FLIP_LIGHTS_CLEARED_KEY, [8, 3, 9]);
  const last = createFlipLightsRun(30)!;
  expect(pressFlipLightsSwitch(last.runId, 38)).toBeNull();

  let completed: ReturnType<typeof pressFlipLightsSwitch> = null;
  const solution = [
    18, 28, 4, 17, 37, 35, 5, 7, 27, 32, 23, 8, 11, 14, 6, 0, 19, 16, 26, 33, 24, 15, 12, 1, 22, 10,
    21, 9, 2, 13,
  ];
  for (const cell of solution) completed = pressFlipLightsSwitch(last.runId, cell);

  expect(completed).toMatchObject({ status: "settled", result: { moves: 30, score: 50 } });
  expect(readFlipLightsRun(last.runId)).toMatchObject({ status: "settled" });
  expect(readFlipLightsProgress()).toEqual([8, 3, 10]);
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
