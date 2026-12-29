import Taro from "@tarojs/taro";
import { resolveAudioAssetUrl, type AudioAssetId } from "../../config/remoteAssets";
import { readAppSettings, type AppSettings } from "../../utils/trainingStorage";

type AudioContext = ReturnType<typeof Taro.createInnerAudioContext>;
type SoundCue = "tap" | "correct" | "wrong" | "complete";

export type MusicScene = Exclude<AudioAssetId, SoundCue>;

const TAP_THROTTLE_MS = 80;
const AMBIENT_VOLUME = 0.18;
const cueContexts = new Map<SoundCue, AudioContext>();
const urlPromises = new Map<AudioAssetId, Promise<string>>();
type AmbientRequest = { owner: symbol; scene: MusicScene; context?: AudioContext };
const defaultOwner = Symbol("ambient");
let ambient: AmbientRequest | null = null;
let lastTapAt = 0;
let suspended = false;
let audioGeneration = 0;

function getAudioUrl(assetId: AudioAssetId): Promise<string> {
  const cached = urlPromises.get(assetId);
  if (cached) return cached;

  const promise = resolveAudioAssetUrl(assetId).catch(() => "");
  urlPromises.set(assetId, promise);
  return promise;
}

function createContext(useWebAudioImplement: boolean, asset: AudioAssetId): AudioContext {
  const context = Taro.createInnerAudioContext({ useWebAudioImplement });
  if (process.env.TARO_ENV !== "h5") context.obeyMuteSwitch = true;
  let retried = false;
  context.onError(() => {
    if (retried || suspended) return;
    retried = true;
    const failedUrl = context.src;
    void resolveAudioAssetUrl(asset, { forceRefresh: true, failedUrl })
      .then((url) => {
        if (!url || url === failedUrl || context.src !== failedUrl) return;
        const settings = readAppSettings();
        if (asset === "home" || asset === "focus" || asset === "gauntlet") {
          if (!settings.musicEnabled || ambient?.context !== context) return;
        } else if (!settings.soundEnabled || cueContexts.get(asset) !== context) return;
        urlPromises.set(asset, Promise.resolve(url));
        context.src = url;
        playSafely(context);
      })
      .catch(() => undefined);
  });
  return context;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  if ((typeof value !== "object" || value === null) && typeof value !== "function") {
    return false;
  }
  return "then" in value && typeof value.then === "function";
}

function playSafely(context: AudioContext): void {
  const result: unknown = context.play();
  if (isPromiseLike(result)) {
    void Promise.resolve(result).catch(() => undefined);
  }
}

function getCueContext(cue: SoundCue): AudioContext {
  const current = cueContexts.get(cue);
  if (current) return current;

  const context = createContext(true, cue);
  cueContexts.set(cue, context);
  return context;
}

async function playCue(cue: SoundCue): Promise<void> {
  if (suspended || !readAppSettings().soundEnabled) return;
  const generation = audioGeneration;

  const url = await getAudioUrl(cue);
  if (!url || generation !== audioGeneration || !readAppSettings().soundEnabled) return;

  try {
    const context = getCueContext(cue);
    context.stop();
    context.src = url;
    playSafely(context);
  } catch {
    // Some platform implementations reject a context before it has loaded. Silence is the fallback.
  }
}

export function playTap(): void {
  const now = Date.now();
  if (now - lastTapAt < TAP_THROTTLE_MS) return;
  lastTapAt = now;
  void playCue("tap");
}

export function playCorrect(): void {
  void playCue("correct");
}

export function playWrong(): void {
  void playCue("wrong");
}

export function playComplete(): void {
  void playCue("complete");
}

export async function startAmbient(
  scene: MusicScene = "focus",
  owner = defaultOwner,
): Promise<void> {
  if (suspended) return;
  if (!readAppSettings().musicEnabled) {
    stopAmbient();
    return;
  }
  // Page show and mount can both request the same track.
  if (ambient?.owner === owner && ambient.scene === scene) return;
  stopAmbient();
  const request: AmbientRequest = { owner, scene };
  ambient = request;
  const url = await getAudioUrl(scene);
  if (ambient !== request) return;
  if (!url || !readAppSettings().musicEnabled) {
    if (!url) urlPromises.delete(scene);
    ambient = null;
    return;
  }

  try {
    const context = createContext(false, scene);
    request.context = context;
    context.loop = true;
    context.volume = AMBIENT_VOLUME;
    context.src = url;
    playSafely(context);
  } catch {
    stopAmbient(owner);
  }
}

export function stopAmbient(owner?: symbol): void {
  // A previous page may finish unloading after the next one has started.
  if (!ambient || (owner && ambient.owner !== owner)) return;
  const { context } = ambient;
  ambient = null;
  try {
    context?.stop();
  } catch {
    // A stale native context can reject stop but still needs disposal.
  }
  try {
    context?.destroy();
  } catch {
    // Ignore an already released native context.
  }
}

export function applyAudioSettings(settings: Pick<AppSettings, "musicEnabled">): void {
  if (!settings.musicEnabled) {
    stopAmbient();
  }
}

export function suspendAudio(): void {
  suspended = true;
  audioGeneration++;
  stopAmbient();
  const contexts = [...cueContexts.values()];
  cueContexts.clear();
  lastTapAt = 0;
  for (const context of contexts) {
    try {
      context.destroy();
    } catch {
      // A stale native context must not prevent cleanup of the others.
    }
  }
}

export function resumeAudio(): void {
  suspended = false;
}

export function resetAudioFeedbackForTests(): void {
  suspendAudio();
  resumeAudio();
  urlPromises.clear();
}
