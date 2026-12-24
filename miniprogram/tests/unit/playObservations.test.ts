const mockStore = new Map<string, unknown>();
const mockSend = jest.fn();
jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    getStorageSync: (key: string) => mockStore.get(key),
    setStorageSync: (key: string, value: unknown) =>
      mockStore.set(key, JSON.parse(JSON.stringify(value))),
  },
}));
jest.mock("../../src/services/user-data/cloud/backendHttpClient", () => ({
  sendPlayBatch: (...args: unknown[]) => mockSend(...args),
}));
const env = process.env.TARO_ENV;
beforeEach(() => {
  jest.resetModules();
  mockStore.clear();
  mockSend.mockReset();
  process.env.TARO_ENV = "h5";
});
afterEach(() => {
  if (env === undefined) delete process.env.TARO_ENV;
  else process.env.TARO_ENV = env;
});
function services() {
  return {
    ...(require("../../src/services/playObservations") as typeof import("../../src/services/playObservations")),
    ...(require("../../src/utils/gameFlowSession") as typeof import("../../src/utils/gameFlowSession")),
  };
}
test("actual play, not navigation, counts once across refresh and settlement patches", () => {
  const s = services();
  const run = s.createGameRun("number-order", { answer: "never uploaded" });
  expect(mockStore.has(s.PLAY_LOG)).toBe(false);
  s.observeStart(run, false);
  s.observeStart(run, false);
  s.settleGameRun(run.gameId, run.runId, { correctQuestions: 3 });
  s.updateSettledGameRunResult(run.gameId, run.runId, { score: 90 });
  s.abandonGameRun(run.gameId, run.runId);
  const data = mockStore.get(s.PLAY_LOG);
  expect(data).toMatchObject({ rows: [{ state: "completed", game_id: "digit-span" }] });
  expect(JSON.stringify(data)).not.toContain("answer");
  expect(mockSend).not.toHaveBeenCalled();
});
test("exclude challenge legs, daily and missing runs, count explicit exits separately", () => {
  const s = services();
  const daily = s.createGameRun("flip-lights", { daily: { day: 1 } });
  s.observeStart(daily, false);
  s.observeEnd(daily, {});
  s.observeStart(s.createGameRun("digit-span", {}), true);
  s.observeStart(s.createGameRun("game-gauntlet", {}), false);
  const r = s.createGameRun("netwalk", {});
  s.observeStart(r, false);
  s.abandonGameRun(r.gameId, r.runId);
  expect(mockStore.get(s.PLAY_LOG)).toMatchObject({
    rows: [{ game_id: "netwalk", state: "exited" }],
  });
});
test("terminal losses reflect game mechanics and not reward points", () => {
  const { finishedState: f } = services();
  for (const id of [
    "digit-span",
    "rock-paper-scissors",
    "memory-challenge",
    "multiple-object-tracking",
  ])
    expect(f(id, {}, { score: 10 })).toBe("failed");
  for (const id of ["traffic-escape", "netwalk", "loop-line", "flip-lights", "hidato"])
    expect(f(id, {}, { score: 0 })).toBe("completed");
  expect(f("mental-math", { mode: "death" }, { correctCount: 12 })).toBe("failed");
  for (const [id, key] of Object.entries({
    "mental-math": "correctCount",
    "number-order": "correctQuestions",
    "bird-count": "correctCount",
    "tents-camp": "correctPuzzles",
    "twenty-four": "solvedCount",
  })) {
    expect(f(id, { mode: "timed" }, { [key]: 0 })).toBe("failed");
    expect(f(id, { mode: "timed" }, { [key]: 1 })).toBe("completed");
  }
});
function login(owner: string) {
  mockStore.set("cloud_sync_meta_v1", JSON.stringify({ openid: owner, cloudEnabled: true }));
}
test("offline loss retries only under original account", async () => {
  process.env.TARO_ENV = "weapp";
  const s = services();
  login("one");
  mockSend.mockRejectedValueOnce(new Error("offline"));
  const r = s.createGameRun("rock-paper-scissors", {});
  s.observeStart(r, false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  s.observeEnd(r, { score: 4 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  mockSend.mockResolvedValue(true);
  await s.flushObservations();
  expect(mockSend).toHaveBeenLastCalledWith("one", [expect.objectContaining({ state: "failed" })]);
  login("two");
  s.observeStart(s.createGameRun("netwalk", {}), false);
  expect(mockSend).toHaveBeenLastCalledWith("two", [
    expect.objectContaining({ game_id: "netwalk" }),
  ]);
});
test("settlement while start upload is pending cannot be erased by the earlier acknowledgement", async () => {
  process.env.TARO_ENV = "weapp";
  login("one");
  let release!: () => void;
  mockSend
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(true);
        }),
    )
    .mockResolvedValue(true);
  const s = services();
  const r = s.createGameRun("mental-math", { mode: "death" });
  s.observeStart(r, false);
  s.observeEnd(r, { correctCount: 1 });
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mockSend.mock.calls.map((call) => call[1][0].state)).toEqual(["active", "failed"]);
  await s.flushObservations();
  expect(mockSend).toHaveBeenCalledTimes(2);
});

test("reconnect shows pending, failed and acknowledged states without leaking another account", async () => {
  process.env.TARO_ENV = "weapp";
  const s = services();
  const run = s.createGameRun("mental-math", {});
  s.observeStart(run, false);
  s.observeEnd(run, { correctCount: 1 });
  expect(s.observationStatus().pending).toBe(1);
  login("one");
  mockSend.mockRejectedValueOnce(new Error("offline"));
  await s.flushObservations();
  expect(s.observationStatus()).toEqual({ pending: 1, result: expect.stringContaining("未确认") });
  mockSend.mockResolvedValueOnce(true);
  await s.flushObservations();
  expect(s.observationStatus()).toEqual({ pending: 0, result: expect.stringContaining("成功") });
  login("other");
  expect(s.observationStatus().result).toBe("暂无上报记录");
});
