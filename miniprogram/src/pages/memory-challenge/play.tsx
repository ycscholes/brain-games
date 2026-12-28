import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, View } from "@tarojs/components";
import Taro, { getCurrentInstance, useUnload } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { usePlayObservation } from "../../utils/usePlayObservation";
import { shouldRedirectInvalidGameRun } from "../../utils/gameRoute";
import { resolvePetSpriteUrl } from "../../config/remoteAssets";
import { syncPetData } from "../../utils/petStorage";
import { resolveCustomPetSpriteUrl } from "../../services/custom-pet/customPetService";
import { type TrainingDifficulty, type TrainingRewardPolicy } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { playTap } from "../../services/audio/audioFeedbackService";
import { buildPetDisplayPool } from "../pet/petDisplayPool";
import MemoryChallengePlayPanel from "./components/MemoryChallengePlayPanel";
import {
  addMemoryChallengeRoundScore,
  selectMemoryItem,
  withMemoryLures,
  createNumericOptions,
  createVisualOptions,
  getMemoryChallengeModeRecord,
  getMemoryChallengeRewardCap,
  getNBackTarget,
  getUnlockedPetItems,
  loadPetMemoryItemsFromAssets,
  PET_MOOD_UNLOCK_ORDER,
  type MemoryChallengeItem,
  type MemoryChallengeMode,
  type MemoryChallengeN,
  type MemoryChallengeOption,
} from "./gameLogic";
import {
  abandonMemoryChallengeRun,
  readMemoryChallengeRun,
  settleMemoryChallengeCompletion,
  updateMemoryChallengeRun,
  type MemoryChallengeItemSnapshot,
  type MemoryChallengeOptionSnapshot,
} from "./run";
import "./index.scss";

import { SHAPE_ITEMS } from "./shapes";

type GameState = "memorize" | "playing";

interface HighScoreRecord {
  score: number;
  achievedAt: string;
}

const ANSWER_TIME_SECONDS = 6;
const MEMORIZE_ITEM_MS = 1500;
const FEEDBACK_MS = 500;

const MODE_CONFIG: Record<
  MemoryChallengeMode,
  {
    label: string;
    icon: string;
    description: string;
  }
> = {
  shape: {
    label: "图形",
    icon: "🔷",
    description: "记住抽象图形",
  },
  pet: {
    label: "宠物",
    icon: "🐾",
    description: "记住云端宠物",
  },
  calculation: {
    label: "计算",
    icon: "➕",
    description: "记住算式答案",
  },
};

function getHighScoreKey(mode: MemoryChallengeMode, n: MemoryChallengeN) {
  return `memory_highscore_${mode}_M${n}`;
}

function readHighScore(mode: MemoryChallengeMode, n: MemoryChallengeN): HighScoreRecord | null {
  const raw = Taro.getStorageSync(getHighScoreKey(mode, n));
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as HighScoreRecord;
    return typeof parsed.score === "number" ? parsed : null;
  } catch {
    return null;
  }
}

type ImageProbe = { id: number; url: string; finish: (ok: boolean) => void };

function useImageProbes(clock: ReturnType<typeof useGameClock>) {
  const [probes, setProbes] = useState<ImageProbe[]>([]);
  const nextId = useRef(0);
  const pending = useRef(new Map<number, () => void>());
  useEffect(() => {
    const requests = pending.current;
    return () => {
      requests.forEach((cancel) => cancel());
      requests.clear();
    };
  }, []);

  const preloadImage = useCallback(
    (url: string) =>
      new Promise<boolean>((resolve, reject) => {
        if (clock.isDisposed()) return reject(new Error("Page unloaded"));
        const id = ++nextId.current;
        const finish = (ok: boolean) => {
          if (!pending.current.delete(id)) return;
          clearTimeout(timer);
          setProbes((items) => items.filter((item) => item.id !== id));
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), 8000);
        pending.current.set(id, () => {
          clearTimeout(timer);
          reject(new Error("Page unloaded"));
        });
        setProbes((items) => [...items, { id, url, finish }]);
      }),
    [clock],
  );
  return { probes, preloadImage };
}

async function resolvePetItems(
  preloadImage: (url: string) => Promise<boolean>,
): Promise<MemoryChallengeItem[]> {
  const petData = syncPetData({ markChanged: false });
  const pets = buildPetDisplayPool(petData);
  return loadPetMemoryItemsFromAssets(
    pets,
    PET_MOOD_UNLOCK_ORDER,
    (assetRef, skin, mood, options) =>
      assetRef.kind === "custom"
        ? resolveCustomPetSpriteUrl(assetRef.customAssetId, mood, options)
        : resolvePetSpriteUrl(skin, mood, options),
    preloadImage,
  );
}

function getRewardDifficulty(n: MemoryChallengeN): TrainingDifficulty {
  return n >= 3 ? "hard" : "normal";
}

function getRewardPolicy(mode: MemoryChallengeMode, n: MemoryChallengeN): TrainingRewardPolicy {
  return {
    applyDifficultyMultiplier: false,
    maxPoints: getMemoryChallengeRewardCap(mode, n),
  };
}

function snapshotItem(item: MemoryChallengeItem): MemoryChallengeItemSnapshot {
  return {
    id: item.id,
    prompt: item.prompt,
    answerId: item.answerId,
    answerLabel: item.answerLabel,
    petMood: item.petMood,
  };
}

function restoreItem(
  snapshot: MemoryChallengeItemSnapshot | null,
  itemPool: MemoryChallengeItem[],
): MemoryChallengeItem | null {
  if (!snapshot) return null;
  return (
    itemPool.find((item) => item.id === snapshot.id || item.answerId === snapshot.answerId) ?? {
      ...snapshot,
      petMood: snapshot.petMood as MemoryChallengeItem["petMood"],
    }
  );
}

function restoreOption(
  snapshot: MemoryChallengeOptionSnapshot,
  itemPool: MemoryChallengeItem[],
): MemoryChallengeOption {
  const item = itemPool.find(
    (candidate) => candidate.answerId === snapshot.id || candidate.id === snapshot.id,
  );
  return {
    ...snapshot,
    imageSrc: item?.imageSrc,
  };
}

export default function MemoryChallenge() {
  const clock = useGameClock();
  usePageShare("pages/memory-challenge/index");
  const gauntletPreset = readGameGauntletModePreset();
  const presetMode = gauntletPreset?.memoryMode ?? "shape";
  const presetN: MemoryChallengeN = gauntletPreset?.memoryN === "3" ? 3 : 1;
  const runId =
    typeof getCurrentInstance().router?.params?.runId === "string"
      ? (getCurrentInstance().router?.params?.runId ?? "")
      : "";
  const routeRun = useMemo(() => readMemoryChallengeRun(runId), [runId]);
  usePlayObservation(routeRun);
  const allowSettledRef = useRef(false);

  useEffect(() => {
    if (shouldRedirectInvalidGameRun(runId, routeRun?.status, allowSettledRef.current)) {
      void Taro.redirectTo({ url: "/pages/memory-challenge/index" });
    }
  }, [routeRun, runId]);

  const mode: MemoryChallengeMode = routeRun?.payload.mode ?? presetMode;
  const memoryN: MemoryChallengeN = routeRun?.payload.n ?? presetN;
  const persistedState = routeRun?.payload.state;
  const initialStaticPool = mode === "shape" ? SHAPE_ITEMS : [];
  const [gameState, setGameState] = useState<GameState>(persistedState?.gameState ?? "memorize");
  const [score, setScore] = useState(() => persistedState?.score ?? 0);
  const [round, setRound] = useState(() => persistedState?.round ?? 1);
  const [timeLeft, setTimeLeft] = useState(() => persistedState?.timeLeft ?? ANSWER_TIME_SECONDS);
  const [currentItem, setCurrentItem] = useState<MemoryChallengeItem | null>(() =>
    restoreItem(persistedState?.currentItem ?? null, initialStaticPool),
  );
  const [targetItem, setTargetItem] = useState<MemoryChallengeItem | null>(() =>
    restoreItem(persistedState?.targetItem ?? null, initialStaticPool),
  );
  const [memorizeIndex, setMemorizeIndex] = useState(() => persistedState?.memorizeIndex ?? 0);
  const [options, setOptions] = useState<MemoryChallengeOption[]>(() =>
    (persistedState?.options ?? []).map((option) => restoreOption(option, initialStaticPool)),
  );
  const [feedback, setFeedback] = useState<"none" | "correct" | "wrong">(
    () => persistedState?.feedback ?? "none",
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    () => persistedState?.selectedId ?? null,
  );
  const { probes, preloadImage } = useImageProbes(clock);
  const [petLoadFailed, setPetLoadFailed] = useState(false);
  const [isLoadingPets, setIsLoadingPets] = useState(false);
  const [petItems, setPetItems] = useState<MemoryChallengeItem[]>([]);

  const timerRef = useRef<number | null>(null);
  const timeoutRefs = useRef<number[]>([]);
  const historyRef = useRef<MemoryChallengeItem[]>(
    (persistedState?.history ?? [])
      .map((item) => restoreItem(item, initialStaticPool))
      .filter((item): item is MemoryChallengeItem => Boolean(item)),
  );
  const scoreRef = useRef(persistedState?.score ?? 0);
  const correctCountRef = useRef(persistedState?.correctCount ?? 0);
  const finishedRef = useRef(false);
  const activeModeRef = useRef<MemoryChallengeMode>(mode);
  const activeNRef = useRef<MemoryChallengeN>(memoryN);
  const activePoolRef = useRef<MemoryChallengeItem[]>(initialStaticPool);
  const allPetItemsRef = useRef<MemoryChallengeItem[]>([]);
  const startedAtRef = useRef(persistedState?.clockStartedAt ?? routeRun?.payload.startedAt ?? 0);
  const answerStartedAtRef = useRef(persistedState?.answerStartedAt ?? 0);
  const autoStartedRef = useRef(false);
  const restoredTransientRef = useRef(false);

  const persistRunState = useCallback(
    (state: {
      history: MemoryChallengeItem[];
      currentItem: MemoryChallengeItem | null;
      targetItem: MemoryChallengeItem | null;
      options: MemoryChallengeOption[];
      gameState: GameState;
      round: number;
      memorizeIndex: number;
      score: number;
      correctCount: number;
      timeLeft: number;
      selectedId: string | null;
      feedback: "none" | "correct" | "wrong";
    }) => {
      if (!runId) return;
      updateMemoryChallengeRun(runId, {
        state: {
          history: state.history.map(snapshotItem),
          currentItem: state.currentItem ? snapshotItem(state.currentItem) : null,
          targetItem: state.targetItem ? snapshotItem(state.targetItem) : null,
          options: state.options.map((option) => ({
            id: option.id,
            label: option.label,
          })),
          gameState: state.gameState,
          round: state.round,
          memorizeIndex: state.memorizeIndex,
          score: state.score,
          correctCount: state.correctCount,
          timeLeft: state.timeLeft,
          selectedId: state.selectedId,
          feedback: state.feedback,
          clockStartedAt: startedAtRef.current,
          answerStartedAt: answerStartedAtRef.current,
        },
      });
    },
    [runId],
  );

  const clearTimers = useCallback(() => {
    if (timerRef.current) {
      clock.cancel(timerRef.current);
      timerRef.current = null;
    }
    timeoutRefs.current.forEach((timeout) => clock.cancel(timeout));
    timeoutRefs.current = [];
  }, [clock]);

  const schedule = useCallback(
    (callback: () => void, delayMs: number) => {
      const timeout = clock.schedule(callback, delayMs);
      timeoutRefs.current.push(timeout);
    },
    [clock],
  );

  useEffect(() => clearTimers, [clearTimers]);

  const lures = routeRun?.payload.lures;
  const buildOptions = useCallback(
    (
      selectedMode: MemoryChallengeMode,
      target: MemoryChallengeItem,
      history: MemoryChallengeItem[],
    ) => {
      const choices =
        selectedMode === "calculation"
          ? createNumericOptions(Number(target.answerId))
          : createVisualOptions(target, activePoolRef.current);
      return lures
        ? withMemoryLures(
            choices,
            target,
            history,
            correctCountRef.current < 3 ? 1 : correctCountRef.current < 8 ? 2 : 3,
          )
        : choices;
    },
    [lures],
  );

  const startPlaying = useCallback(
    (currentHistory: MemoryChallengeItem[]) => {
      const selectedMode = activeModeRef.current;
      const selectedN = activeNRef.current;
      const nextItem = selectMemoryItem(selectedMode, activePoolRef.current, currentHistory);
      const nextHistory = [...currentHistory.slice(-selectedN - 1), nextItem];
      const target = getNBackTarget(nextHistory, selectedN);
      if (!target) return;

      historyRef.current = nextHistory;
      answerStartedAtRef.current = clock.now();
      const nextOptions = buildOptions(selectedMode, target, nextHistory);
      setCurrentItem(nextItem);
      setTargetItem(target);
      setOptions(nextOptions);
      setGameState("playing");
      setFeedback("none");
      setSelectedId(null);
      setTimeLeft(ANSWER_TIME_SECONDS);
      persistRunState({
        history: nextHistory,
        currentItem: nextItem,
        targetItem: target,
        options: nextOptions,
        gameState: "playing",
        round,
        memorizeIndex: selectedN - 1,
        score: scoreRef.current,
        correctCount: correctCountRef.current,
        timeLeft: ANSWER_TIME_SECONDS,
        selectedId: null,
        feedback: "none",
      });
    },
    [buildOptions, clock, persistRunState, round],
  );

  const beginSession = useCallback(
    (
      selectedMode: MemoryChallengeMode,
      selectedN: MemoryChallengeN,
      itemPool: MemoryChallengeItem[],
    ) => {
      clearTimers();
      activeModeRef.current = selectedMode;
      activeNRef.current = selectedN;
      const initialPool = selectedMode === "pet" ? getUnlockedPetItems(itemPool, 0) : itemPool;
      activePoolRef.current = initialPool;
      allPetItemsRef.current = selectedMode === "pet" ? itemPool : [];
      finishedRef.current = false;
      startedAtRef.current = clock.now();
      answerStartedAtRef.current = 0;
      scoreRef.current = 0;
      correctCountRef.current = 0;

      const initialItems: MemoryChallengeItem[] = [];
      for (let i = 0; i < selectedN; i++)
        initialItems.push(selectMemoryItem(selectedMode, initialPool, initialItems));

      historyRef.current = initialItems;
      setScore(0);
      setRound(1);
      setMemorizeIndex(0);
      setCurrentItem(initialItems[0]);
      setTargetItem(null);
      setOptions([]);
      setGameState("memorize");
      setFeedback("none");
      setSelectedId(null);
      persistRunState({
        history: initialItems,
        currentItem: initialItems[0],
        targetItem: null,
        options: [],
        gameState: "memorize",
        round: 1,
        memorizeIndex: 0,
        score: 0,
        correctCount: 0,
        timeLeft: ANSWER_TIME_SECONDS,
        selectedId: null,
        feedback: "none",
      });

      let index = 0;
      const showNextItem = () => {
        index += 1;
        if (index < selectedN) {
          setMemorizeIndex(index);
          setCurrentItem(initialItems[index]);
          persistRunState({
            history: initialItems,
            currentItem: initialItems[index],
            targetItem: null,
            options: [],
            gameState: "memorize",
            round: 1,
            memorizeIndex: index,
            score: scoreRef.current,
            correctCount: correctCountRef.current,
            timeLeft: ANSWER_TIME_SECONDS,
            selectedId: null,
            feedback: "none",
          });
          schedule(showNextItem, MEMORIZE_ITEM_MS);
          return;
        }
        schedule(() => startPlaying(initialItems), MEMORIZE_ITEM_MS);
      };

      schedule(showNextItem, MEMORIZE_ITEM_MS);
    },
    [clearTimers, clock, persistRunState, schedule, startPlaying],
  );

  const startGame = useCallback(async () => {
    playTap();
    if (isLoadingPets) return;

    if (mode !== "pet") {
      beginSession(mode, memoryN, mode === "shape" ? SHAPE_ITEMS : []);
      return;
    }

    setIsLoadingPets(true);
    try {
      const resolvedItems = petItems.length > 0 ? petItems : await resolvePetItems(preloadImage);
      if (clock.isDisposed()) return;
      setPetItems(resolvedItems);
      beginSession(mode, memoryN, resolvedItems);
    } catch {
      if (!clock.isDisposed()) setPetLoadFailed(true);
    } finally {
      if (!clock.isDisposed()) setIsLoadingPets(false);
    }
  }, [beginSession, clock, isLoadingPets, memoryN, mode, petItems, preloadImage]);

  const restoreGame = useCallback(async () => {
    if (!persistedState) {
      await startGame();
      return;
    }

    clearTimers();
    setIsLoadingPets(mode === "pet");
    try {
      const resolvedItems =
        mode === "pet"
          ? petItems.length > 0
            ? petItems
            : await resolvePetItems(preloadImage)
          : [];
      if (clock.isDisposed()) return;
      if (mode === "pet") setPetItems(resolvedItems);
      const pool = mode === "shape" ? SHAPE_ITEMS : mode === "pet" ? resolvedItems : [];
      const restoredHistory = persistedState.history
        .map((item) => restoreItem(item, pool))
        .filter((item): item is MemoryChallengeItem => Boolean(item));
      if (restoredHistory.length === 0) {
        await startGame();
        return;
      }

      activeModeRef.current = mode;
      activeNRef.current = memoryN;
      activePoolRef.current =
        mode === "pet" ? getUnlockedPetItems(pool, persistedState.correctCount) : pool;
      allPetItemsRef.current = mode === "pet" ? pool : [];
      historyRef.current = restoredHistory;
      scoreRef.current = persistedState.score;
      correctCountRef.current = persistedState.correctCount;
      startedAtRef.current = persistedState.clockStartedAt;
      answerStartedAtRef.current = persistedState.answerStartedAt;
      finishedRef.current = false;

      const restoredCurrentItem = restoreItem(persistedState.currentItem, pool);
      const restoredTargetItem = restoreItem(persistedState.targetItem, pool);
      const restoredOptions = persistedState.options.map((option) => restoreOption(option, pool));
      const restoredTimeLeft =
        persistedState.gameState === "playing" && persistedState.answerStartedAt > 0
          ? Math.max(
              0,
              Math.min(
                persistedState.timeLeft,
                ANSWER_TIME_SECONDS - (clock.now() - persistedState.answerStartedAt) / 1000,
              ),
            )
          : persistedState.timeLeft;

      setScore(persistedState.score);
      setRound(persistedState.round);
      setMemorizeIndex(persistedState.memorizeIndex);
      setCurrentItem(restoredCurrentItem);
      setTargetItem(restoredTargetItem);
      setOptions(restoredOptions);
      setGameState(persistedState.gameState);
      setFeedback(persistedState.feedback);
      setSelectedId(persistedState.selectedId);
      setTimeLeft(restoredTimeLeft);
      restoredTransientRef.current =
        persistedState.gameState === "playing" && persistedState.feedback !== "none";

      if (persistedState.gameState === "memorize") {
        let index = persistedState.memorizeIndex;
        const showNextItem = () => {
          index += 1;
          if (index < memoryN) {
            setMemorizeIndex(index);
            setCurrentItem(restoredHistory[index]);
            persistRunState({
              history: restoredHistory,
              currentItem: restoredHistory[index],
              targetItem: null,
              options: [],
              gameState: "memorize",
              round: persistedState.round,
              memorizeIndex: index,
              score: scoreRef.current,
              correctCount: correctCountRef.current,
              timeLeft: ANSWER_TIME_SECONDS,
              selectedId: null,
              feedback: "none",
            });
            schedule(showNextItem, MEMORIZE_ITEM_MS);
            return;
          }
          startPlaying(restoredHistory);
        };
        schedule(showNextItem, MEMORIZE_ITEM_MS);
      }
    } catch {
      if (!clock.isDisposed()) setPetLoadFailed(true);
    } finally {
      if (!clock.isDisposed()) setIsLoadingPets(false);
    }
  }, [
    persistedState,
    clearTimers,
    mode,
    startGame,
    petItems,
    preloadImage,
    memoryN,
    clock,
    schedule,
    startPlaying,
    persistRunState,
  ]);

  useEffect(() => {
    if (!routeRun || routeRun.status !== "active" || autoStartedRef.current || isLoadingPets)
      return;
    autoStartedRef.current = true;
    void restoreGame();
  }, [gameState, isLoadingPets, restoreGame, routeRun]);

  const updateHighScore = useCallback(
    (finalScore: number, selectedMode: MemoryChallengeMode, selectedN: MemoryChallengeN) => {
      const currentRecord = readHighScore(selectedMode, selectedN);
      if (!currentRecord || finalScore > currentRecord.score) {
        const nextRecord: HighScoreRecord = {
          score: finalScore,
          achievedAt: new Date().toISOString(),
        };
        Taro.setStorageSync(getHighScoreKey(selectedMode, selectedN), JSON.stringify(nextRecord));
        return true;
      }
      return false;
    },
    [],
  );

  const handleGameOver = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearTimers();

    const selectedMode = activeModeRef.current;
    const selectedN = activeNRef.current;
    const finalScore = scoreRef.current;
    const rewardDifficulty = getRewardDifficulty(selectedN);
    const rewardPolicy = getRewardPolicy(selectedMode, selectedN);
    const durationSeconds = Math.max(1, Math.round((clock.now() - startedAtRef.current) / 1000));
    const settlementInput = {
      gameId: "memory-challenge",
      score: finalScore,
      mode: getMemoryChallengeModeRecord(selectedMode, selectedN),
      difficulty: rewardDifficulty,
      durationSeconds,
      rewardPolicy,
      outcome: "completed",
    } as const;
    const isNewBest = updateHighScore(finalScore, selectedMode, selectedN);
    allowSettledRef.current = true;
    const routeSettlement = runId
      ? settleMemoryChallengeCompletion(
          runId,
          {
            score: finalScore,
            awardedPoints: 0,
            durationSeconds,
            correctCount: correctCountRef.current,
            level: round,
            isNewBest,
          },
          settlementInput,
        )
      : null;
    if (!routeSettlement) return;
    if (routeSettlement.settlement.gauntletHandled) return;
    void Taro.redirectTo({
      url: `/pages/memory-challenge/result?runId=${encodeURIComponent(runId)}`,
    });
  }, [clearTimers, clock, round, runId, updateHighScore]);

  const handleRouteBack = useCallback(() => {
    if (!runId || !routeRun || routeRun.status !== "active") return;
    abandonMemoryChallengeRun(runId, {
      gameId: "memory-challenge",
      score: 0,
      durationSeconds: Math.max(1, Math.round((clock.now() - routeRun.payload.startedAt) / 1_000)),
      mode: `${routeRun.payload.mode}-${routeRun.payload.n}back`,
      difficulty: routeRun.payload.difficulty,
      outcome: "interrupted",
      rewardPolicy: getRewardPolicy(routeRun.payload.mode, routeRun.payload.n),
    });
  }, [clock, routeRun, runId]);
  useUnload(handleRouteBack);

  const nextRound = useCallback(() => {
    const selectedMode = activeModeRef.current;
    const selectedN = activeNRef.current;
    const nextItem = selectMemoryItem(selectedMode, activePoolRef.current, historyRef.current);
    const nextHistory = [...historyRef.current.slice(-selectedN - 1), nextItem];
    const target = getNBackTarget(nextHistory, selectedN);
    if (!target) return;

    historyRef.current = nextHistory;
    answerStartedAtRef.current = clock.now();
    const nextOptions = buildOptions(selectedMode, target, nextHistory);
    const nextRoundNumber = round + 1;
    setCurrentItem(nextItem);
    setTargetItem(target);
    setOptions(nextOptions);
    setRound(nextRoundNumber);
    setFeedback("none");
    setSelectedId(null);
    setTimeLeft(ANSWER_TIME_SECONDS);
    persistRunState({
      history: nextHistory,
      currentItem: nextItem,
      targetItem: target,
      options: nextOptions,
      gameState: "playing",
      round: nextRoundNumber,
      memorizeIndex: activeNRef.current - 1,
      score: scoreRef.current,
      correctCount: correctCountRef.current,
      timeLeft: ANSWER_TIME_SECONDS,
      selectedId: null,
      feedback: "none",
    });
  }, [buildOptions, clock, persistRunState, round]);

  useEffect(() => {
    if (!restoredTransientRef.current || gameState !== "playing" || feedback === "none") {
      return undefined;
    }
    restoredTransientRef.current = false;
    const timeout = clock.schedule(() => {
      if (feedback === "wrong") {
        handleGameOver();
      } else {
        nextRound();
      }
    }, FEEDBACK_MS);
    return () => clock.cancel(timeout);
  }, [clock, feedback, gameState, handleGameOver, nextRound]);

  useEffect(() => {
    if ((mode === "pet" && !petItems.length) || gameState !== "playing" || feedback !== "none") {
      if (timerRef.current) {
        clock.cancel(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    timerRef.current = clock.repeat(() => {
      setTimeLeft((current) => {
        if (current <= 0.1) {
          handleGameOver();
          return 0;
        }
        return current - 0.1;
      });
    }, 100);

    return () => {
      if (timerRef.current) {
        clock.cancel(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [clock, feedback, gameState, handleGameOver, mode, petItems]);

  const handleSelect = useCallback(
    (id: string) => {
      if (gameState !== "playing" || feedback !== "none" || !targetItem) return;

      setSelectedId(id);
      if (id !== targetItem.answerId) {
        setFeedback("wrong");
        persistRunState({
          history: historyRef.current,
          currentItem,
          targetItem,
          options,
          gameState,
          round,
          memorizeIndex,
          score: scoreRef.current,
          correctCount: correctCountRef.current,
          timeLeft,
          selectedId: id,
          feedback: "wrong",
        });
        schedule(handleGameOver, FEEDBACK_MS);
        return;
      }

      const nextScore = addMemoryChallengeRoundScore(
        scoreRef.current,
        activeModeRef.current,
        activeNRef.current,
      );
      scoreRef.current = nextScore;
      setScore(nextScore);
      const nextCorrectCount = correctCountRef.current + 1;
      correctCountRef.current = nextCorrectCount;
      if (activeModeRef.current === "pet") {
        activePoolRef.current = getUnlockedPetItems(allPetItemsRef.current, nextCorrectCount);
      }
      setFeedback("correct");
      persistRunState({
        history: historyRef.current,
        currentItem,
        targetItem,
        options,
        gameState,
        round,
        memorizeIndex,
        score: nextScore,
        correctCount: nextCorrectCount,
        timeLeft,
        selectedId: id,
        feedback: "correct",
      });
      schedule(nextRound, FEEDBACK_MS);
    },
    [
      currentItem,
      feedback,
      gameState,
      handleGameOver,
      memorizeIndex,
      nextRound,
      options,
      persistRunState,
      round,
      schedule,
      targetItem,
      timeLeft,
    ],
  );

  const statusText =
    gameState === "memorize"
      ? `请记住第 ${memorizeIndex + 1}/${memoryN} 题`
      : mode === "pet" && memoryN === 1
        ? "上一题出现的是哪只宠物？"
        : mode === "calculation"
          ? `选出往前数第 ${memoryN} 题的答案`
          : `选出往前数第 ${memoryN} 题的内容`;

  return (
    <View className="game-container training-play">
      {probes.map(({ id, url, finish }) => (
        <Image
          key={id}
          style={{ position: "absolute", width: "1px", height: "1px", opacity: 0 }}
          src={url}
          lazyLoad={false}
          onLoad={() => finish(true)}
          onError={() => finish(false)}
        />
      ))}
      {isLoadingPets && <View>正在加载宠物图片…</View>}
      {petLoadFailed && !isLoadingPets && (
        <View
          onClick={() => {
            setPetLoadFailed(false);
            void restoreGame();
          }}
        >
          宠物图片加载失败，点击重试
        </View>
      )}
      {!petLoadFailed &&
        !isLoadingPets &&
        (gameState === "memorize" || gameState === "playing") &&
        currentItem && (
          <MemoryChallengePlayPanel
            gameState={gameState}
            modeIcon={MODE_CONFIG[activeModeRef.current].icon}
            round={round}
            score={score}
            statusText={statusText}
            currentItem={currentItem}
            timeLeft={timeLeft}
            answerTimeSeconds={ANSWER_TIME_SECONDS}
            options={options}
            selectedId={selectedId}
            feedback={feedback}
            onSelect={handleSelect}
          />
        )}
    </View>
  );
}
