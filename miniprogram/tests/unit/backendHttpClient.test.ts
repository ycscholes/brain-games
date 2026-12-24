const mockStorage = new Map<string, string>();
const mockLogin = jest.fn();
const mockRequest = jest.fn();
const mockUploadFile = jest.fn();
const mockRemoveStorageSync = jest.fn((key: string) => mockStorage.delete(key));
const mockSetStorageSync = jest.fn((key: string, value: string) => mockStorage.set(key, value));

jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    getStorageSync: jest.fn((key: string) => mockStorage.get(key) ?? ""),
    setStorageSync: mockSetStorageSync,
    removeStorageSync: mockRemoveStorageSync,
    login: mockLogin,
    request: mockRequest,
    uploadFile: mockUploadFile,
  },
}));

const API_BASE_URL = "http://127.0.0.1:8000";

describe("backend HTTP client", () => {
  beforeEach(() => {
    jest.resetModules();
    mockStorage.clear();
    mockLogin.mockReset();
    mockRequest.mockReset();
    mockUploadFile.mockReset();
    mockRemoveStorageSync.mockReset();
    mockRemoveStorageSync.mockImplementation((key: string) => mockStorage.delete(key));
    mockSetStorageSync.mockReset();
    mockSetStorageSync.mockImplementation((key: string, value: string) =>
      mockStorage.set(key, value),
    );
    process.env.NODE_ENV = "test";
    process.env.TARO_API_BASE_URL = API_BASE_URL;
    process.env.TARO_ASSET_BASE_URL = "http://127.0.0.1:8000";
    process.env.TARO_DEV_IDENTITY = "";
  });

  test("diagnostics never replace a different account's cached credentials", async () => {
    const { checkBackendLogin } = await import("../../src/services/user-data/cloud/backendHttpClient");
    mockRequest.mockResolvedValue({
      statusCode: 200,
      data: { openid: "other", accessToken: "new-session", expiresIn: 600 },
    });
    await expect(checkBackendLogin("code", "owner")).rejects.toThrow("owner mismatch");
    expect(mockSetStorageSync).not.toHaveBeenCalled();
    await expect(checkBackendLogin("next-code", "other")).resolves.toBe("other");
    expect(mockSetStorageSync).toHaveBeenCalledTimes(1);
  });

  test("only sends play observations with a matching cached WeChat session", async () => {
    const target = process.env.TARO_ENV;
    try {
      process.env.TARO_ENV = "weapp";
      const { sendPlayBatch, callLoginFunction } = await import(
        "../../src/services/user-data/cloud/backendHttpClient"
      );
      const rows = [{ run_id: "run_abcd", state: "active", game_id: "netwalk", started_ms: 123 }];
      expect(await sendPlayBatch("one", rows)).toBe(false);
      expect(mockLogin).not.toHaveBeenCalled();
      mockLogin.mockResolvedValue({ code: "wx-code" });
      mockRequest.mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "one", accessToken: "access-1", expiresIn: 3600 },
      });
      await callLoginFunction();
      expect(await sendPlayBatch("two", rows)).toBe(false);
      mockRequest.mockResolvedValueOnce({ statusCode: 200, data: { accepted: 1 } });
      expect(await sendPlayBatch("one", rows)).toBe(true);
      expect(mockRequest).toHaveBeenCalledTimes(2);
      expect(mockRequest).toHaveBeenLastCalledWith(
        expect.objectContaining({
          method: "POST",
          url: API_BASE_URL + "/api/play-observations",
          data: rows,
          header: expect.objectContaining({ Authorization: "Bearer access-1" }),
        }),
      );
      process.env.TARO_ENV = "h5";
      expect(await sendPlayBatch("one", rows)).toBe(false);
    } finally {
      if (target === undefined) delete process.env.TARO_ENV;
      else process.env.TARO_ENV = target;
    }
  });

  test("uses Taro login and HTTP endpoints without requiring wx.cloud", async () => {
    mockLogin.mockResolvedValue({ code: "wx-code" });
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { snapshot: { openid: "user-1", trainingRecords: [] } },
      });
    const { callGetUserDataFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(callGetUserDataFunction()).resolves.toEqual({
      snapshot: { openid: "user-1", trainingRecords: [] },
    });

    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockRequest).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        url: `${API_BASE_URL}/api/auth/login`,
        method: "POST",
        data: { code: "wx-code" },
      }),
    );
    expect(mockRequest).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        url: `${API_BASE_URL}/api/user-data`,
        method: "GET",
        header: expect.objectContaining({ Authorization: "Bearer access-1" }),
      }),
    );
  });

  test("refreshes an expired access token once after HTTP 401", async () => {
    mockLogin
      .mockResolvedValueOnce({ code: "wx-code-1" })
      .mockResolvedValueOnce({ code: "wx-code-2" });
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({ statusCode: 401, data: { detail: "expired" } })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-2", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({ statusCode: 200, data: { snapshot: null } });
    const { callGetUserDataFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(callGetUserDataFunction()).resolves.toEqual({ snapshot: null });

    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockRequest).toHaveBeenCalledTimes(4);
    expect(mockRequest.mock.calls[3][0].header.Authorization).toBe("Bearer access-2");
  });

  test("replaces a stored session with a non-finite expiry deadline", async () => {
    mockLogin
      .mockResolvedValueOnce({ code: "wx-code-1" })
      .mockResolvedValueOnce({ code: "wx-code-2" });
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-2", expiresIn: 3600 },
      });
    const { callLoginFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );
    await callLoginFunction();
    const sessionKey = mockSetStorageSync.mock.calls[0][0];
    mockStorage.set(sessionKey, '{"openid":"user-1","accessToken":"access-1","expiresAt":1e400}');

    await callLoginFunction();

    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  test("uploads the selected file as authenticated multipart data tied to its job", async () => {
    mockLogin.mockResolvedValue({ code: "wx-code" });
    mockRequest.mockResolvedValue({
      statusCode: 200,
      data: { openid: "user-1", accessToken: "access-1", expiresIn: 3600 },
    });
    mockUploadFile.mockResolvedValue({
      statusCode: 200,
      data: JSON.stringify({ fileID: "stored-file-1" }),
    });
    const { uploadBackendFile } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(uploadBackendFile("/tmp/pet.jpg", "job-1")).resolves.toEqual({
      fileID: "stored-file-1",
    });

    expect(mockUploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${API_BASE_URL}/api/files/upload`,
        filePath: "/tmp/pet.jpg",
        name: "file",
        formData: { jobId: "job-1" },
        header: { Authorization: "Bearer access-1" },
      }),
    );
  });

  test("refreshes an expired token once for multipart upload", async () => {
    mockLogin
      .mockResolvedValueOnce({ code: "wx-code-1" })
      .mockResolvedValueOnce({ code: "wx-code-2" });
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-2", expiresIn: 3600 },
      });
    mockUploadFile
      .mockResolvedValueOnce({ statusCode: 401, data: JSON.stringify({ detail: "expired" }) })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: JSON.stringify({ fileID: "stored-file-1" }),
      });
    const { uploadBackendFile } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(uploadBackendFile("/tmp/pet.jpg", "job-1")).resolves.toEqual({
      fileID: "stored-file-1",
    });

    expect(mockUploadFile).toHaveBeenCalledTimes(2);
    expect(mockUploadFile.mock.calls.map((call) => call[0].header.Authorization)).toEqual([
      "Bearer access-1",
      "Bearer access-2",
    ]);
  });

  test("does not retry authentication indefinitely when a refreshed token is rejected", async () => {
    mockLogin
      .mockResolvedValueOnce({ code: "wx-code-1" })
      .mockResolvedValueOnce({ code: "wx-code-2" });
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({ statusCode: 401, data: { detail: "expired" } })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "access-2", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({ statusCode: 401, data: { detail: "still invalid" } });
    const { callGetUserDataFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(callGetUserDataFunction()).rejects.toThrow("still invalid");
    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockRequest).toHaveBeenCalledTimes(4);
  });

  test("does not reuse a stored identity or token after the API base changes", async () => {
    mockLogin
      .mockResolvedValueOnce({ code: "wx-code-1" })
      .mockResolvedValueOnce({ code: "wx-code-2" });
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "token-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-2", accessToken: "token-2", expiresIn: 3600 },
      });
    const { callLoginFunction: firstLogin } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );
    await expect(firstLogin()).resolves.toEqual({ openid: "user-1" });

    process.env.TARO_API_BASE_URL = "https://api-two.example.test";
    jest.resetModules();
    const { callLoginFunction: secondLogin } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );
    await expect(secondLogin()).resolves.toEqual({ openid: "user-2" });

    expect(mockRequest).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        url: "https://api-two.example.test/api/auth/login",
      }),
    );
  });

  test("does not reuse a stored identity after the explicit development identity changes", async () => {
    process.env.TARO_DEV_IDENTITY = "local-user-one";
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "local-user-one", accessToken: "token-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "local-user-two", accessToken: "token-2", expiresIn: 3600 },
      });
    const { callLoginFunction: firstLogin } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );
    await firstLogin();

    process.env.TARO_DEV_IDENTITY = "local-user-two";
    jest.resetModules();
    const { callLoginFunction: secondLogin } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );
    await expect(secondLogin()).resolves.toEqual({ openid: "local-user-two" });

    expect(mockRequest.mock.calls.map((call) => call[0].data)).toEqual([
      { devIdentity: "local-user-one" },
      { devIdentity: "local-user-two" },
    ]);
  });

  test("keeps concurrent login and storage contexts separate after API or identity changes", async () => {
    const { API_CONFIG } = await import("../../src/config/backend");
    let resolveWechatLogin!: (value: { code: string }) => void;
    mockLogin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveWechatLogin = resolve;
        }),
    );
    mockRequest.mockImplementation(async (options) => ({
      statusCode: 200,
      data: {
        openid: options.data.devIdentity || "wechat-user",
        accessToken: options.data.devIdentity ? "dev-token" : "wechat-token",
        expiresIn: 3600,
      },
    }));
    const { callLoginFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    const wechatLogin = callLoginFunction();
    expect(mockLogin).toHaveBeenCalledTimes(1);
    API_CONFIG.apiBaseUrl = "https://api-two.example.test";
    API_CONFIG.devIdentity = "local-user";
    await expect(callLoginFunction()).resolves.toEqual({ openid: "local-user" });
    resolveWechatLogin({ code: "wx-code" });
    await expect(wechatLogin).resolves.toEqual({ openid: "wechat-user" });

    const storedKeys = [...mockStorage.keys()];
    expect(storedKeys).toContain(
      `backend_auth_session_v1:${encodeURIComponent(API_BASE_URL)}:wechat`,
    );
    expect(storedKeys).toContain(
      `backend_auth_session_v1:${encodeURIComponent("https://api-two.example.test")}:local-user`,
    );
    expect(mockRequest.mock.calls.map((call) => call[0].data)).toEqual([
      { devIdentity: "local-user" },
      { code: "wx-code" },
    ]);
    expect(mockRequest.mock.calls.map((call) => call[0].url)).toEqual([
      "https://api-two.example.test/api/auth/login",
      `${API_BASE_URL}/api/auth/login`,
    ]);
  });

  test.each([
    ["empty openid", { openid: "", accessToken: "access-1", expiresIn: 3600 }],
    ["empty access token", { openid: "user-1", accessToken: "", expiresIn: 3600 }],
    [
      "non-finite expiration",
      { openid: "user-1", accessToken: "access-1", expiresIn: Number.POSITIVE_INFINITY },
    ],
    [
      "expiration overflows its absolute deadline",
      { openid: "user-1", accessToken: "access-1", expiresIn: Number.MAX_VALUE },
    ],
  ])("rejects a login response with %s", async (_label, data) => {
    mockLogin.mockResolvedValue({ code: "wx-code" });
    mockRequest.mockResolvedValue({ statusCode: 200, data });
    const { callLoginFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(callLoginFunction()).rejects.toThrow("后端登录响应无效");
  });

  test("refreshes a rejected token even when local storage cleanup fails", async () => {
    mockLogin
      .mockResolvedValueOnce({ code: "wx-code-1" })
      .mockResolvedValueOnce({ code: "wx-code-2" });
    mockRequest
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "token-1", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({ statusCode: 401, data: { detail: "expired" } })
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { openid: "user-1", accessToken: "token-2", expiresIn: 3600 },
      })
      .mockResolvedValueOnce({ statusCode: 200, data: { snapshot: null } });
    mockRemoveStorageSync.mockImplementation(() => {
      throw new Error("storage locked");
    });
    mockSetStorageSync.mockImplementation(() => {
      throw new Error("storage locked");
    });
    const { callGetUserDataFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(callGetUserDataFunction()).resolves.toEqual({ snapshot: null });
    expect(mockRequest).toHaveBeenCalledTimes(4);
  });

  test("uses only an explicitly configured development identity and never enables it in production", async () => {
    const { resolveBackendConfig, resolveDevelopmentIdentity } = await import(
      "../../src/config/backend"
    );
    expect(resolveDevelopmentIdentity("local-user", "h5", false)).toBe("local-user");
    expect(resolveDevelopmentIdentity("local-user", "weapp", false)).toBe("");
    expect(resolveDevelopmentIdentity("local-user", "h5", true)).toBe("");
    expect(
      resolveBackendConfig(
        {
          TARO_API_BASE_URL: API_BASE_URL,
          TARO_ASSET_BASE_URL: "http://127.0.0.1:8000",
          TARO_DEV_IDENTITY: "local-user",
        },
        false,
      ).devIdentity,
    ).toBe("local-user");
    expect(
      resolveBackendConfig(
        {
          TARO_API_BASE_URL: "",
          TARO_ASSET_BASE_URL: "",
          TARO_DEV_IDENTITY: "local-user",
        },
        true,
      ),
    ).toEqual({
      apiBaseUrl: "",
      assetBaseUrl: "",
      devIdentity: "",
      productionBuild: true,
    });
  });

  test("fails before requesting a login code when the API base is missing", async () => {
    process.env.TARO_API_BASE_URL = "";
    const { callGetUserDataFunction } = await import(
      "../../src/services/user-data/cloud/backendHttpClient"
    );

    await expect(callGetUserDataFunction()).rejects.toThrow("后端 API 地址未配置");
    expect(mockLogin).not.toHaveBeenCalled();
    expect(mockRequest).not.toHaveBeenCalled();
  });
});
