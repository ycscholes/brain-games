import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  scoreWordScrambleQuestion,
  WORD_SCRAMBLE_TOTAL_QUESTIONS,
  type WordScrambleQuestion,
} from "./gameLogic";
import {
  abandonWordScrambleRun,
  readWordScrambleRun,
  settleWordScrambleCompletion,
  updateWordScrambleRun,
  type WordScrambleRun,
  type WordScrambleRunState,
} from "./run";
import "./index.scss";

const STORAGE_KEY_PREFIX = "word_scramble_best";
const FEEDBACK_MS = 850;

export default function WordScramblePlay() {
  usePageShare("pages/word-scramble/index");
  const runId =
    typeof getCurrentInstance().router?.params?.runId === "string"
      ? (getCurrentInstance().router?.params?.runId ?? "")
      : "";
  const [run, setRun] = useState<WordScrambleRun | null>(() => readWordScrambleRun(runId));
  const runRef = useRef(run);
  const stateRef = useRef(run?.payload.state ?? null);
  const finishedRef = useRef(false);
  const initializedRef = useRef(false);
  const answeredRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const submitAnswerRef = useRef<
    (word: string, question?: WordScrambleQuestion, timedOut?: boolean) => void
  >(() => undefined);
  const beginQuestionRef = useRef<(questionIndex: number) => void>(() => undefined);
  useEffect(() => {
    runRef.current = run;
    stateRef.current = run?.payload.state ?? null;
  }, [run]);
  useEffect(() => {
    if (shouldRedirectInvalidGameRun(runId, run?.status))
      void Taro.redirectTo({ url: "/pages/word-scramble/index" });
  }, [run, runId]);
  const clearTimers = useCallback(() => {
    timersRef.current.forEach((timer) => clearTimeout(timer));
    timersRef.current = [];
  }, []);
  const schedule = useCallback((callback: () => void, delay: number) => {
    timersRef.current.push(setTimeout(callback, delay));
  }, []);
  const persist = useCallback(
    (nextState: WordScrambleRunState) => {
      if (!runRef.current) return null;
      const updated = updateWordScrambleRun(runId, { state: nextState });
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
    (finalState: WordScrambleRunState) => {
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
        totalQuestions: WORD_SCRAMBLE_TOTAL_QUESTIONS,
        bestCombo: finalState.bestCombo,
        isNewBest: finalState.score > best,
      };
      const settled = settleWordScrambleCompletion(runId, result, {
        gameId: "word-scramble",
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
      void Taro.redirectTo({
        url: `/pages/word-scramble/result?runId=${encodeURIComponent(runId)}`,
      });
    },
    [clearTimers, runId],
  );
  const submitAnswer = useCallback(
    (word: string, question?: WordScrambleQuestion, timedOut = false) => {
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
      const result = scoreWordScrambleQuestion({
        selectedWord: expired ? "" : word,
        correctWord: currentQuestion.target.word,
        answerMs,
        currentCombo: currentState.combo,
      });
      if (!expired) {
        playTap();
        result.correct ? playCorrect() : playWrong();
      }
      const nextCombo = result.correct ? currentState.combo + 1 : 0;
      const nextState: WordScrambleRunState = {
        ...currentState,
        phase: "feedback",
        review: result.correct
          ? currentState.review
          : addMistake(currentState.review, {
              prompt: `第${currentState.currentIndex + 1}题 · ${currentQuestion.target.hint}`,
              given: expired ? "超时" : word,
              letters: currentQuestion.charChoices.map((item) => item.char),
              expected: currentQuestion.target.word,
            }),
        selectedWord: expired ? "超时" : word,
        lastResult: result,
        score: currentState.score + result.score,
        combo: nextCombo,
        bestCombo: Math.max(currentState.bestCombo, nextCombo),
        correctQuestions: currentState.correctQuestions + (result.correct ? 1 : 0),
      };
      persist(nextState);
      schedule(
        () =>
          nextState.currentIndex >= WORD_SCRAMBLE_TOTAL_QUESTIONS - 1
            ? finishGame(nextState)
            : beginQuestionRef.current(nextState.currentIndex + 1),
        FEEDBACK_MS,
      );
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
      const nextState: WordScrambleRunState = {
        ...currentState,
        phase: "playing",
        currentIndex: questionIndex,
        selectedWord: "",
        selectedCharIds: [],
        isHintVisible: question.hintDelayMs === 0,
        lastResult: null,
        questionStartedAt: Date.now(),
      };
      persist(nextState);
      if (!nextState.isHintVisible)
        schedule(() => {
          const latest = stateRef.current;
          if (latest?.phase === "playing") persist({ ...latest, isHintVisible: true });
        }, question.hintDelayMs);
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
      if (index >= WORD_SCRAMBLE_TOTAL_QUESTIONS) finishGame(state);
      else beginQuestionRef.current(index);
    }
  }, [finishGame, run]);
  useEffect(() => () => clearTimers(), [clearTimers]);
  const handleCharTap = useCallback(
    (choiceId: string) => {
      const currentRun = runRef.current;
      const currentState = stateRef.current;
      const question = currentState?.questions[currentState.currentIndex];
      if (
        !currentRun ||
        !currentState ||
        currentState.phase !== "playing" ||
        !question ||
        currentState.selectedWord ||
        currentState.selectedCharIds.includes(choiceId) ||
        currentState.selectedCharIds.length >= question.target.word.length
      )
        return;
      const nextSelectedCharIds = [...currentState.selectedCharIds, choiceId];
      const nextWord = nextSelectedCharIds
        .map((id) => question.charChoices.find((choice) => choice.id === id)?.char || "")
        .join("");
      if (nextWord.length === question.target.word.length) {
        stateRef.current = { ...currentState, selectedCharIds: nextSelectedCharIds };
        submitAnswerRef.current(nextWord, question);
      } else {
        persist({ ...currentState, selectedCharIds: nextSelectedCharIds });
      }
    },
    [persist],
  );
  const undoChar = useCallback(() => {
    const current = stateRef.current;
    if (!current || current.phase !== "playing" || current.selectedWord) return;
    persist({ ...current, selectedCharIds: current.selectedCharIds.slice(0, -1) });
  }, [persist]);
  const clearSelection = useCallback(() => {
    const current = stateRef.current;
    if (!current || current.phase !== "playing" || current.selectedWord) return;
    persist({ ...current, selectedCharIds: [] });
  }, [persist]);
  const handleUnload = useCallback(() => {
    const activeRun = runRef.current;
    if (!activeRun || activeRun.status !== "active" || finishedRef.current) return;
    clearTimers();
    abandonWordScrambleRun(runId, {
      gameId: "word-scramble",
      score: 0,
      durationSeconds: Math.max(1, Math.round((Date.now() - activeRun.payload.startedAt) / 1000)),
      difficulty: activeRun.payload.difficulty,
      outcome: "interrupted",
    });
  }, [clearTimers, runId]);
  useUnload(handleUnload);
  const state = run?.payload.state ?? null;
  const currentQuestion = state?.questions[state.currentIndex] ?? null;
  const selectedChars = useMemo(
    () =>
      state && currentQuestion
        ? state.selectedCharIds
            .map((id) => currentQuestion.charChoices.find((choice) => choice.id === id)?.char || "")
            .filter(Boolean)
        : [],
    [currentQuestion, state],
  );
  if (!run || run.status !== "active" || !state || !currentQuestion) return null;
  return (
    <View className="word-scramble-page training-play">
      <View className="word-play">
        <QuizStatus
          key={state.currentIndex}
          index={state.currentIndex}
          total={WORD_SCRAMBLE_TOTAL_QUESTIONS}
          score={state.score}
          combo={state.combo}
          limit={currentQuestion.timeLimitMs}
          result={state.lastResult}
          answer={currentQuestion.target.word}
          timedOut={state.selectedWord === "超时"}
        />
        <View className="scramble-card">
          <Text className="question-kicker">{currentQuestion.target.category}</Text>
          <View className="answer-rack">
            {Array.from(currentQuestion.target.word).map((_, index) => (
              <View
                key={`slot-${index}`}
                className={`answer-slot ${selectedChars[index] ? "answer-slot-filled" : ""}`}
              >
                <Text className="answer-slot-text">{selectedChars[index] || ""}</Text>
              </View>
            ))}
          </View>
          <Text className="hint-text">
            {state.isHintVisible ? currentQuestion.target.hint : "先看类别，稍后显示提示"}
          </Text>
          <View className="tool-row">
            <View className="tool-button" onClick={undoChar}>
              <Text className="tool-button-text">撤销</Text>
            </View>
            <View className="tool-button" onClick={clearSelection}>
              <Text className="tool-button-text">清空</Text>
            </View>
          </View>
        </View>
        <View className="char-bank">
          {currentQuestion.charChoices.map((choice) => (
            <View
              key={choice.id}
              className={`char-tile ${state.selectedCharIds.includes(choice.id) ? "char-tile-used" : ""} ${state.phase === "feedback" && choice.isTarget ? "char-tile-answer" : ""}`}
              onClick={() => handleCharTap(choice.id)}
            >
              <Text className="char-text">{choice.char}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
