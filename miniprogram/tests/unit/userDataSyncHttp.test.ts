const mockCloudRepository = {
  ensureIdentity: jest.fn(),
  pullSnapshot: jest.fn(),
  pushSnapshot: jest.fn(),
};
const mockLocalRepository = {
  readCloudSyncMeta: jest.fn(),
  saveCloudSyncMeta: jest.fn(),
  hasMeaningfulLocalData: jest.fn(),
  buildSnapshot: jest.fn(),
  createSnapshotHashFromCloudSnapshot: jest.fn(),
  isLocalSnapshotNewer: jest.fn(),
  applySnapshot: jest.fn(),
};
const mockRegisterChangeHandler = jest.fn();
const mockEmitCloudSyncStatusChangedEvent = jest.fn();
const mockEmitUserDataChangedEvent = jest.fn();

jest.mock("../../src/services/user-data/cloud/userDataCloudRepository", () => ({
  userDataCloudRepository: mockCloudRepository,
}));
jest.mock("../../src/services/user-data/local/userDataLocalRepository", () => ({
  userDataLocalRepository: mockLocalRepository,
}));
jest.mock("../../src/services/user-data/local/changeNotifier", () => ({
  registerUserDataChangeHandler: mockRegisterChangeHandler,
}));
jest.mock("../../src/services/user-data/local/userDataEvents", () => ({
  emitCloudSyncStatusChangedEvent: mockEmitCloudSyncStatusChangedEvent,
  emitUserDataChangedEvent: mockEmitUserDataChangedEvent,
}));

describe("HTTP user data sync", () => {
  beforeEach(() => {
    jest.resetModules();
    Object.values(mockCloudRepository).forEach((mock) => mock.mockReset());
    Object.values(mockLocalRepository).forEach((mock) => mock.mockReset());
    mockRegisterChangeHandler.mockReset();
    mockEmitCloudSyncStatusChangedEvent.mockReset();
    mockEmitUserDataChangedEvent.mockReset();
    delete process.env.TARO_CLOUD_ENV_ID;
    process.env.TARO_API_BASE_URL = "http://127.0.0.1:8000";
    process.env.NODE_ENV = "test";
    mockLocalRepository.readCloudSyncMeta.mockReturnValue({
      openid: null,
      lastSyncedSnapshotHash: null,
    });
    mockCloudRepository.ensureIdentity.mockResolvedValue("user-1");
    mockCloudRepository.pullSnapshot.mockResolvedValue({
      openid: "user-1",
      updatedAt: "2026-10-07T00:00:00.000Z",
    });
    mockLocalRepository.hasMeaningfulLocalData.mockReturnValue(false);
    mockLocalRepository.createSnapshotHashFromCloudSnapshot.mockReturnValue("hash-1");
  });

  test("shows the platform domain error even if bootstrap disabled sync", async () => {
    mockCloudRepository.ensureIdentity.mockRejectedValue({
      errMsg: "request:fail url not in domain list",
    });
    const { initializeCloudSync, getCloudSyncStatusText } = await import(
      "../../src/services/user-data/sync/userDataSyncService"
    );
    await initializeCloudSync();
    const meta = mockLocalRepository.saveCloudSyncMeta.mock.calls[0][0];
    expect(getCloudSyncStatusText(meta)).toContain("微信未允许此服务器域名");
    expect(mockLocalRepository.applySnapshot).not.toHaveBeenCalled();
  });

  test("restores the authenticated HTTP snapshot without a CloudBase environment id", async () => {
    const { initializeCloudSync } = await import(
      "../../src/services/user-data/sync/userDataSyncService"
    );

    await initializeCloudSync();

    expect(mockCloudRepository.ensureIdentity).toHaveBeenCalledTimes(1);
    expect(mockCloudRepository.pullSnapshot).toHaveBeenCalledTimes(1);
    expect(mockLocalRepository.applySnapshot).toHaveBeenCalledWith({
      openid: "user-1",
      updatedAt: "2026-10-07T00:00:00.000Z",
    });
    expect(mockLocalRepository.saveCloudSyncMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        cloudEnabled: true,
        restoreAttempted: true,
        lastSyncStatus: "success",
      }),
    );
  });

  test("retries a failed login and rechecks local changes after pulling", async () => {
    mockCloudRepository.ensureIdentity.mockRejectedValueOnce(new Error("offline"));
    mockCloudRepository.pullSnapshot.mockImplementationOnce(async () => {
      mockLocalRepository.hasMeaningfulLocalData.mockReturnValue(true);
      return { updatedAt: "2026-10-07T00:00:00.000Z" };
    });
    mockLocalRepository.isLocalSnapshotNewer.mockReturnValue(true);
    const { initializeCloudSync } = await import(
      "../../src/services/user-data/sync/userDataSyncService"
    );
    await initializeCloudSync();
    await initializeCloudSync();
    expect(mockCloudRepository.ensureIdentity).toHaveBeenCalledTimes(2);
    expect(mockLocalRepository.isLocalSnapshotNewer).toHaveBeenCalled();
    expect(mockLocalRepository.applySnapshot).not.toHaveBeenCalled();
  });

  test("keeps local data intact when remote snapshot retrieval fails", async () => {
    mockLocalRepository.hasMeaningfulLocalData.mockReturnValue(true);
    mockCloudRepository.pullSnapshot.mockRejectedValue(new Error("API unavailable"));
    const { initializeCloudSync } = await import(
      "../../src/services/user-data/sync/userDataSyncService"
    );

    await initializeCloudSync();

    expect(mockLocalRepository.applySnapshot).not.toHaveBeenCalled();
    expect(mockLocalRepository.saveCloudSyncMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        cloudEnabled: false,
        lastSyncStatus: "error",
        lastSyncError: "API unavailable",
      }),
    );
  });
});
