import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { getCurrentInstance, useUnload } from "@tarojs/taro";
import { addMistake } from "../../domain/training/review";
import { QuizStatus } from "../../components/QuizStatus";
import { shouldRedirectInvalidGameRun } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import {
  playComplete,
  playCorrect,
  playTap,
  playWrong,
} from "../../services/audio/audioFeedbackService";
import {
  COLOR_TRAP_TOTAL_QUESTIONS,
  scoreColorTrapQuestion,
  type ColorTrapColorId,
  type ColorTrapQuestion,
} from "./gameLogic";
import {
  abandonColorTrapRun,
  readColorTrapRun,
  settleColorTrapCompletion,
  updateColorTrapRun,
  type ColorTrapRun,
  type ColorTrapRunState,
} from "./run";
import "./index.scss";

const STORAGE_KEY_PREFIX = "color_trap_best";
const FEEDBACK_MS = 760;

export default function ColorTrapPlay() {
  usePageShare("pages/color-trap/index");
  const runId =
    typeof getCurrentInstance().router?.params?.runId === "string"
      ? (getCurrentInstance().router?.params?.runId ?? "")
      : "";
  const [run, setRun] = useState<ColorTrapRun | null>(() => readColorTrapRun(runId));
  const runRef = useRef(run);
  const stateRef = useRef(run?.payload.state ?? null);
  const finishedRef = useRef(false);
  const initializedRef = useRef(false);
  const answeredRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const submitAnswerRef = useRef<
    (colorId: ColorTrapColorId | "", question?: ColorTrapQuestion, timedOut?: boolean) => void
  >(() => undefined);
  const beginQuestionRef = useRef<(questionIndex: number) => void>(() => undefined);

  useEffect(() => {
    runRef.current = run;
    stateRef.current = run?.payload.state ?? null;
  }, [run]);

  useEffect(() => {
    if (shouldRedirectInvalidGameRun(runId, run?.status))
      void Taro.redirectTo({ url: "/pages/color-trap/index" });
  }, [run, runId]);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((timer) => clearTimeout(timer));
    timersRef.current = [];
  }, []);

  const schedule = useCallback((callback: () => void, delay: number) => {
    timersRef.current.push(setTimeout(callback, delay));
  }, []);

  const persist = useCallback(
    (nextState: ColorTrapRunState) => {
      if (!runRef.current) return null;
      const updated = updateColorTrapRun(runId, { state: nextState });
      if (updated) {
        runRef.current = updated;
        stateRef.current = nextState;
        setRun(updated);
      }
      return updated;
    },
    [runId],
  );

  const finishGame = useCallback(
    (finalState: ColorTrapRunState) => {
      if (finishedRef.current || !runRef.current) return;
      finishedRef.current = true;
      clearTimers();
      const activeRun = runRef.current;
      const durationSeconds = Math.max(
        1,
        Math.round((Date.now() - activeRun.payload.startedAt) / 1000),
      );
      const best =
        Number(Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${activeRun.payload.difficulty}`) || 0) ||
        0;
      const result = {
        score: finalState.score,
        awardedPoints: 0,
        durationSeconds,
        correctQuestions: finalState.correctQuestions,
        totalQuestions: COLOR_TRAP_TOTAL_QUESTIONS,
        bestCombo: finalState.bestCombo,
        isNewBest: finalState.score > best,
      };
      const settled = settleColorTrapCompletion(runId, result, {
        gameId: "color-trap",
        score: result.score,
        durationSeconds,
        difficulty: activeRun.payload.difficulty,
        outcome: "completed",
      });
      if (!settled) return;
      playComplete();
      if (settled.settlement.gauntletHandled) return;
      if (result.isNewBest)
        Taro.setStorageSync(`${STORAGE_KEY_PREFIX}_${activeRun.payload.difficulty}`, result.score);
      void Taro.redirectTo({ url: `/pages/color-trap/result?runId=${encodeURIComponent(runId)}` });
    },
    [clearTimers, runId],
  );

  const submitAnswer = useCallback(
    (colorId: ColorTrapColorId | "", question?: ColorTrapQuestion, timedOut = false) => {
      const currentRun = runRef.current;
      const currentState = stateRef.current;
      const currentQuestion = question ?? currentState?.questions[currentState.currentIndex];
      if (
        !currentRun ||
        currentRun.status !== "active" ||
        !currentState ||
        currentState.phase !== "playing" ||
        !currentQuestion ||
        answeredRef.current
      )
        return;
      const answerMs = Date.now() - currentState.questionStartedAt;
      const expired = timedOut || answerMs >= currentQuestion.timeLimitMs;
      answeredRef.current = true;
      clearTimers();
      const result = scoreColorTrapQuestion({
        selectedColorId: expired ? "" : colorId,
        correctColorId: currentQuestion.answer,
        answerMs,
        currentCombo: currentState.combo,
      });
      if (!expired) {
        playTap();
        result.correct ? playCorrect() : playWrong();
      }
      const nextState: ColorTrapRunState = {
        ...currentState,
        phase: "feedback",
        review: result.correct
          ? currentState.review
          : addMistake(currentState.review, {
              choices: currentQuestion.options.map((item) => item.label),
              prompt: `第${currentState.currentIndex + 1}题 · ${currentQuestion.inkColor.label}色的“${currentQuestion.wordColor.label}”字`,
              given: expired
                ? "超时"
                : (currentQuestion.options.find((item) => item.id === colorId)?.label ?? "未选"),
              expected:
                currentQuestion.options.find((item) => item.id === currentQuestion.answer)?.label ??
                "",
              note:
                currentQuestion.rule === "ink"
                  ? "看字体颜色，忽略字义。"
                  : "读字义，忽略字体颜色。",
            }),
        selectedColorId: expired ? "" : colorId,
        lastResult: result,
        score: currentState.score + result.score,
        combo: result.correct ? currentState.combo + 1 : 0,
        bestCombo: Math.max(currentState.bestCombo, result.correct ? currentState.combo + 1 : 0),
        correctQuestions: currentState.correctQuestions + (result.correct ? 1 : 0),
      };
      persist(nextState);
      schedule(() => {
        if (nextState.currentIndex >= COLOR_TRAP_TOTAL_QUESTIONS - 1) {
          finishGame(nextState);
        } else {
          beginQuestionRef.current(nextState.currentIndex + 1);
        }
      }, FEEDBACK_MS);
    },
    [clearTimers, finishGame, persist, schedule],
  );
  submitAnswerRef.current = submitAnswer;

  const beginQuestion = useCallback(
    (questionIndex: number) => {
      const currentRun = runRef.current;
      const currentState = stateRef.current;
      if (!currentRun || currentRun.status !== "active" || !currentState) return;
      clearTimers();
      const question = currentState.questions[questionIndex];
      if (!question) return;
      answeredRef.current = false;
      const nextState: ColorTrapRunState = {
        ...currentState,
        phase: "playing",
        currentIndex: questionIndex,
        selectedColorId: "",
        lastResult: null,
        questionStartedAt: Date.now(),
      };
      persist(nextState);
      schedule(() => submitAnswerRef.current("", question, true), question.timeLimitMs);
    },
    [clearTimers, persist, schedule],
  );
  beginQuestionRef.current = beginQuestion;

  useEffect(() => {
    if (!initializedRef.current && run?.status === "active") {
      initializedRef.current = true;
      const state = run.payload.state;
      const index = state.currentIndex + (state.phase === "feedback" ? 1 : 0);
      if (index >= COLOR_TRAP_TOTAL_QUESTIONS) finishGame(state);
      else beginQuestionRef.current(index);
    }
  }, [finishGame, run]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const handleUnload = useCallback(() => {
    const activeRun = runRef.current;
    if (!activeRun || activeRun.status !== "active" || finishedRef.current) return;
    clearTimers();
    abandonColorTrapRun(runId, {
      gameId: "color-trap",
      score: 0,
      durationSeconds: Math.max(1, Math.round((Date.now() - activeRun.payload.startedAt) / 1000)),
      difficulty: activeRun.payload.difficulty,
      outcome: "interrupted",
    });
  }, [clearTimers, runId]);
  useUnload(handleUnload);

  if (!run || run.status !== "active") return null;
  const state = run.payload.state;
  const currentQuestion = state.questions[state.currentIndex];
  if (!currentQuestion) return null;
  return (
    <View className="color-trap-page training-play">
      <View className="trap-play">
        <QuizStatus
          key={state.currentIndex}
          index={state.currentIndex}
          total={COLOR_TRAP_TOTAL_QUESTIONS}
          score={state.score}
          combo={state.combo}
          limit={currentQuestion.timeLimitMs}
          result={state.lastResult}
          answer={
            currentQuestion.options.find((option) => option.id === currentQuestion.answer)?.label +
            "色"
          }
          timedOut={!state.selectedColorId}
        />
        <View className="stimulus-card">
          <Text className="question-kicker">
            {currentQuestion.rule === "ink" ? "选择字体颜色" : "选择文字含义"}
          </Text>
          <Text className="color-word" style={{ color: currentQuestion.inkColor.hex }}>
            {currentQuestion.wordColor.label}
          </Text>
          <Text className="stimulus-copy">
            {currentQuestion.rule === "ink"
              ? "忽略字的意思，只看它显示成什么颜色"
              : "忽略显示颜色，只看这个字写的是什么"}
          </Text>
        </View>
        <View className="option-grid">
          {currentQuestion.options.map((option) => {
            const isSelected = state.selectedColorId === option.id;
            const isAnswer = state.phase === "feedback" && option.id === currentQuestion.answer;
            return (
              <View
                key={option.id}
                className={`option-card ${isSelected ? "option-selected" : ""} ${isAnswer ? "option-answer" : ""}`}
                onClick={() => submitAnswer(option.id)}
              >
                <View className="option-swatch" style={{ backgroundColor: option.hex }} />
                <Text className="option-text">
                  {option.label}
                  {isAnswer ? " ✓" : isSelected ? " ×" : ""}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}
