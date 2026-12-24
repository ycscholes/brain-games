const mockLogin = jest.fn();
const mockRequest = jest.fn();
const mockCheck = jest.fn();
const mockSync = jest.fn();
const mockFlush = jest.fn();
const mockQueue = jest.fn();
jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: { login: mockLogin, request: mockRequest },
}));
jest.mock("../../src/config/backend", () => ({
  API_CONFIG: { apiBaseUrl: "https://example.test" },
}));
jest.mock("../../src/services/user-data/cloud/backendHttpClient", () => ({
  checkBackendLogin: mockCheck,
}));
jest.mock("../../src/services/user-data/local/cloudSyncMetaStore", () => ({
  readCloudSyncMeta: () => ({ openid: "owner", cloudEnabled: true, lastSyncStatus: "success" }),
}));
jest.mock("../../src/services/user-data/sync/userDataSyncService", () => ({
  initializeCloudSync: mockSync,
}));
jest.mock("../../src/services/playObservations", () => ({
  flushObservations: mockFlush,
  observationStatus: mockQueue,
}));

async function run() {
  const { runDiagnostics } = await import("../../src/services/connectionDiagnostics");
  const update = jest.fn();
  await runDiagnostics(update);
  return update.mock.calls.at(-1)[0];
}
beforeEach(() => {
  jest.resetAllMocks();
  mockRequest.mockResolvedValue({ statusCode: 200, data: { status: "ok" } });
  mockLogin.mockResolvedValue({ code: "secret-code" });
  mockCheck.mockResolvedValue("owner");
  mockSync.mockImplementation(async (report) => {
    report("read", "ok");
    report("write", "skipped");
  });
  mockQueue.mockReturnValue({ pending: 0 });
});
test("domain denial does not hide WeChat credential success or expose credentials", async () => {
  const err = { errMsg: "request:fail url not in domain list secret-code" };
  mockRequest.mockRejectedValue(err);
  mockCheck.mockRejectedValue(err);
  const rows = await run();
  expect(rows.health).toContain("合法域名");
  expect(rows.wechat).toBe("成功");
  expect(rows.login).toContain("合法域名");
  expect(rows.read).toContain("跳过");
  expect(JSON.stringify(rows)).not.toContain("secret-code");
  expect(mockSync).not.toHaveBeenCalled();
});
test("no credentials means no login even with working HTTPS", async () => {
  mockLogin.mockRejectedValue({ errMsg: "login:fail 41002" });
  expect(await run()).toMatchObject({ health: "成功", wechat: "缺少 AppID" });
  expect(mockCheck).not.toHaveBeenCalled();
});
test("no fake writes or synthetic plays for an empty queue", async () => {
  expect(await run()).toMatchObject({ read: "成功", write: "无需写入", stats: "没有待传对局" });
  expect(mockFlush).not.toHaveBeenCalled();
});
test("reports actual sync and pending queue drain", async () => {
  mockSync.mockImplementation(async (report) => {
    report("read", "ok");
    report("write", "ok");
  });
  mockQueue.mockReturnValueOnce({ pending: 2 });
  expect(await run()).toMatchObject({ write: "成功", stats: "成功 · 2 局" });
  expect(mockFlush).toHaveBeenCalledTimes(1);
});
