import Taro from "@tarojs/taro";
import { resolveAudioAssetUrl, type AudioAssetId } from "../../config/remoteAssets";
import { readAppSettings, type AppSettings } from "../../utils/trainingStorage";

type AudioContext = ReturnType<typeof Taro.createInnerAudioContext>;
type SoundCue = "tap" | "correct" | "wrong" | "complete";

const TAP_THROTTLE_MS = 80;
const AMBIENT_VOLUME = 0.18;
const cueContexts = new Map<SoundCue, AudioContext>();
const urlPromises = new Map<AudioAssetId, Promise<string>>();
let ambientContext: AudioContext | null = null;
let ambientRequested = false;
let ambientRequestVersion = 0;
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
        if (asset === "ambient") {
          if (!ambientRequested || !settings.musicEnabled || ambientContext !== context) return;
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

export async function startAmbient(): Promise<void> {
  if (suspended) return;
  ambientRequested = true;
  const requestVersion = ++ambientRequestVersion;
  if (!readAppSettings().musicEnabled) return;

  const url = await getAudioUrl("ambient");
  if (
    !url ||
    !ambientRequested ||
    requestVersion !== ambientRequestVersion ||
    !readAppSettings().musicEnabled
  ) {
    return;
  }

  try {
    const context = ambientContext || createContext(false, "ambient");
    ambientContext = context;
    context.loop = true;
    context.volume = AMBIENT_VOLUME;
    context.src = url;
    playSafely(context);
  } catch {
    // Ambient music is deliberately best-effort.
  }
}

export function stopAmbient(): void {
  ambientRequested = false;
  ambientRequestVersion += 1;
  try {
    ambientContext?.stop();
  } catch {
    // Ignore a stale native context.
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
  if (ambientContext) contexts.push(ambientContext);
  ambientContext = null;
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
