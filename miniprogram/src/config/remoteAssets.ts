import { cachedImage, loadImagePath } from "../utils/publicImage";
import type { PetSkin } from "../domain/pet/types";
import type { PetSpriteMood } from "../domain/pet/sprite";
import { getAssetUrl } from "./backend";
import remoteAssetManifest from "../../config/remote-assets.json";

const PET_ASSET_BASE_PATH = `assets/${remoteAssetManifest.petAssetVersion}/pets`;
const AUDIO_ASSET_BASE_PATH = `assets/audio/${remoteAssetManifest.audioAssetVersion}`;
const AUDIO_ASSET_PATHS = {
  home: `${AUDIO_ASSET_BASE_PATH}/home.m4a`,
  focus: `${AUDIO_ASSET_BASE_PATH}/focus.m4a`,
  gauntlet: `${AUDIO_ASSET_BASE_PATH}/gauntlet.m4a`,
  tap: `${AUDIO_ASSET_BASE_PATH}/tap.m4a`,
  correct: `${AUDIO_ASSET_BASE_PATH}/correct.m4a`,
  wrong: `${AUDIO_ASSET_BASE_PATH}/wrong.m4a`,
  complete: `${AUDIO_ASSET_BASE_PATH}/complete.m4a`,
} as const;

const trafficPath = `assets/games/traffic-escape/${remoteAssetManifest.trafficVehicleAssetVersion}`;
const gameAtlases = {
  vehicles: `${trafficPath}/vehicle-atlas.png`,
  overhead: `${trafficPath}/overhead.png`,
  runners: `assets/games/bird-count/${remoteAssetManifest.farmRunnerAssetVersion}/runners.png`,
} as const;
export type GameAtlas = keyof typeof gameAtlases;
const PET_SPRITE_PATHS: Record<PetSkin, Record<PetSpriteMood, string>> = {
  cat: {
    idle: `${PET_ASSET_BASE_PATH}/cat-idle.png`,
    feed: `${PET_ASSET_BASE_PATH}/cat-feed.png`,
    cuddle: `${PET_ASSET_BASE_PATH}/cat-cuddle.png`,
    hungry: `${PET_ASSET_BASE_PATH}/cat-hungry.png`,
  },
  dog: {
    idle: `${PET_ASSET_BASE_PATH}/dog-idle.png`,
    feed: `${PET_ASSET_BASE_PATH}/dog-feed.png`,
    cuddle: `${PET_ASSET_BASE_PATH}/dog-cuddle.png`,
    hungry: `${PET_ASSET_BASE_PATH}/dog-hungry.png`,
  },
  rabbit: {
    idle: `${PET_ASSET_BASE_PATH}/rabbit-idle.png`,
    feed: `${PET_ASSET_BASE_PATH}/rabbit-feed.png`,
    cuddle: `${PET_ASSET_BASE_PATH}/rabbit-cuddle.png`,
    hungry: `${PET_ASSET_BASE_PATH}/rabbit-hungry.png`,
  },
  bear: {
    idle: `${PET_ASSET_BASE_PATH}/bear-idle.png`,
    feed: `${PET_ASSET_BASE_PATH}/bear-feed.png`,
    cuddle: `${PET_ASSET_BASE_PATH}/bear-cuddle.png`,
    hungry: `${PET_ASSET_BASE_PATH}/bear-hungry.png`,
  },
  panda: {
    idle: `${PET_ASSET_BASE_PATH}/panda-idle.png`,
    feed: `${PET_ASSET_BASE_PATH}/panda-feed.png`,
    cuddle: `${PET_ASSET_BASE_PATH}/panda-cuddle.png`,
    hungry: `${PET_ASSET_BASE_PATH}/panda-hungry.png`,
  },
  gecko: {
    idle: `${PET_ASSET_BASE_PATH}/gecko-idle.png`,
    feed: `${PET_ASSET_BASE_PATH}/gecko-feed.png`,
    cuddle: `${PET_ASSET_BASE_PATH}/gecko-cuddle.png`,
    hungry: `${PET_ASSET_BASE_PATH}/gecko-hungry.png`,
  },
  turtle: {
    idle: `${PET_ASSET_BASE_PATH}/turtle-idle.png`,
    feed: `${PET_ASSET_BASE_PATH}/turtle-feed.png`,
    cuddle: `${PET_ASSET_BASE_PATH}/turtle-cuddle.png`,
    hungry: `${PET_ASSET_BASE_PATH}/turtle-hungry.png`,
  },
};

const FOOD_ICON_PATHS: Partial<Record<string, string>> = {
  apple: `${PET_ASSET_BASE_PATH}/food-apple.png`,
  berry: `${PET_ASSET_BASE_PATH}/food-berry.png`,
  carrot: `${PET_ASSET_BASE_PATH}/food-carrot.png`,
  fish: `${PET_ASSET_BASE_PATH}/food-fish.png`,
  meat: `${PET_ASSET_BASE_PATH}/food-meat.png`,
  greens: `${PET_ASSET_BASE_PATH}/food-greens.png`,
  pumpkin: `${PET_ASSET_BASE_PATH}/food-pumpkin.png`,
  biscuit: `${PET_ASSET_BASE_PATH}/food-biscuit.png`,
  salmon: `${PET_ASSET_BASE_PATH}/food-salmon.png`,
  "beef-bone": `${PET_ASSET_BASE_PATH}/food-beef-bone.png`,
  "strawberry-basket": `${PET_ASSET_BASE_PATH}/food-strawberry-basket.png`,
  "honey-jar": `${PET_ASSET_BASE_PATH}/food-honey-jar.png`,
  "bamboo-rice": `${PET_ASSET_BASE_PATH}/food-bamboo-rice.png`,
  "cricket-cup": `${PET_ASSET_BASE_PATH}/food-cricket-cup.png`,
  "shrimp-greens": `${PET_ASSET_BASE_PATH}/food-shrimp-greens.png`,
};

export type PetSpriteRemoteAsset = {
  skin: PetSkin;
  mood: PetSpriteMood;
};

export type AudioAssetId = keyof typeof AUDIO_ASSET_PATHS;

export type RemoteAssetPreloadResult = {
  loaded: number;
  total: number;
  failed: number;
};

export type RemoteAssetPreloadProgress = RemoteAssetPreloadResult & {
  current?: string;
};

type ResolveRemoteAssetOptions = {
  forceRefresh?: boolean;
  failedUrl?: string;
};

function resolveAsset(path: string): string {
  return getAssetUrl(path);
}

const configuredMirror =
  typeof __PET_FALLBACK_URL__ === "undefined"
    ? ""
    : __PET_FALLBACK_URL__.trim().replace(/\/+$/, "");
// The production WeChat domain list excludes raw ECS IP addresses.
const petFallback = /^https:\/\/\d+(?:\.\d+){3}(?:[:/]|$)/.test(configuredMirror)
  ? ""
  : configuredMirror;
let preferMirror = false;

async function retryPublicImage(path: string, options?: ResolveRemoteAssetOptions) {
  const src = resolveAsset(path);
  if (!src || !options?.forceRefresh || process.env.TARO_ENV !== "weapp") return "";
  try {
    const local = await loadImagePath(src);
    return local !== options.failedUrl && local !== src ? local : "";
  } catch {
    return "";
  }
}

function publicAssetUrl(path: string, options?: ResolveRemoteAssetOptions) {
  const primary = resolveAsset(path);
  if (!/^https:\/\//i.test(petFallback)) return primary;
  const mirror = petFallback + "/" + path;
  if (options?.forceRefresh) return options.failedUrl === mirror ? primary : mirror;
  return preferMirror ? mirror : primary;
}

export async function resolvePetSpriteUrl(
  skin: PetSkin,
  mood: PetSpriteMood,
  options?: ResolveRemoteAssetOptions,
): Promise<string> {
  const path = PET_SPRITE_PATHS[skin][mood];
  const local = await retryPublicImage(path, options);
  if (local) return local;
  if (options?.forceRefresh && /^https:\/\//i.test(petFallback)) {
    preferMirror = options.failedUrl !== petFallback + "/" + path;
  }
  return resolveCachedPetSpriteUrl(skin, mood);
}

export async function resolveAudioAssetUrl(
  assetId: AudioAssetId,
  options?: ResolveRemoteAssetOptions,
): Promise<string> {
  const path = AUDIO_ASSET_PATHS[assetId];
  return options?.forceRefresh ? publicAssetUrl(path, options) : resolveAsset(path);
}

export function getPetGardenUrl(): string {
  return resolveAsset(`assets/games/pet-courtyard/${remoteAssetManifest.petCourtyardAssetVersion}/garden.jpg`);
}

export function getGameAtlasUrls(key: GameAtlas): string[] {
  const path = gameAtlases[key];
  const primary = resolveAsset(path);
  const mirror = /^https:\/\//i.test(petFallback) ? petFallback + "/" + path : "";
  return [...new Set([primary, mirror].filter(Boolean))];
}

export function resolveCachedPetSpriteUrl(skin: PetSkin, mood: PetSpriteMood): string {
  const path = PET_SPRITE_PATHS[skin][mood];
  return preferMirror ? petFallback + "/" + path : cachedImage(resolveAsset(path));
}

export function resolveCachedFoodIconUrl(foodId: string): string {
  const path = FOOD_ICON_PATHS[foodId];
  return path ? cachedImage(resolveAsset(path)) : "";
}

export async function resolveFoodIconUrl(
  foodId: string,
  options?: ResolveRemoteAssetOptions,
): Promise<string> {
  const path = FOOD_ICON_PATHS[foodId];
  if (!path) return "";
  return (await retryPublicImage(path, options)) || cachedImage(publicAssetUrl(path, options));
}

export function getAllPetSpriteRemoteAssets(): PetSpriteRemoteAsset[] {
  return (Object.keys(PET_SPRITE_PATHS) as PetSkin[]).flatMap((skin) =>
    (Object.keys(PET_SPRITE_PATHS[skin]) as PetSpriteMood[]).map((mood) => ({ skin, mood })),
  );
}

export function getAllFoodIconIds(): string[] {
  return Object.keys(FOOD_ICON_PATHS);
}

export async function resolveAllRemoteAssetUrls(
  onProgress?: (progress: RemoteAssetPreloadProgress) => void,
): Promise<string[]> {
  const assets = [
    ...getAllPetSpriteRemoteAssets().map((asset) => ({
      id: `pet:${asset.skin}:${asset.mood}`,
      path: PET_SPRITE_PATHS[asset.skin][asset.mood],
    })),
    ...getAllFoodIconIds().flatMap((foodId) => {
      const path = FOOD_ICON_PATHS[foodId];
      return path ? [{ id: `food:${foodId}`, path }] : [];
    }),
  ];
  const urls: string[] = [];
  let loaded = 0;
  let failed = 0;

  onProgress?.({ loaded, total: assets.length, failed });
  for (const asset of assets) {
    const url = publicAssetUrl(asset.path);
    if (url) {
      urls.push(url);
    } else {
      failed += 1;
    }
    loaded += 1;
    onProgress?.({ loaded, total: assets.length, failed, current: asset.id });
  }
  return urls;
}
