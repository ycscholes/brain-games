const mockStorage = new Map<string, string | number>();

jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    getStorageSync: (key: string) => mockStorage.get(key) ?? "",
    setStorageSync: (key: string, value: string | number) => mockStorage.set(key, value),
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
  readFlipLightsRun,
} from "../../src/pages/flip-lights/run";
import { settleGame } from "../../src/services/gameSettlementService";

beforeEach(() => {
  mockStorage.clear();
  jest.clearAllMocks();
});

test("clearing a board unlocks exactly the next level and settles once", () => {
  expect(createFlipLightsRun(2)).toBeNull();
  const first = createFlipLightsRun(1)!;
  expect(pressFlipLightsSwitch(first.runId, 4)).toMatchObject({
    status: "settled",
    result: { moves: 1, score: 50, awardedPoints: 50 },
  });
  expect(pressFlipLightsSwitch(first.runId, 4)).toBeNull();
  abandonFlipLightsRun(first.runId);
  expect(settleGame).toHaveBeenCalledTimes(1);
  expect(settleGame).toHaveBeenCalledWith(
    expect.objectContaining({
      gameId: "flip-lights",
      difficulty: "normal",
      mode: "cross-3x3",
      score: 50,
      outcome: "completed",
    }),
  );

  expect(readFlipLightsCleared()).toBe(1);
  expect(createFlipLightsRun(2)).toMatchObject({ payload: { levelId: 2 } });
  expect(createFlipLightsRun(3)).toBeNull();
  const replay = createFlipLightsRun(1)!;
  expect(replay.payload.board).toBe(first.payload.board);
  pressFlipLightsSwitch(replay.runId, 4);
  expect(readFlipLightsCleared()).toBe(1);
});

test("persists active moves and records one zero-score interruption without unlocking", () => {
  const run = createFlipLightsRun(1)!;
  pressFlipLightsSwitch(run.runId, 0);
  expect(readFlipLightsRun(run.runId)).toMatchObject({ status: "active", payload: { moves: 1 } });
  abandonFlipLightsRun(run.runId);
  abandonFlipLightsRun(run.runId);

  expect(readFlipLightsRun(run.runId)?.status).toBe("abandoned");
  expect(pressFlipLightsSwitch(run.runId, 4)).toBeNull();
  expect(readFlipLightsCleared()).toBe(0);
  expect(settleGame).toHaveBeenCalledTimes(1);
  expect(settleGame).toHaveBeenCalledWith(
    expect.objectContaining({
      outcome: "interrupted",
      score: 0,
    }),
  );
});
