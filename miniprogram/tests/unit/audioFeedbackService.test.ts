const mockResolveAudioAssetUrl = jest.fn();
const mockReadAppSettings = jest.fn();
type MockAudioContext = {
  options: { useWebAudioImplement: boolean };
  src: string;
  loop: boolean;
  volume: number;
  obeyMuteSwitch: boolean;
  play: jest.Mock;
  stop: jest.Mock;
  destroy: jest.Mock;
  onError: jest.Mock;
};
const mockContexts: MockAudioContext[] = [];
let mockRejectMuteSwitch = false;
let mockPlayResult: unknown;

jest.mock("../../src/config/remoteAssets", () => ({
  resolveAudioAssetUrl: mockResolveAudioAssetUrl,
}));

jest.mock("../../src/utils/trainingStorage", () => ({
  readAppSettings: mockReadAppSettings,
}));

jest.mock("@tarojs/taro", () => ({
  __esModule: true,
  default: {
    createInnerAudioContext: jest.fn((options) => {
      const context = {
        options,
        src: "",
        loop: false,
        volume: 1,
        obeyMuteSwitch: false,
        play: jest.fn(() => mockPlayResult),
        stop: jest.fn(),
        destroy: jest.fn(),
        onError: jest.fn(),
      };
      if (mockRejectMuteSwitch) {
        Object.defineProperty(context, "obeyMuteSwitch", {
          configurable: true,
          get: () => false,
          set: () => {
            throw new Error("obeyMuteSwitch is unsupported in H5");
          },
        });
      }
      mockContexts.push(context);
      return context;
    }),
  },
}));

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("audioFeedbackService", () => {
  beforeEach(() => {
    jest.resetModules();
    mockContexts.length = 0;
    mockRejectMuteSwitch = false;
    mockPlayResult = undefined;
    process.env.TARO_ENV = "weapp";
    mockResolveAudioAssetUrl.mockReset();
    mockResolveAudioAssetUrl.mockImplementation((assetId: string) =>
      Promise.resolve(`https://audio.example/${assetId}.m4a`),
    );
    mockReadAppSettings.mockReturnValue({ soundEnabled: true, musicEnabled: true });
    jest.useFakeTimers().setSystemTime(new Date("2026-07-11T00:00:00.000Z"));
  });

  afterEach(async () => {
    const { resetAudioFeedbackForTests } = await import(
      "../../src/services/audio/audioFeedbackService"
    );
    resetAudioFeedbackForTests();
    jest.useRealTimers();
  });

  test("backgrounding releases contexts and invalidates pending playback even after resume", async () => {
    const audio = await import("../../src/services/audio/audioFeedbackService");
    await audio.startAmbient();
    audio.playCorrect();
    await flushPromises();
    expect(mockContexts).toHaveLength(2);
    audio.playWrong();
    audio.suspendAudio();
    audio.playComplete();
    audio.resumeAudio();
    await flushPromises();
    expect(mockContexts).toHaveLength(2);
    mockContexts.forEach((ctx) => expect(ctx.destroy).toHaveBeenCalledTimes(1));
    audio.playCorrect();
    await flushPromises();
    expect(mockContexts).toHaveLength(3);
    expect(mockContexts[2].play).toHaveBeenCalledTimes(1);
  });

  test("retries a failed cue only once and remembers the working URL", async () => {
    const { playCorrect } = await import("../../src/services/audio/audioFeedbackService");
    playCorrect();
    await flushPromises();
    const context = mockContexts[0];
    const failedUrl = context.src;
    mockResolveAudioAssetUrl.mockResolvedValueOnce("https://backup.example/correct.m4a");
    context.onError.mock.calls[0][0]();
    await flushPromises();
    expect(mockResolveAudioAssetUrl).toHaveBeenLastCalledWith("correct", {
      forceRefresh: true,
      failedUrl,
    });
    expect(context.src).toBe("https://backup.example/correct.m4a");
    expect(context.play).toHaveBeenCalledTimes(2);
    context.onError.mock.calls[0][0]();
    await flushPromises();
    expect(mockResolveAudioAssetUrl).toHaveBeenCalledTimes(2);
    playCorrect();
    await flushPromises();
    expect(context.src).toBe("https://backup.example/correct.m4a");
  });

  test("a delayed retry cannot restart stopped ambient playback", async () => {
    const { startAmbient, stopAmbient } = await import(
      "../../src/services/audio/audioFeedbackService"
    );
    await startAmbient();
    mockResolveAudioAssetUrl.mockResolvedValueOnce("https://backup.example/focus.m4a");
    mockContexts[0].onError.mock.calls[0][0]();
    stopAmbient();
    await flushPromises();
    expect(mockContexts[0].play).toHaveBeenCalledTimes(1);
  });

  test("plays enabled tap feedback once within the throttle window", async () => {
    const { playTap } = await import("../../src/services/audio/audioFeedbackService");

    playTap();
    playTap();
    await flushPromises();

    expect(mockResolveAudioAssetUrl).toHaveBeenCalledWith("tap");
    expect(mockContexts).toHaveLength(1);
    expect(mockContexts[0].options).toEqual({ useWebAudioImplement: true });
    expect(mockContexts[0].obeyMuteSwitch).toBe(true);
    expect(mockContexts[0].play).toHaveBeenCalledTimes(1);
  });

  test("skips unsupported mute-switch configuration in H5 and still plays", async () => {
    process.env.TARO_ENV = "h5";
    mockRejectMuteSwitch = true;
    const { playCorrect } = await import("../../src/services/audio/audioFeedbackService");

    playCorrect();
    await flushPromises();

    expect(mockContexts).toHaveLength(1);
    expect(mockContexts[0].play).toHaveBeenCalledTimes(1);
  });

  test("handles an H5 playback Promise rejection", async () => {
    process.env.TARO_ENV = "h5";
    let rejectPlayback: (reason: Error) => void = () => undefined;
    const playback = new Promise<void>((_resolve, reject) => {
      rejectPlayback = reject;
    });
    const catchPlayback = jest.spyOn(playback, "catch");
    mockPlayResult = playback;
    const { startAmbient } = await import("../../src/services/audio/audioFeedbackService");

    await startAmbient();
    expect(catchPlayback).toHaveBeenCalledTimes(1);

    rejectPlayback(new Error("play() requires a user gesture"));
    await flushPromises();
  });

  test("does not resolve or create a cue context when sound is disabled", async () => {
    mockReadAppSettings.mockReturnValue({ soundEnabled: false, musicEnabled: true });
    const { playCorrect } = await import("../../src/services/audio/audioFeedbackService");

    playCorrect();
    await flushPromises();

    expect(mockResolveAudioAssetUrl).not.toHaveBeenCalled();
    expect(mockContexts).toHaveLength(0);
  });

  test("starts and stops ambient music with an independent non-WebAudio context", async () => {
    const { startAmbient, stopAmbient } = await import(
      "../../src/services/audio/audioFeedbackService"
    );

    await startAmbient();
    expect(mockResolveAudioAssetUrl).toHaveBeenCalledWith("focus");
    expect(mockContexts[0].options).toEqual({ useWebAudioImplement: false });
    expect(mockContexts[0].loop).toBe(true);
    expect(mockContexts[0].volume).toBe(0.18);
    expect(mockContexts[0].play).toHaveBeenCalledTimes(1);

    stopAmbient();
    expect(mockContexts[0].stop).toHaveBeenCalledTimes(1);
  });

  test("only the foreground page controls the loop, even if the previous page unloads late", async () => {
    const { startAmbient, stopAmbient } = await import(
      "../../src/services/audio/audioFeedbackService"
    );
    const home = Symbol();
    const training = Symbol();
    await Promise.all([startAmbient("home", home), startAmbient("home", home)]);
    await startAmbient("home", home);
    expect(mockContexts).toHaveLength(1);
    expect(mockContexts[0].src).toBe("https://audio.example/home.m4a");
    expect(mockContexts[0].play).toHaveBeenCalledTimes(1);

    await startAmbient("focus", training);
    expect(mockContexts[0].stop).toHaveBeenCalledTimes(1);
    expect(mockContexts[0].destroy).toHaveBeenCalledTimes(1);
    stopAmbient(home);
    expect(mockContexts[1].stop).not.toHaveBeenCalled();
    expect(mockContexts[1].src).toBe("https://audio.example/focus.m4a");
    stopAmbient(training);
    expect(mockContexts[1].destroy).toHaveBeenCalledTimes(1);
  });

  test("a slow home request cannot interrupt the gauntlet or its mirror retry", async () => {
    const { startAmbient } = await import("../../src/services/audio/audioFeedbackService");
    let finishHome!: (url: string) => void;
    mockResolveAudioAssetUrl.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishHome = resolve;
      }),
    );
    const pending = startAmbient("home");
    await startAmbient("gauntlet");
    finishHome("https://audio.example/home.m4a");
    await pending;
    expect(mockContexts).toHaveLength(1);
    expect(mockContexts[0].src).toBe("https://audio.example/gauntlet.m4a");
    mockResolveAudioAssetUrl.mockResolvedValueOnce("https://backup.example/gauntlet.m4a");
    mockContexts[0].onError.mock.calls[0][0]();
    await flushPromises();
    expect(mockContexts[0].src).toBe("https://backup.example/gauntlet.m4a");
    expect(mockContexts[0].loop).toBe(true);
  });

  test("music can be disabled independently from cues", async () => {
    mockReadAppSettings.mockReturnValue({ soundEnabled: true, musicEnabled: false });
    const { startAmbient, playTap } = await import("../../src/services/audio/audioFeedbackService");
    await startAmbient("home");
    playTap();
    await flushPromises();
    expect(mockResolveAudioAssetUrl).toHaveBeenCalledTimes(1);
    expect(mockContexts[0].src).toBe("https://audio.example/tap.m4a");
  });

  test("a failed URL can be resolved again on the next visit", async () => {
    mockResolveAudioAssetUrl.mockResolvedValueOnce("");
    const { startAmbient } = await import("../../src/services/audio/audioFeedbackService");

    await startAmbient();
    expect(mockContexts).toHaveLength(0);
    await startAmbient();
    expect(mockContexts).toHaveLength(1);
  });

  test("stops ambient music immediately when music is disabled from settings", async () => {
    const { applyAudioSettings, startAmbient } = await import(
      "../../src/services/audio/audioFeedbackService"
    );

    await startAmbient();
    applyAudioSettings({ musicEnabled: false });

    expect(mockContexts[0].stop).toHaveBeenCalledTimes(1);
  });
});
