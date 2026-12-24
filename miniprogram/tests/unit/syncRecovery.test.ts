const mockInit = jest.fn();
const mockFlush = jest.fn();
const mockStatus = jest.fn();
jest.mock("../../src/services/user-data/sync/userDataSyncService", () => ({
  initializeCloudSync: mockInit,
}));
jest.mock("../../src/services/user-data/local/cloudSyncMetaStore", () => ({
  readCloudSyncMeta: mockStatus,
}));
jest.mock("../../src/services/playObservations", () => ({
  flushObservations: mockFlush,
  observationStatus: () => ({ pending: 0 }),
}));
const previous = process.env.TARO_ENV;
beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  jest.clearAllMocks();
  process.env.TARO_ENV = "weapp";
  mockStatus.mockReturnValue({ lastSyncStatus: "error" });
});
afterEach(() => {
  jest.useRealTimers();
  if (previous === undefined) delete process.env.TARO_ENV;
  else process.env.TARO_ENV = previous;
});
test("coalesces concurrent reconnects and stops retries on recovery", async () => {
  const { reconnect } = await import("../../src/services/syncRecovery");
  await Promise.all([reconnect(), reconnect()]);
  expect(mockInit).toHaveBeenCalledTimes(1);
  mockStatus.mockReturnValue({ lastSyncStatus: "success" });
  await jest.advanceTimersByTimeAsync(90000);
  expect(mockFlush).toHaveBeenCalledTimes(2);
});
test("persistent failures have bounded retries", async () => {
  const { reconnect } = await import("../../src/services/syncRecovery");
  await reconnect();
  await jest.advanceTimersByTimeAsync(180000);
  expect(mockInit).toHaveBeenCalledTimes(4);
});
