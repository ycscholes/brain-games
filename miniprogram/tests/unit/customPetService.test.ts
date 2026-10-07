const mockStorage = new Map<string, string>();
const mockCallFunction = jest.fn();
const mockUploadFile = jest.fn();
const mockRequestBackendJson = jest.fn();
const mockUploadBackendFile = jest.fn();
const mockChooseMedia = jest.fn();
const mockCropImage = jest.fn();
const mockCompressImage = jest.fn();
const mockGetFileInfo = jest.fn();
const mockSyncLocalUserDataToCloudNow = jest.fn();

jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    getStorageSync: jest.fn((key: string) => mockStorage.get(key) || ""),
    setStorageSync: jest.fn((key: string, value: string) => mockStorage.set(key, value)),
    chooseMedia: mockChooseMedia,
    cropImage: mockCropImage,
    compressImage: mockCompressImage,
    getFileInfo: mockGetFileInfo,
  },
}));

jest.mock("../../src/services/user-data/cloud/cloudFunctionsClient", () => ({
  requestBackendJson: mockRequestBackendJson,
  uploadBackendFile: mockUploadBackendFile,
}));

jest.mock("../../src/services/user-data/sync/userDataSyncService", () => ({
  syncLocalUserDataToCloudNow: mockSyncLocalUserDataToCloudNow,
}));

jest.mock("../../src/utils/petStorage", () => ({
  savePetData: jest.fn(),
}));

describe("customPetService", () => {
  beforeEach(() => {
    jest.resetModules();
    mockStorage.clear();
    mockCallFunction.mockReset();
    mockUploadFile.mockReset();
    mockRequestBackendJson.mockReset();
    mockUploadBackendFile.mockReset();
    mockChooseMedia.mockReset();
    mockCropImage.mockReset();
    mockCompressImage.mockReset();
    mockGetFileInfo.mockReset();
    mockSyncLocalUserDataToCloudNow.mockReset();
    mockSyncLocalUserDataToCloudNow.mockResolvedValue(undefined);
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockResolvedValue({ tempFilePath: "/tmp/cropped.jpg" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "/tmp/compressed.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 1024, errMsg: "ok", digest: "hash" });
    process.env.TARO_API_BASE_URL = "http://127.0.0.1:8000";
    process.env.NODE_ENV = "test";
    mockRequestBackendJson.mockImplementation(
      async (path: string, _method: string, data: Record<string, unknown>) => {
        if (path === "/api/files") {
          return { deleted: true };
        }
        const response = await mockCallFunction({ name: "customPetApi", data });
        return response.result;
      },
    );
    mockUploadBackendFile.mockImplementation((filePath: string, jobId: string) =>
      mockUploadFile({ filePath, jobId }),
    );
    jest.useFakeTimers().setSystemTime(new Date("2026-06-14T08:00:00.000Z"));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("fetches all private mood URLs once and reuses the local cache", async () => {
    mockCallFunction.mockResolvedValue({
      result: {
        ok: true,
        data: {
          urls: {
            idle: { url: "https://private.example/idle.png" },
            feed: { url: "https://private.example/feed.png" },
            cuddle: { url: "https://private.example/cuddle.png" },
            hungry: { url: "https://private.example/hungry.png" },
          },
        },
      },
    });
    const { resolveCachedCustomPetSpriteUrl, resolveCustomPetSpriteUrl } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(resolveCustomPetSpriteUrl("asset-1", "idle")).resolves.toContain("idle.png");
    await expect(resolveCustomPetSpriteUrl("asset-1", "hungry")).resolves.toContain("hungry.png");
    expect(resolveCachedCustomPetSpriteUrl("asset-1", "feed")).toContain("feed.png");
    expect(mockCallFunction).toHaveBeenCalledTimes(1);
    expect(mockCallFunction).toHaveBeenCalledWith({
      name: "customPetApi",
      data: {
        action: "getAssetUrls",
        assetId: "asset-1",
        moods: ["idle", "feed", "cuddle", "hungry"],
      },
    });
  });

  test("deduplicates concurrent private URL requests for one pet asset", async () => {
    mockCallFunction.mockResolvedValue({
      result: {
        ok: true,
        data: {
          urls: {
            idle: { url: "https://private.example/idle.png" },
            feed: { url: "https://private.example/feed.png" },
            cuddle: { url: "https://private.example/cuddle.png" },
            hungry: { url: "https://private.example/hungry.png" },
          },
        },
      },
    });
    const { resolveCustomPetSpriteUrl } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    const urls = await Promise.all([
      resolveCustomPetSpriteUrl("asset-1", "idle"),
      resolveCustomPetSpriteUrl("asset-1", "feed"),
      resolveCustomPetSpriteUrl("asset-1", "cuddle"),
      resolveCustomPetSpriteUrl("asset-1", "hungry"),
    ]);

    expect(urls).toEqual([
      "https://private.example/idle.png",
      "https://private.example/feed.png",
      "https://private.example/cuddle.png",
      "https://private.example/hungry.png",
    ]);
    expect(mockCallFunction).toHaveBeenCalledTimes(1);
  });

  test("refreshes an expired private URL cache", async () => {
    mockStorage.set(
      "custom_pet_url_cache_v2",
      JSON.stringify({
        "asset-1": {
          expiresAt: Date.now() - 1,
          urls: { idle: "https://expired.example/idle.png" },
        },
      }),
    );
    mockCallFunction.mockResolvedValue({
      result: {
        ok: true,
        data: {
          urls: {
            idle: { url: "https://fresh.example/idle.png" },
          },
        },
      },
    });
    const { resolveCustomPetSpriteUrl } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(resolveCustomPetSpriteUrl("asset-1", "idle")).resolves.toContain("fresh.example");
    expect(mockCallFunction).toHaveBeenCalledTimes(1);
  });

  test("compresses the cropped source image and rejects it before upload when it is still too large", async () => {
    mockCallFunction.mockResolvedValueOnce({
      result: {
        ok: true,
        data: {
          jobId: "job-1",
          cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
          maxBytes: 4 * 1024 * 1024,
        },
      },
    });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockResolvedValue({ tempFilePath: "/tmp/cropped.jpg" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "/tmp/compressed.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 5 * 1024 * 1024, errMsg: "ok", digest: "hash" });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).rejects.toThrow("图片处理后仍超过 4MB");
    expect(mockCompressImage).toHaveBeenCalledWith(
      expect.objectContaining({
        src: "/tmp/cropped.jpg",
        quality: 70,
      }),
    );
    expect(mockUploadFile).not.toHaveBeenCalled();
  });

  test("compresses a large selected image instead of rejecting it before upload", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            jobId: "job-1",
            cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
            maxBytes: 4 * 1024 * 1024,
          },
        },
      })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            task: { jobId: "job-1", status: "uploaded" },
          },
        },
      });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 8 * 1024 * 1024 }],
    });
    mockCropImage.mockResolvedValue({ tempFilePath: "/tmp/cropped.jpg" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "/tmp/compressed.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 2 * 1024 * 1024, errMsg: "ok", digest: "hash" });
    mockUploadFile.mockResolvedValue({ fileID: "stored-file-1" });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).resolves.toMatchObject({
      jobId: "job-1",
      status: "uploaded",
    });
    expect(mockUploadFile).toHaveBeenCalledWith({
      jobId: "job-1",
      filePath: "/tmp/compressed.jpg",
    });
  });

  test("syncs local user data before requesting a custom pet upload intent", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            jobId: "job-1",
            cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
            maxBytes: 4 * 1024 * 1024,
          },
        },
      })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            task: { jobId: "job-1", status: "uploaded" },
          },
        },
      });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockResolvedValue({ tempFilePath: "/tmp/cropped.jpg" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "/tmp/compressed.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 1024, errMsg: "ok", digest: "hash" });
    mockUploadFile.mockResolvedValue({
      fileID: "stored-file-1",
    });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await chooseAndSubmitCustomPet();

    expect(mockSyncLocalUserDataToCloudNow).toHaveBeenCalledTimes(1);
    expect(mockSyncLocalUserDataToCloudNow.mock.invocationCallOrder[0]).toBeLessThan(
      mockCallFunction.mock.invocationCallOrder[0],
    );
    expect(mockCallFunction).toHaveBeenNthCalledWith(1, {
      name: "customPetApi",
      data: { action: "createUploadIntent" },
    });
  });

  test("reports local upload stages before the cloud generation task starts", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            jobId: "job-1",
            cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
            maxBytes: 4 * 1024 * 1024,
          },
        },
      })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            task: { jobId: "job-1", status: "uploaded" },
          },
        },
      });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockResolvedValue({ tempFilePath: "/tmp/cropped.jpg" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "/tmp/compressed.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 1024, errMsg: "ok", digest: "hash" });
    mockUploadFile.mockResolvedValue({
      fileID: "stored-file-1",
    });
    const stages: string[] = [];
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await chooseAndSubmitCustomPet({ onStage: (stage) => stages.push(stage) });

    expect(stages).toEqual([
      "syncing",
      "preparing",
      "choosing",
      "processing",
      "uploading",
      "submitting",
    ]);
  });

  test("treats user media picker cancellation as a quiet upload cancellation", async () => {
    mockCallFunction.mockResolvedValueOnce({
      result: {
        ok: true,
        data: {
          jobId: "job-1",
          cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
          maxBytes: 4 * 1024 * 1024,
        },
      },
    });
    mockChooseMedia.mockRejectedValue({ errMsg: "chooseMedia:fail cancel" });
    const { chooseAndSubmitCustomPet, CUSTOM_PET_UPLOAD_CANCELLED_MESSAGE } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).rejects.toThrow(CUSTOM_PET_UPLOAD_CANCELLED_MESSAGE);
    expect(mockUploadFile).not.toHaveBeenCalled();
  });

  test("continues with compression when cropImage fails in the mini program runtime", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            jobId: "job-1",
            cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
            maxBytes: 4 * 1024 * 1024,
          },
        },
      })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            task: { jobId: "job-1", status: "uploaded" },
          },
        },
      });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockRejectedValue({ errMsg: "cropImage:fail unsupported" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "/tmp/compressed.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 2 * 1024 * 1024, errMsg: "ok", digest: "hash" });
    mockUploadFile.mockResolvedValue({ fileID: "stored-file-1" });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).resolves.toMatchObject({
      jobId: "job-1",
      status: "uploaded",
    });
    expect(mockCompressImage).toHaveBeenCalledWith(
      expect.objectContaining({
        src: "/tmp/source.jpg",
      }),
    );
  });

  test("uploads a compressed temp path when getFileInfo cannot stat the runtime path", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            jobId: "job-1",
            cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
            maxBytes: 4 * 1024 * 1024,
          },
        },
      })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            task: { jobId: "job-1", status: "uploaded" },
          },
        },
      });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockResolvedValue({ tempFilePath: "/tmp/cropped.jpg" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "http://tmp/wb-image.jpg" });
    mockGetFileInfo.mockImplementation(({ filePath }: { filePath: string }) => {
      if (filePath === "http://tmp/wb-image.jpg") {
        return Promise.reject({
          errMsg: "getFileInfo:fail no such file or directory http://tmp/wb-image.jpg",
        });
      }
      return Promise.resolve({ size: 7 * 1024 * 1024, errMsg: "ok", digest: "hash" });
    });
    mockUploadFile.mockResolvedValue({
      fileID: "stored-file-1",
    });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).resolves.toMatchObject({
      jobId: "job-1",
      status: "uploaded",
    });
    expect(mockUploadFile).toHaveBeenCalledWith({
      jobId: "job-1",
      filePath: "http://tmp/wb-image.jpg",
    });
  });

  test("accepts image runtime APIs that return path instead of tempFilePath", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            jobId: "job-1",
            cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
            maxBytes: 4 * 1024 * 1024,
          },
        },
      })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            task: { jobId: "job-1", status: "uploaded" },
          },
        },
      });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockResolvedValue({ path: "/tmp/cropped-from-path.jpg" });
    mockCompressImage.mockResolvedValue({ path: "/tmp/compressed-from-path.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 2 * 1024 * 1024, errMsg: "ok", digest: "hash" });
    mockUploadFile.mockResolvedValue({
      fileID: "stored-file-1",
    });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).resolves.toMatchObject({
      jobId: "job-1",
      status: "uploaded",
    });
    expect(mockCompressImage).toHaveBeenCalledWith(
      expect.objectContaining({
        src: "/tmp/cropped-from-path.jpg",
      }),
    );
    expect(mockUploadFile).toHaveBeenCalledWith({
      jobId: "job-1",
      filePath: "/tmp/compressed-from-path.jpg",
    });
  });

  test("shows mini program upload failure details instead of a generic submit error", async () => {
    mockCallFunction.mockResolvedValueOnce({
      result: {
        ok: true,
        data: {
          jobId: "job-1",
          cloudPath: "fixture/openid/custom-pets/job-1/source/source.jpg",
          maxBytes: 4 * 1024 * 1024,
        },
      },
    });
    mockChooseMedia.mockResolvedValue({
      tempFiles: [{ tempFilePath: "/tmp/source.jpg", size: 1024 }],
    });
    mockCropImage.mockResolvedValue({ tempFilePath: "/tmp/cropped.jpg" });
    mockCompressImage.mockResolvedValue({ tempFilePath: "/tmp/compressed.jpg" });
    mockGetFileInfo.mockResolvedValue({ size: 2 * 1024 * 1024, errMsg: "ok", digest: "hash" });
    mockUploadFile.mockRejectedValue({ errMsg: "uploadFile:fail permission denied" });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).rejects.toThrow(
      "图片上传失败：uploadFile:fail permission denied",
    );
  });

  test("sends all eight custom pet actions through the same HTTP endpoint", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: {
            task: null,
            generationUsed: false,
            generationCount: 0,
            maxGenerations: 10,
            generationAvailable: false,
            unavailableReason: "AI 服务尚未配置",
          },
        },
      })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: { jobId: "job-1", cloudPath: "compat-path", maxBytes: 4 * 1024 * 1024 },
        },
      })
      .mockResolvedValueOnce({
        result: { ok: true, data: { task: { jobId: "job-1", status: "uploaded" } } },
      })
      .mockResolvedValueOnce({
        result: { ok: true, data: { task: { jobId: "job-1", status: "rerolling" } } },
      })
      .mockResolvedValueOnce({ result: { ok: true, data: { petId: "pet-1" } } })
      .mockResolvedValueOnce({ result: { ok: true, data: {} } })
      .mockResolvedValueOnce({ result: { ok: true, data: {} } })
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: { urls: { idle: { url: "https://api.example/idle.png", maxAge: 120 } } },
        },
      });
    mockUploadFile.mockResolvedValue({ fileID: "file-1" });
    const {
      adoptCustomPet,
      cancelCustomPet,
      chooseAndSubmitCustomPet,
      deleteCustomPet,
      getCustomPetStatus,
      rerollCustomPet,
      resolveCustomPetSpriteUrls,
    } = await import("../../src/services/custom-pet/customPetService");

    await expect(getCustomPetStatus()).resolves.toMatchObject({
      generationAvailable: false,
      unavailableReason: "AI 服务尚未配置",
    });
    await chooseAndSubmitCustomPet();
    await rerollCustomPet("job-1");
    await adoptCustomPet("job-1", "小猫");
    await cancelCustomPet("job-1");
    await deleteCustomPet("pet-1");
    await resolveCustomPetSpriteUrls("asset-1");

    expect(
      mockRequestBackendJson.mock.calls.map((call) => [call[0], call[1], call[2].action]),
    ).toEqual([
      ["/api/custom-pets", "POST", "getStatus"],
      ["/api/custom-pets", "POST", "createUploadIntent"],
      ["/api/custom-pets", "POST", "submit"],
      ["/api/custom-pets", "POST", "reroll"],
      ["/api/custom-pets", "POST", "adopt"],
      ["/api/custom-pets", "POST", "cancel"],
      ["/api/custom-pets", "POST", "delete"],
      ["/api/custom-pets", "POST", "getAssetUrls"],
    ]);
    expect(mockRequestBackendJson.mock.calls[2][2]).toMatchObject({
      sourceFileId: "file-1",
    });
    expect(mockUploadBackendFile).toHaveBeenCalledWith("/tmp/compressed.jpg", "job-1");
  });

  test("deletes an uploaded HTTP file when custom pet submission fails", async () => {
    mockCallFunction
      .mockResolvedValueOnce({
        result: {
          ok: true,
          data: { jobId: "job-1", cloudPath: "ignored", maxBytes: 4 * 1024 * 1024 },
        },
      })
      .mockRejectedValueOnce(new Error("generation unavailable"));
    mockUploadFile.mockResolvedValue({ fileID: "stored-file-1" });
    const { chooseAndSubmitCustomPet } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(chooseAndSubmitCustomPet()).rejects.toThrow("generation unavailable");
    expect(mockRequestBackendJson).toHaveBeenNthCalledWith(3, "/api/files", "DELETE", {
      fileId: "stored-file-1",
    });
  });

  test("refreshes signed pet URLs when the API-provided maxAge expires", async () => {
    const responseFor = (url: string) => ({
      result: {
        ok: true,
        data: {
          urls: { idle: { url, maxAge: 90 } },
        },
      },
    });
    mockCallFunction.mockResolvedValueOnce(responseFor("https://api.example/first.png"));
    const { resolveCustomPetSpriteUrl } = await import(
      "../../src/services/custom-pet/customPetService"
    );

    await expect(resolveCustomPetSpriteUrl("asset-1", "idle")).resolves.toBe(
      "https://api.example/first.png",
    );
    jest.advanceTimersByTime(31_000);
    mockCallFunction.mockResolvedValueOnce(responseFor("https://api.example/second.png"));
    await expect(resolveCustomPetSpriteUrl("asset-1", "idle")).resolves.toBe(
      "https://api.example/second.png",
    );
    expect(mockCallFunction).toHaveBeenCalledTimes(2);
  });

  test("does not reuse a pet URL cache entry after the API base changes", async () => {
    process.env.TARO_API_BASE_URL = "https://api-one.example.test";
    mockCallFunction.mockResolvedValueOnce({
      result: {
        ok: true,
        data: { urls: { idle: { url: "https://api-one.example.test/idle.png", maxAge: 120 } } },
      },
    });
    const { resolveCustomPetSpriteUrl: resolveFirst } = await import(
      "../../src/services/custom-pet/customPetService"
    );
    await expect(resolveFirst("asset-1", "idle")).resolves.toBe(
      "https://api-one.example.test/idle.png",
    );

    process.env.TARO_API_BASE_URL = "https://api-two.example.test";
    jest.resetModules();
    mockCallFunction.mockResolvedValueOnce({
      result: {
        ok: true,
        data: { urls: { idle: { url: "https://api-two.example.test/idle.png", maxAge: 120 } } },
      },
    });
    const { resolveCustomPetSpriteUrl: resolveSecond } = await import(
      "../../src/services/custom-pet/customPetService"
    );
    await expect(resolveSecond("asset-1", "idle")).resolves.toBe(
      "https://api-two.example.test/idle.png",
    );
    expect(mockCallFunction).toHaveBeenCalledTimes(2);
  });
});
