const mockInfo = jest.fn();
const mockRequest = jest.fn();
const mockWrite = jest.fn(({ success }) => success());
jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    env: { USER_DATA_PATH: "wxfile://usr" },
    getImageInfo: mockInfo,
    request: mockRequest,
    getFileSystemManager: () => ({ writeFile: mockWrite }),
  },
}));

const root = "https://assets.example.test";
const originalEnv = process.env;
beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  process.env = { ...originalEnv, TARO_ENV: "weapp", TARO_ASSET_BASE_URL: root };
  mockInfo.mockImplementation(({ src }) =>
    src.startsWith("wxfile:") ? Promise.resolve({ path: src }) : Promise.reject(new Error("TLS")),
  );
  mockRequest.mockResolvedValue({ statusCode: 200, data: new ArrayBuffer(16) });
});
afterEach(() => {
  process.env = originalEnv;
});

test("coalesces downloads and reuses a decoded public image", async () => {
  const { loadImagePath, cachedImage } = await import("../../src/utils/publicImage");
  const src = root + "/assets/games/bird-count/v1/runners.png";
  const local = "wxfile://usr/brain-public-runners.png";
  expect(await Promise.all([loadImagePath(src), loadImagePath(src)])).toEqual([local, local]);
  expect(cachedImage(src)).toBe(local);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockWrite).toHaveBeenCalledTimes(1);
});

test("does not cache private or foreign files and retries failed public requests", async () => {
  const { loadImagePath, cachedImage } = await import("../../src/utils/publicImage");
  for (const src of [
    root + "/private/user.png",
    "https://other.test/assets/v1/pets/cat-idle.png",
  ]) {
    await expect(loadImagePath(src)).rejects.toThrow("TLS");
  }
  expect(mockRequest).not.toHaveBeenCalled();
  const src = root + "/assets/v1/pets/cat-idle.png";
  mockRequest.mockResolvedValueOnce({ statusCode: 404, data: new ArrayBuffer(1) });
  await expect(loadImagePath(src)).rejects.toThrow();
  expect(cachedImage(src)).toBe(src);
  expect(mockWrite).not.toHaveBeenCalled();
  await expect(loadImagePath(src)).resolves.toContain("brain-public-cat-idle.png");
});
