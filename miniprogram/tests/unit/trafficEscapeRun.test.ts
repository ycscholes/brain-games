const mockStorage = new Map<string, string>();

jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    getStorageSync: jest.fn((key: string) => mockStorage.get(key) ?? ""),
    setStorageSync: jest.fn((key: string, value: string) => {
      mockStorage.set(key, value);
    }),
  },
}));

jest.mock("../../src/services/gameSettlementService", () => ({
  __esModule: true,
  settleGame: jest.fn(),
}));

import {
  startLevel, reviseRun, startRandom,
  readRouteProgress, markRoute, nextRouteIndex,
  abandonTrafficEscapeRun,
  createTrafficEscapeRun,
  readTrafficEscapeRun,
  settleTrafficEscapeCompletion,
  settleTrafficEscapeRun,
  updateTrafficEscapeRun,
} from "../../src/pages/traffic-escape/run";
import {readCampaign,saveCompletion} from "../../src/pages/traffic-escape/campaign";
import {applyTrafficEscapeMove} from "../../src/pages/traffic-escape/gameLogic";
import { settleGame } from "../../src/services/gameSettlementService";

const mockSettleGame = settleGame as jest.Mock;

describe("traffic escape run", () => {
  beforeEach(() => {
    mockStorage.clear();
    jest.clearAllMocks();
    mockSettleGame.mockReturnValue({ awardedPoints: 21, gauntletHandled: false, record: {} });
  });

  test("creates a restorable active puzzle run", () => {
    const run = createTrafficEscapeRun("normal", 17, 1_000);
    const restored = readTrafficEscapeRun(run.runId);

    expect(restored).toMatchObject({
      status: "active",
      payload: {
        difficulty: "normal",
        selectedVehicleId: "target",
        hintCount: 0,
        startedAt: 1_000,
      },
    });
    expect(restored?.payload.puzzle.id).toBe(run.payload.puzzle.id);
  });

  test("persists moves and settles its score snapshot once", () => {
    const run = createTrafficEscapeRun("hard", 29, 1_000);
    const updated = updateTrafficEscapeRun(run.runId, { hintCount: 2, selectedVehicleId: "vehicle-3" });

    expect(updated?.payload).toMatchObject({ hintCount: 2, selectedVehicleId: "vehicle-3" });
    expect(settleTrafficEscapeRun(run.runId, {
      score: 88,
      awardedPoints: 12,
      durationSeconds: 49,
      moveCount: 9,
      hintCount: 2,
      isNewBest: true,
    })).toMatchObject({ status: "settled", result: { score: 88, awardedPoints: 12 } });
    expect(settleTrafficEscapeRun(run.runId, {
      score: 99,
      awardedPoints: 15,
      durationSeconds: 42,
      moveCount: 8,
      hintCount: 1,
      isNewBest: true,
    })).toBeNull();
  });

  test("settles the game service once after the run becomes settled", () => {
    const run = createTrafficEscapeRun("normal", 31, 1_000);
    const settlementInput = {
      gameId: "traffic-escape" as const,
      score: 88,
      difficulty: "normal" as const,
      durationSeconds: 49,
      outcome: "completed" as const,
    };
    const result = {
      score: 88,
      awardedPoints: 0,
      durationSeconds: 49,
      moveCount: 9,
      hintCount: 2,
      isNewBest: true,
    };

    expect(settleTrafficEscapeCompletion(run.runId, result, settlementInput)).toMatchObject({
      settlement: { awardedPoints: 21 },
    });
    expect(settleTrafficEscapeCompletion(run.runId, { ...result, score: 99 }, { ...settlementInput, score: 99 })).toBeNull();
    expect(mockSettleGame).toHaveBeenCalledTimes(1);
    expect(readTrafficEscapeRun(run.runId)).toMatchObject({
      status: "settled",
      result: { score: 88, awardedPoints: 21 },
    });
  });

  test("abandons before recording one interrupted settlement and ignores a second interruption", () => {
    const run = createTrafficEscapeRun("hard", 37, 1_000);
    const settlementInput = {
      gameId: "traffic-escape" as const,
      score: 0,
      difficulty: "hard" as const,
      durationSeconds: 12,
      outcome: "interrupted" as const,
    };
    mockSettleGame.mockImplementation(() => {
      expect(readTrafficEscapeRun(run.runId)?.status).toBe("abandoned");
      return { awardedPoints: 0, gauntletHandled: false, record: {} };
    });

    expect(abandonTrafficEscapeRun(run.runId, settlementInput)).toMatchObject({
      awardedPoints: 0,
    });
    expect(abandonTrafficEscapeRun(run.runId, settlementInput)).toBeNull();
    expect(mockSettleGame).toHaveBeenCalledTimes(1);
    expect(mockSettleGame).toHaveBeenCalledWith(settlementInput);
    expect(readTrafficEscapeRun(run.runId)?.status).toBe("abandoned");
  });
});

test("hard routes cover the pool before revisiting assisted clears", () => {
  mockStorage.clear();
  const seen = new Set();
  for (let i=0;i<36;i++) {
    const {payload} = createTrafficEscapeRun("hard",nextRouteIndex());
    seen.add(payload.puzzle.id);
    payload.trafficState.moveCount = payload.puzzle.solutionMoves.length;
    payload.hintCount = i===4 ? 1 : 0;
    markRoute(payload);
    payload.hintCount = 1;
    markRoute(payload);
  }
  expect(seen.size).toBe(36);
  expect(readRouteProgress().filter(n => n===2)).toHaveLength(35);
  expect(nextRouteIndex()).toBe(4);
});

describe("fixed campaign", () => {
  beforeEach(() => {
    mockStorage.clear();
    mockSettleGame.mockReturnValue({ awardedPoints: 12, gauntletHandled: false });
  });
  test("only contiguous solved levels unlock, including the difficulty boundary and finale", () => {
    expect(startLevel(0)).toBeNull();
    expect(startLevel(61)).toBeNull();
    saveCompletion("traffic-campaign-2", 2, 5, 0);
    for (let n = 1; n <= 60; n++) {
      expect(readCampaign().current).toBe(n);
      expect(startLevel(n + 1)).toBeNull();
      const { payload, runId } = startLevel(n)!;
      expect(payload.difficulty).toBe(n <= 30 ? "normal" : "hard");
      expect(
        payload.puzzle.vehicles.filter((v) => v.appearance === "sport").map((v) => v.id),
      ).toEqual(["target"]);
      const trafficState = payload.puzzle.solutionMoves.reduce(
        (state, m) => applyTrafficEscapeMove(payload.puzzle, state, m).state,
        payload.trafficState,
      );
      updateTrafficEscapeRun(runId, { trafficState });
      const result = {
        score: 20,
        awardedPoints: 0,
        durationSeconds: 20,
        moveCount: trafficState.moveCount,
        hintCount: 0,
        isNewBest: false,
      };
      const input = {
        gameId: "traffic-escape" as const,
        difficulty: payload.difficulty,
        outcome: "completed" as const,
        score: 20,
        durationSeconds: 20,
      };
      expect(settleTrafficEscapeCompletion(runId, result, input)).not.toBeNull();
      expect(settleTrafficEscapeCompletion(runId, result, input)).toBeNull();
    }
    expect(readCampaign()).toMatchObject({ cleared: 60, perfect: 60, current: 60 });
  });
  test("records independent bests and never loses a star on replay", () => {
    const id = "traffic-campaign-1";
    saveCompletion(id, 2, 10, 1);
    expect(readCampaign().perfect).toBe(0);
    saveCompletion(id, 2, 12, 0);
    saveCompletion(id, 3, 8, 1);
    expect(readCampaign().records).toEqual([{ moves: 2, seconds: 8, perfect: true }]);
    expect(readCampaign().current).toBe(2);
  });
  test("undo and reset retain time and hint cost without unlocking", () => {
    const { payload, runId } = startLevel(1)!;
    const move = payload.puzzle.solutionMoves[0];
    const trafficState = applyTrafficEscapeMove(payload.puzzle, payload.trafficState, move).state;
    for (const reset of [false, true]) {
      updateTrafficEscapeRun(runId, { trafficState, hintCount: 1, history: [move] });
      expect(reviseRun(runId, reset)?.payload).toMatchObject({
        trafficState: payload.trafficState,
        hintCount: 1,
        history: [],
        startedAt: payload.startedAt,
      });
      expect(reviseRun(runId, false)).toBeNull();
    }
    expect(readCampaign().cleared).toBe(0);
  });
});

test("random progression, replay and rewards stay separate from campaign records", () => {
  mockStorage.clear();
  mockSettleGame.mockReturnValue({ awardedPoints: 60, gauntletHandled: false });
  const first = startRandom();
  expect(first.payload.difficulty).toBe("normal");
  for (let n = 1; n <= 60; n++) {
    const { puzzle } = startLevel(n)!.payload;
    saveCompletion(puzzle.id, puzzle.solutionMoves.length, 10, 0);
  }
  const before = readCampaign();
  const { runId, payload } = startRandom();
  expect(payload.difficulty).toBe("hard");
  expect(payload.puzzle.solutionMoves.length).toBeGreaterThanOrEqual(12);
  const trafficState = payload.puzzle.solutionMoves.reduce(
    (s, m) => applyTrafficEscapeMove(payload.puzzle, s, m).state,
    payload.trafficState,
  );
  updateTrafficEscapeRun(runId, { trafficState });
  const result = {
    score: 50,
    durationSeconds: 40,
    moveCount: trafficState.moveCount,
    awardedPoints: 0,
    isNewBest: true,
    hintCount: 0,
  };
  const input = {
    gameId: "traffic-escape" as const,
    outcome: "completed" as const,
    difficulty: "hard" as const,
    score: 50,
  };
  expect(settleTrafficEscapeCompletion(runId, result, input)?.run.result?.awardedPoints).toBe(60);
  expect(mockSettleGame).toHaveBeenLastCalledWith({ ...input, mode: "random", rewardScore: 40 });
  expect(settleTrafficEscapeCompletion(runId, result, input)).toBeNull();
  const replay = createTrafficEscapeRun("hard", undefined, undefined, payload.puzzle);
  expect(replay.payload.puzzle).toEqual(payload.puzzle);
  expect(startRandom().payload.puzzle.id).not.toBe(payload.puzzle.id);
  expect(mockStorage.get("traffic_random_recent_v1")).toHaveLength(3);
  expect(readCampaign()).toEqual(before);
});

test("interrupted campaigns identify the level without changing progress", () => {
  mockStorage.clear();
  const run = startLevel(1)!;
  abandonTrafficEscapeRun(run.runId, {
    gameId: "traffic-escape",
    score: 0,
    difficulty: "normal",
    outcome: "interrupted",
  });
  expect(mockSettleGame).toHaveBeenLastCalledWith(
    expect.objectContaining({ mode: "campaign:1", rewardScore: 0 }),
  );
  expect(readCampaign().cleared).toBe(0);
});
