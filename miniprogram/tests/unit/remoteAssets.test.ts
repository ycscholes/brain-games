const mockStorage = new Map<string, string>();

jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    getStorageSync: jest.fn((key: string) => mockStorage.get(key) ?? ""),
    setStorageSync: jest.fn((key: string, value: string) => mockStorage.set(key, value)),
  },
}));

describe("HTTP remote assets", () => {
  beforeEach(() => {
    jest.resetModules();
    mockStorage.clear();
    process.env.TARO_API_BASE_URL = "http://127.0.0.1:8000";
    process.env.TARO_ASSET_BASE_URL = "https://assets.example.test";
    process.env.NODE_ENV = "test";
  });

  test("resolves versioned public assets against the independently configured asset origin", async () => {
    const { resolveAudioAssetUrl, resolvePetSpriteUrl, getGameAtlasUrls } =
      await import("../../src/config/remoteAssets");

    await expect(resolvePetSpriteUrl("cat", "idle")).resolves.toBe(
      "https://assets.example.test/assets/v1/pets/cat-idle.png",
    );
    await expect(resolveAudioAssetUrl("tap")).resolves.toBe(
      "https://assets.example.test/assets/audio/v1/tap.m4a",
    );
    expect(getGameAtlasUrls("vehicles")).toEqual(["https://assets.example.test/assets/games/traffic-escape/v9/vehicle-atlas.png"]);
    expect(getGameAtlasUrls("overhead")).toEqual(["https://assets.example.test/assets/games/traffic-escape/v9/overhead.png"]);
    expect(getGameAtlasUrls("runners")).toEqual(["https://assets.example.test/assets/games/bird-count/v1/runners.png"]);
  });

  test("ignores permanent CloudBase URLs cached by the previous asset resolver", async () => {
    mockStorage.set(
      "remote_asset_url_cache_v4",
      JSON.stringify({
        version: 4,
        assets: {
          "cloud://old-env.bucket/assets/v1/pets/cat-idle.png": {
            permanent: true,
            url: "https://old-cdn.example.test/cat-idle.png",
          },
        },
      }),
    );
    const { resolveCachedPetSpriteUrl } = await import("../../src/config/remoteAssets");

    expect(resolveCachedPetSpriteUrl("cat", "idle")).toBe(
      "https://assets.example.test/assets/v1/pets/cat-idle.png",
    );
  });

  test("does not construct a CloudBase URL or silently reuse the API origin when assets are unconfigured", async () => {
    process.env.TARO_ASSET_BASE_URL = "";
    const { resolveCachedFoodIconUrl, resolvePetSpriteUrl } = await import(
      "../../src/config/remoteAssets"
    );

    expect(resolveCachedFoodIconUrl("biscuit")).toBe("");
    await expect(resolvePetSpriteUrl("cat", "idle")).resolves.toBe("");
  });

  test("preloads every configured pet and food image from the versioned HTTP asset origin", async () => {
    const { getAllFoodIconIds, getAllPetSpriteRemoteAssets, resolveAllRemoteAssetUrls } =
      await import("../../src/config/remoteAssets");
    const progress: Array<{ loaded: number; total: number; failed: number }> = [];

    const urls = await resolveAllRemoteAssetUrls(({ loaded, total, failed }) => {
      progress.push({ loaded, total, failed });
    });

    const configuredAssetCount = getAllPetSpriteRemoteAssets().length + getAllFoodIconIds().length;
    expect(urls).toHaveLength(configuredAssetCount);
    expect(urls.every((url) => url.startsWith("https://assets.example.test/assets/"))).toBe(true);
    expect(progress[progress.length - 1]).toEqual({
      loaded: configuredAssetCount,
      total: configuredAssetCount,
      failed: 0,
    });
  });
});

test("retries public pet sprites on the HTTPS mirror and can switch back", async () => {
  jest.resetModules();
  process.env.TARO_ASSET_BASE_URL = "https://primary.example.test";
  const runtime = globalThis as { __PET_FALLBACK_URL__?: string };
  runtime.__PET_FALLBACK_URL__ = "https://mirror.example.test/";
  try {
    const { resolvePetSpriteUrl, resolveCachedPetSpriteUrl, resolveCachedFoodIconUrl } =
      await import("../../src/config/remoteAssets");
    const primary = "https://primary.example.test/assets/v1/pets/cat-idle.png";
    const mirror = "https://mirror.example.test/assets/v1/pets/cat-idle.png";
    expect(resolveCachedPetSpriteUrl("cat", "idle")).toBe(primary);
    await expect(resolvePetSpriteUrl("cat", "idle", {
      forceRefresh: true, failedUrl: primary,
    })).resolves.toBe(mirror);
    expect(resolveCachedPetSpriteUrl("cat", "idle")).toBe(mirror);
    expect(resolveCachedFoodIconUrl("apple")).toContain("https://primary.example.test/");
    await expect(resolvePetSpriteUrl("cat", "idle", {
      forceRefresh: true, failedUrl: mirror,
    })).resolves.toBe(primary);
  } finally {
    delete runtime.__PET_FALLBACK_URL__;
  }
});
