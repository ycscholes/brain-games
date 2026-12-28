import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { getCurrentInstance, useDidShow, useLoad, useUnload } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { usePlayObservation } from "../../utils/usePlayObservation";
import { practiceAnswer, practiceKey, practiceStart } from "./practice";
import { shouldRedirectInvalidGameRun } from "../../utils/gameRoute";
import { type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import {
  playComplete,
  playCorrect,
  playTap,
  playWrong,
} from "../../services/audio/audioFeedbackService";
import {
  abandonDigitSpanRun,
  readDigitSpanRun,
  settleDigitSpanCompletion,
  updateDigitSpanRun,
  type DigitSpanRunState,
} from "./run";
import "./index.scss";

type Phase = "showing" | "input";

const INITIAL_LENGTH: Record<TrainingDifficulty, number> = {
  normal: 3,
  hard: 4,
};
const REVEAL_MS: Record<TrainingDifficulty, number> = {
  normal: 1000,
  hard: 800,
};
const STORAGE_KEY_PREFIX = "digit_span_best";
const DIGIT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"] as const;

const randomDigit = () => Math.floor(Math.random() * 10).toString();

function buildSequence(length: number): string {
  return Array.from({ length }, () => randomDigit()).join("");
}

export default function DigitSpan() {
  const clock = useGameClock();
  usePageShare("pages/digit-span/index");
  const gauntletPreset = readGameGauntletModePreset();
  const runId =
    typeof getCurrentInstance().router?.params?.runId === "string"
      ? (getCurrentInstance().router?.params?.runId ?? "")
      : "";
  const params = getCurrentInstance().router?.params;
  const practice = !runId && (params?.reverse === "1" || params?.ordered === "1");
  const exercise = params?.ordered === "1" ? "ordered" : "reverse";
  const exerciseLabel = exercise === "ordered" ? "排序" : "倒序";
  const routeRun = useMemo(() => readDigitSpanRun(runId), [runId]);
  usePlayObservation(routeRun);
  const allowSettledRef = useRef(false);

  useEffect(() => {
    if (
      !practice &&
      shouldRedirectInvalidGameRun(runId, routeRun?.status, allowSettledRef.current)
    ) {
      void Taro.redirectTo({ url: "/pages/digit-span/index" });
    }
  }, [practice, routeRun, runId]);

  const persistedState = routeRun?.payload.state;
  const [phase, setPhase] = useState<Phase>(persistedState?.phase ?? "showing");
  const rewardDifficulty: TrainingDifficulty = practice
    ? params?.difficulty === "hard"
      ? "hard"
      : "normal"
    : (routeRun?.payload.difficulty ?? gauntletPreset?.difficulty ?? "normal");
  const basePractice = params?.base === "1";
  const [best, setBest] = useState(0);
  const [score, setScore] = useState(() => persistedState?.score ?? 0);
  const [roundLength, setRoundLength] = useState(
    () => persistedState?.roundLength ?? INITIAL_LENGTH.normal,
  );
  const [sequence, setSequence] = useState(() => persistedState?.sequence ?? "");
  const [currentDigit, setCurrentDigit] = useState(() => persistedState?.currentDigit ?? "");
  const [inputValue, setInputValue] = useState(() => persistedState?.inputValue ?? "");
  const [displayStep, setDisplayStep] = useState(() => persistedState?.displayStep ?? 0);

  const timeoutsRef = useRef<number[]>([]);
  const autoStartedRef = useRef(false);
  const startedAtRef = useRef(persistedState?.clockStartedAt ?? routeRun?.payload.startedAt ?? 0);
  const revealStartedAtRef = useRef(persistedState?.revealStartedAt ?? 0);
  const scoreRef = useRef(persistedState?.score ?? 0);

  useEffect(() => {
    scoreRef.current = score;
  }, [score]);

  const persistRunState = useCallback(
    (state: Omit<DigitSpanRunState, "clockStartedAt" | "revealStartedAt">) => {
      if (!runId) return;
      updateDigitSpanRun(runId, {
        state: {
          ...state,
          clockStartedAt: startedAtRef.current,
          revealStartedAt: revealStartedAtRef.current,
        },
      });
    },
    [runId],
  );

  const clearTimers = useCallback(() => {
    timeoutsRef.current.forEach((timer) => clock.cancel(timer));
    timeoutsRef.current = [];
  }, [clock]);

  const refreshBest = useCallback(() => {
    const value = Number(
      Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${rewardDifficulty}`) ||
        (rewardDifficulty === "normal" ? Taro.getStorageSync(STORAGE_KEY_PREFIX) : 0),
    );
    setBest(Number.isFinite(value) ? value : 0);
  }, [rewardDifficulty]);

  useLoad(() => {
    refreshBest();
  });

  useDidShow(() => {
    refreshBest();
  });

  useEffect(() => {
    refreshBest();
  }, [refreshBest]);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  const finishGame = useCallback(
    (finalScore: number) => {
      clearTimers();
      const durationSeconds = Math.max(1, Math.round((clock.now() - startedAtRef.current) / 1_000));
      const settlementInput = {
        gameId: "digit-span",
        score: finalScore,
        durationSeconds,
        difficulty: rewardDifficulty,
        outcome: "completed",
      } as const;
      const nextIsNewBest = finalScore > best;
      allowSettledRef.current = true;
      const routeSettlement = settleDigitSpanCompletion(
        runId,
        {
          score: finalScore,
          awardedPoints: 0,
          durationSeconds,
          maxLength: finalScore,
          isNewBest: nextIsNewBest,
        },
        settlementInput,
      );
      const settlement = routeSettlement?.settlement ?? null;
      if (!settlement) return;
      playComplete();
      if (settlement.gauntletHandled) {
        return;
      }

      if (nextIsNewBest) {
        Taro.setStorageSync(`${STORAGE_KEY_PREFIX}_${rewardDifficulty}`, finalScore);
        setBest(finalScore);
      }
      void Taro.redirectTo({
        url: `/pages/digit-span/result?runId=${encodeURIComponent(runId)}`,
      });
    },
    [best, clearTimers, clock, rewardDifficulty, runId],
  );

  const startRound = useCallback(
    (length: number, nextScore = scoreRef.current) => {
      clearTimers();

      const nextSequence = buildSequence(length);
      const revealStartedAt = clock.now();
      revealStartedAtRef.current = revealStartedAt;
      setRoundLength(length);
      setSequence(nextSequence);
      setInputValue("");
      setDisplayStep(1);
      setCurrentDigit(nextSequence.charAt(0));
      setPhase("showing");
      persistRunState({
        phase: "showing",
        sequence: nextSequence,
        roundLength: length,
        inputValue: "",
        score: nextScore,
        currentDigit: nextSequence.charAt(0),
        displayStep: 1,
      });

      for (let index = 1; index < nextSequence.length; index += 1) {
        const timer = clock.schedule(() => {
          setDisplayStep(index + 1);
          setCurrentDigit(nextSequence.charAt(index));
          persistRunState({
            phase: "showing",
            sequence: nextSequence,
            roundLength: length,
            inputValue: "",
            score: scoreRef.current,
            currentDigit: nextSequence.charAt(index),
            displayStep: index + 1,
          });
        }, index * REVEAL_MS[rewardDifficulty]);

        timeoutsRef.current.push(timer);
      }

      const doneTimer = clock.schedule(() => {
        setCurrentDigit("");
        setDisplayStep(0);
        setPhase("input");
        persistRunState({
          phase: "input",
          sequence: nextSequence,
          roundLength: length,
          inputValue: "",
          score: scoreRef.current,
          currentDigit: "",
          displayStep: 0,
        });
      }, nextSequence.length * REVEAL_MS[rewardDifficulty]);

      timeoutsRef.current.push(doneTimer);
    },
    [clearTimers, clock, persistRunState, rewardDifficulty],
  );

  const startGame = useCallback(() => {
    playTap();
    startedAtRef.current = clock.now();
    scoreRef.current = 0;
    setScore(0);
    const bestLength =
      practice && !basePractice
        ? Number(Taro.getStorageSync(practiceKey(exercise, rewardDifficulty)))
        : 0;
    startRound(
      practice ? practiceStart(rewardDifficulty, bestLength) : INITIAL_LENGTH[rewardDifficulty],
      0,
    );
  }, [clock, practice, basePractice, exercise, rewardDifficulty, startRound]);

  const restoreGame = useCallback(() => {
    if (!persistedState) {
      startGame();
      return;
    }
    clearTimers();
    startedAtRef.current = persistedState.clockStartedAt;
    revealStartedAtRef.current = persistedState.revealStartedAt;
    scoreRef.current = persistedState.score;
    setPhase(persistedState.phase);
    setScore(persistedState.score);
    setRoundLength(persistedState.roundLength);
    setSequence(persistedState.sequence);
    setInputValue(persistedState.inputValue);
    setCurrentDigit(persistedState.currentDigit);
    setDisplayStep(persistedState.displayStep);

    if (persistedState.phase !== "showing" || !persistedState.sequence) return;

    const revealDuration = REVEAL_MS[rewardDifficulty];
    const elapsed = Math.max(0, clock.now() - persistedState.revealStartedAt);
    const nextIndex = Math.max(1, persistedState.displayStep);
    for (let index = nextIndex; index < persistedState.sequence.length; index += 1) {
      const delay = Math.max(0, index * revealDuration - elapsed);
      const timer = clock.schedule(() => {
        setDisplayStep(index + 1);
        setCurrentDigit(persistedState.sequence.charAt(index));
        persistRunState({
          phase: "showing",
          sequence: persistedState.sequence,
          roundLength: persistedState.roundLength,
          inputValue: "",
          score: scoreRef.current,
          currentDigit: persistedState.sequence.charAt(index),
          displayStep: index + 1,
        });
      }, delay);
      timeoutsRef.current.push(timer);
    }
    const doneDelay = Math.max(0, persistedState.sequence.length * revealDuration - elapsed);
    const doneTimer = clock.schedule(() => {
      setCurrentDigit("");
      setDisplayStep(0);
      setPhase("input");
      persistRunState({
        phase: "input",
        sequence: persistedState.sequence,
        roundLength: persistedState.roundLength,
        inputValue: "",
        score: scoreRef.current,
        currentDigit: "",
        displayStep: 0,
      });
    }, doneDelay);
    timeoutsRef.current.push(doneTimer);
  }, [persistedState, clearTimers, rewardDifficulty, clock, startGame, persistRunState]);

  useEffect(() => {
    if ((!practice && routeRun?.status !== "active") || autoStartedRef.current) return;
    autoStartedRef.current = true;
    restoreGame();
  }, [restoreGame, practice, routeRun]);

  const handleRouteBack = useCallback(() => {
    if (!runId || !routeRun || routeRun.status !== "active") return;
    abandonDigitSpanRun(runId, {
      gameId: "digit-span",
      score: 0,
      durationSeconds: Math.max(1, Math.round((clock.now() - routeRun.payload.startedAt) / 1_000)),
      difficulty: routeRun.payload.difficulty,
      outcome: "interrupted",
    });
  }, [clock, routeRun, runId]);
  useUnload(handleRouteBack);

  const appendDigit = (digit: string) => {
    if (phase !== "input" || inputValue.length >= roundLength) {
      return;
    }

    const nextInputValue = `${inputValue}${digit}`;
    setInputValue(nextInputValue);
    persistRunState({
      phase: "input",
      sequence,
      roundLength,
      inputValue: nextInputValue,
      score: scoreRef.current,
      currentDigit: "",
      displayStep: 0,
    });
  };

  const clearInput = () => {
    if (phase !== "input") {
      return;
    }

    setInputValue("");
    persistRunState({
      phase: "input",
      sequence,
      roundLength,
      inputValue: "",
      score: scoreRef.current,
      currentDigit: "",
      displayStep: 0,
    });
  };

  const deleteLastDigit = () => {
    if (phase !== "input") {
      return;
    }

    const nextInputValue = inputValue.slice(0, -1);
    setInputValue(nextInputValue);
    persistRunState({
      phase: "input",
      sequence,
      roundLength,
      inputValue: nextInputValue,
      score: scoreRef.current,
      currentDigit: "",
      displayStep: 0,
    });
  };

  const submitAnswer = () => {
    if (phase !== "input" || inputValue.length !== roundLength) {
      return;
    }

    const expected = practice ? practiceAnswer(sequence, exercise) : sequence;
    if (inputValue === expected) {
      playCorrect();
      const nextScore = roundLength;
      if (practice) {
        const key = practiceKey(exercise, rewardDifficulty);
        if (nextScore > (Number(Taro.getStorageSync(key)) || 0))
          Taro.setStorageSync(key, nextScore);
      }
      scoreRef.current = nextScore;
      setScore(nextScore);
      startRound(roundLength + 1, nextScore);
      return;
    }

    playWrong();
    if (practice) {
      void Taro.showModal({
        title: `${exerciseLabel}练习 · 已通过 ${score} 位`,
        content: `原序列 ${sequence}\n${exerciseLabel}答案 ${expected}\n你的输入 ${inputValue}`,
        confirmText: "再练本级",
        cancelText: "退出",
      }).then(({ confirm }) => {
        if (confirm) startRound(roundLength, score);
        else void Taro.navigateBack();
      });
      return;
    }
    const finalScore = roundLength > INITIAL_LENGTH[rewardDifficulty] ? roundLength - 1 : 0;
    finishGame(finalScore);
  };

  const renderGame = () => (
    <View className="game-screen">
      <View className="status-row">
        <View className="status-card">
          <Text className="status-value">{roundLength}</Text>
          <Text className="status-label">当前长度</Text>
        </View>
        <View className="status-card">
          <Text className="status-value">{score}</Text>
          <Text className="status-label">已达成绩</Text>
        </View>
        <View className="status-card">
          <Text className="status-value">{practice ? exerciseLabel : best}</Text>
          <Text className="status-label">{practice ? "练习模式" : "历史最高"}</Text>
        </View>
      </View>

      <View className="display-card">
        {phase === "showing" ? (
          <>
            <Text className="phase-label">请专注记住第 {displayStep} 位</Text>
            <Text className="digit-display">{currentDigit}</Text>
          </>
        ) : (
          <>
            <Text className="phase-label">
              {practice
                ? exercise === "ordered"
                  ? "从小到大输入，保留重复数字"
                  : "从最后一位开始，倒序输入"
                : "请输入刚才看到的完整数字串"}
            </Text>
            <View className="input-preview">
              <Text>{inputValue || ""}</Text>
              {!inputValue ? <Text className="placeholder">等待输入</Text> : null}
            </View>
          </>
        )}
      </View>

      {phase === "input" ? (
        <View className="keyboard-card">
          <View className="keyboard-grid">
            {DIGIT_KEYS.slice(0, 9).map((digit) => (
              <View key={digit} className="key" onClick={() => appendDigit(digit)}>
                <Text className="key-text">{digit}</Text>
              </View>
            ))}
            <View className="key key-secondary" onClick={deleteLastDigit}>
              <Text className="key-text">退格</Text>
            </View>
            <View className="key" onClick={() => appendDigit(DIGIT_KEYS[9])}>
              <Text className="key-text">{DIGIT_KEYS[9]}</Text>
            </View>
            <View className="key key-secondary" onClick={clearInput}>
              <Text className="key-text">清除</Text>
            </View>
            <View
              className={`submit-button ${inputValue.length === roundLength ? "" : "submit-button-disabled"}`}
              onClick={submitAnswer}
            >
              <Text className="button-text">
                {inputValue.length === roundLength
                  ? "提交答案"
                  : `还差 ${roundLength - inputValue.length} 位`}
              </Text>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );

  return <View className="digit-span-page training-play">{renderGame()}</View>;
}
