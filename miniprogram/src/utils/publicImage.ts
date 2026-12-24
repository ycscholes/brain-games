import Taro from "@tarojs/taro";
import { getAssetUrl } from "../config/backend";

const pending = new Map<string, Promise<string>>();
const decoded = new Map<string, string>();

export function cachedImage(src: string) {
  return decoded.get(src) || src;
}

async function decode(src: string) {
  try {
    const image = await Taro.getImageInfo({ src });
    return image.path || src;
  } catch (error) {
    // Some WeChat runtimes fail TLS on image downloads even when request works.
    // Only cache public, versioned manifest PNGs. Never write private pet URLs.
    const root = getAssetUrl("assets/");
    const path = src.slice(root.length);
    if (
      process.env.TARO_ENV !== "weapp" ||
      !root.startsWith("https://") ||
      !src.startsWith(root) ||
      !/^(?:v\d+\/pets|games\/[a-z-]+\/v\d+)\/[a-z0-9-]+\.png$/.test(path)
    ) {
      throw error;
    }
    const result = await Taro.request<ArrayBuffer>({
      url: src,
      responseType: "arraybuffer",
      timeout: 15000,
    });
    if (result.statusCode !== 200 || !result.data?.byteLength) throw error;
    // Public filenames are unique. Reuse the same slots across asset versions.
    const filePath = Taro.env.USER_DATA_PATH + "/brain-public-" + path.split("/").pop();
    await new Promise<void>((resolve, reject) => {
      Taro.getFileSystemManager().writeFile({
        filePath,
        data: result.data,
        success: () => resolve(),
        fail: reject,
      });
    });
    await Taro.getImageInfo({ src: filePath });
    decoded.set(src, filePath);
    return filePath;
  }
}

export function loadImagePath(src: string): Promise<string> {
  const local = decoded.get(src);
  if (local) return Promise.resolve(local);
  const current = pending.get(src);
  if (current) return current;
  const task = decode(src).finally(() => pending.delete(src));
  pending.set(src, task);
  return task;
}
