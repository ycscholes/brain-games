import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { getCurrentInstance, useUnload } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { usePlayObservation } from "../../utils/usePlayObservation";
import { boardLength } from "../../utils/boardLength";
import { addMistake, coordinate } from "../../domain/training/review";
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
  applyHidatoCellClick,
  linkGivenCells,
  applyHidatoHint,
  createHidatoLineSegments,
  createHidatoPuzzle,
  createInitialClickState,
  scoreHidatoGame,
  type HidatoCell,
  type HidatoBoardBounds,
  type HidatoClickState,
  type HidatoPuzzle,
} from "./gameLogic";
import { abandonHidatoRun, readHidatoRun, settleHidatoCompletion, updateHidatoRun } from "./run";
import "./index.scss";

type Phase = "playing";

const STORAGE_KEY_PREFIX = "hidato_best";
const HINT_FLASH_MS = 900;

function readBestScore(difficulty: TrainingDifficulty) {
  const value = Number(Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${difficulty}`) || 0);
  return Number.isFinite(value) ? value : 0;
}

export default function HidatoPage() {
  const clock = useGameClock();
  usePageShare("pages/hidato/index");
  const gauntletPreset = readGameGauntletModePreset();
  const runId =
    typeof getCurrentInstance().router?.params?.runId === "string"
      ? (getCurrentInstance().router?.params?.runId ?? "")
      : "";
  const routeRun = useMemo(() => readHidatoRun(runId), [runId]);
  usePlayObservation(routeRun);
  const allowSettledRef = useRef(false);

  useEffect(() => {
    if (shouldRedirectInvalidGameRun(runId, routeRun?.status, allowSettledRef.current)) {
      void Taro.redirectTo({ url: "/pages/hidato/index" });
    }
  }, [routeRun, runId]);

  const phase: Phase = "playing";
  const difficulty: TrainingDifficulty =
    routeRun?.payload.difficulty ?? gauntletPreset?.difficulty ?? "normal";
  const descending = routeRun?.payload.descending;
  const persistedState = routeRun?.payload.state;
  const review = useRef(persistedState?.review ?? []);
  const [puzzle, setPuzzle] = useState<HidatoPuzzle | null>(() => persistedState?.puzzle ?? null);
  const [clickState, setClickState] = useState<HidatoClickState>(
    () => persistedState?.clickState ?? createInitialClickState(),
  );
  const [feedback, setFeedback] = useState("从 1 开始，沿相邻格连接到终点。");
  const [hintValue, setHintValue] = useState<number | null>(null);
  const [lastWrongCellId, setLastWrongCellId] = useState<string | null>(null);
  const [boardBounds, setBoardBounds] = useState<HidatoBoardBounds | null>(null);

  const startedAtRef = useRef(persistedState?.clockStartedAt ?? routeRun?.payload.startedAt ?? 0);
  const finishedRef = useRef(false);
  const autoStartedRef = useRef(false);
  const hintTimerRef = useRef<number | null>(null);
  const wrongTimerRef = useRef<number | null>(null);

  const clickedValueSet = useMemo(
    () => new Set(clickState.clickedValues),
    [clickState.clickedValues],
  );
  const lineSegments = useMemo(
    () =>
      puzzle
        ? createHidatoLineSegments(puzzle, clickState.clickedValues, boardBounds ?? undefined)
        : [],
    [boardBounds, clickState.clickedValues, puzzle],
  );
  const progressPercent = puzzle
    ? Math.round((clickState.clickedValues.length / puzzle.total) * 100)
    : 0;

  const clearTransientTimers = useCallback(() => {
    if (hintTimerRef.current) {
      clock.cancel(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    if (wrongTimerRef.current) {
      clock.cancel(wrongTimerRef.current);
      wrongTimerRef.current = null;
    }
  }, [clock]);

  const persistRunState = useCallback(
    (nextPuzzle: HidatoPuzzle, nextClickState: HidatoClickState) => {
      if (!runId) return;
      updateHidatoRun(runId, {
        state: {
          review: review.current,
          puzzle: nextPuzzle,
          clickState: nextClickState,
          clockStartedAt: startedAtRef.current,
        },
      });
    },
    [runId],
  );

  useEffect(() => {
    return () => {
      clearTransientTimers();
    };
  }, [clearTransientTimers]);

  useEffect(() => {
    if (phase !== "playing" || !puzzle) return undefined;

    const measure = () => {
      Taro.createSelectorQuery()
        .select(".hidato-board")
        .boundingClientRect((rect) => {
          if (!rect || Array.isArray(rect) || rect.width <= 0 || rect.height <= 0) return;
          setBoardBounds({ width: rect.width, height: rect.height });
        })
        .exec();
    };
    const timer = clock.schedule(measure, 0);
    if (process.env.TARO_ENV === "h5") window.addEventListener("resize", measure);

    return () => {
      clock.cancel(timer);
      if (process.env.TARO_ENV === "h5") window.removeEventListener("resize", measure);
    };
  }, [clock, difficulty, phase, puzzle]);

  const finishGame = useCallback(
    (nextState: HidatoClickState) => {
      if (!puzzle || finishedRef.current) return;

      finishedRef.current = true;
      clearTransientTimers();
      playComplete();

      const durationSeconds = Math.max(1, Math.round((clock.now() - startedAtRef.current) / 1000));
      const nextScore = scoreHidatoGame({
        difficulty,
        completed: true,
        elapsedSeconds: durationSeconds,
        mistakeCount: nextState.mistakeCount,
        hintCount: nextState.hintCount,
      });
      const settlementInput = {
        gameId: "hidato",
        score: nextScore,
        durationSeconds,
        difficulty,
        outcome: "completed",
      } as const;
      const isNewBest = nextScore > readBestScore(difficulty);
      allowSettledRef.current = true;
      if (isNewBest) {
        Taro.setStorageSync(`${STORAGE_KEY_PREFIX}_${difficulty}`, nextScore);
      }
      const routeSettlement = runId
        ? settleHidatoCompletion(
            runId,
            {
              score: nextScore,
              awardedPoints: 0,
              durationSeconds,
              moveCount: nextState.clickedValues.length,
              mistakeCount: nextState.mistakeCount,
              hintCount: nextState.hintCount,
              isNewBest,
            },
            settlementInput,
          )
        : null;
      if (!routeSettlement) return;
      if (routeSettlement.settlement.gauntletHandled) return;
      void Taro.redirectTo({ url: `/pages/hidato/result?runId=${encodeURIComponent(runId)}` });
    },
    [clearTransientTimers, clock, difficulty, puzzle, runId],
  );

  const startGame = useCallback(() => {
    playTap();
    clearTransientTimers();
    const nextPuzzle = createHidatoPuzzle(difficulty);
    const nextState =
      difficulty === "hard"
        ? linkGivenCells(nextPuzzle, createInitialClickState())
        : createInitialClickState();

    startedAtRef.current = clock.now();
    finishedRef.current = false;
    setPuzzle(nextPuzzle);
    setClickState(nextState);
    setHintValue(null);
    setLastWrongCellId(null);
    setFeedback(
      difficulty === "hard"
        ? "已知数字自动连线，只需点空格。"
        : descending
          ? "从最大数开始，每步减 1。"
          : "先点击 1，再沿相邻格寻找下一个数字。",
    );
    persistRunState(nextPuzzle, nextState);
  }, [clearTransientTimers, clock, descending, difficulty, persistRunState]);

  const restoreGame = useCallback(() => {
    if (!persistedState) {
      startGame();
      return;
    }
    clearTransientTimers();
    startedAtRef.current = persistedState.clockStartedAt;
    finishedRef.current = false;
    setPuzzle(persistedState.puzzle);
    setClickState(persistedState.clickState);
    setHintValue(null);
    setLastWrongCellId(null);
    setFeedback("已恢复本局，请继续寻找下一个数字。");
  }, [clearTransientTimers, persistedState, startGame]);

  useEffect(() => {
    if (!routeRun || routeRun.status !== "active" || autoStartedRef.current) return;
    autoStartedRef.current = true;
    restoreGame();
  }, [phase, restoreGame, routeRun]);

  const handleRouteBack = useCallback(() => {
    if (!runId || !routeRun || routeRun.status !== "active") return;
    const durationSeconds = Math.max(
      1,
      Math.round((clock.now() - routeRun.payload.startedAt) / 1_000),
    );
    abandonHidatoRun(runId, {
      gameId: "hidato",
      score: 0,
      durationSeconds,
      difficulty: routeRun.payload.difficulty,
      outcome: "interrupted",
    });
  }, [clock, routeRun, runId]);
  useUnload(handleRouteBack);

  const leaveGame = () => {
    handleRouteBack();
    void Taro.navigateBack().catch(() => Taro.redirectTo({ url: "/pages/hidato/index" }));
  };

  const flashWrongCell = (cellId: string) => {
    if (wrongTimerRef.current) {
      clock.cancel(wrongTimerRef.current);
    }
    setLastWrongCellId(cellId);
    wrongTimerRef.current = clock.schedule(() => {
      setLastWrongCellId(null);
    }, 420);
  };

  const label = (value: number) => (descending && puzzle ? puzzle.total + 1 - value : value);
  const handleCellTap = (cell: HidatoCell) => {
    if (!puzzle || phase !== "playing" || finishedRef.current) return;

    if (difficulty === "hard" && cell.given && !puzzle.path[clickState.nextValue - 1]?.given)
      return;
    const result = applyHidatoCellClick(clickState, cell, puzzle.total);
    if (result.correct && difficulty === "hard") {
      result.state = linkGivenCells(puzzle, result.state);
      result.completed = result.state.nextValue > puzzle.total;
    }
    playTap();
    result.correct ? playCorrect() : playWrong();
    setClickState(result.state);
    if (!result.correct) {
      const target = puzzle.cells.find((item) => item.value === clickState.nextValue);
      if (target)
        review.current = addMistake(review.current, {
          prompt: `寻找数字 ${label(clickState.nextValue)}`,
          given: coordinate(cell),
          expected: coordinate(target),
          note: "从左上角开始数，连续数字可以斜向相邻。",
        });
    }
    persistRunState(puzzle, result.state);

    if (!result.correct) {
      flashWrongCell(cell.id);
      setFeedback(`当前要找 ${label(clickState.nextValue)}，这格不是下一步。`);
      return;
    }

    setHintValue(null);
    setLastWrongCellId(null);
    setFeedback(
      result.completed ? "最后一步已连接。" : `继续寻找 ${label(result.state.nextValue)}。`,
    );

    if (result.completed) {
      finishGame(result.state);
    }
  };

  const useHint = () => {
    if (!puzzle || phase !== "playing" || finishedRef.current) return;

    const targetValue = clickState.nextValue;
    const nextState = applyHidatoHint(clickState, hintValue);
    if (nextState === clickState) return;
    setClickState(nextState);
    persistRunState(puzzle, nextState);
    setHintValue(targetValue);
    setFeedback(`请找高亮的 ${label(targetValue)}，提示会减少奖励分。`);

    if (hintTimerRef.current) {
      clock.cancel(hintTimerRef.current);
    }
    hintTimerRef.current = clock.schedule(() => {
      setHintValue(null);
    }, HINT_FLASH_MS);
  };

  const renderCell = (cell: HidatoCell) => {
    const clicked = clickedValueSet.has(cell.value);
    const visible = cell.given || clicked;
    const isHint = hintValue === cell.value;
    const isWrong = lastWrongCellId === cell.id;
    const isStart = cell.value === 1;
    const isEnd = puzzle ? cell.value === puzzle.total : false;

    return (
      <View
        key={cell.id}
        className={`hidato-cell ${cell.given ? "hidato-cell-given" : ""} ${clicked ? "hidato-cell-clicked" : ""} ${isHint ? "hidato-cell-hint" : ""} ${isWrong ? "hidato-cell-wrong" : ""}`}
        onClick={() => handleCellTap(cell)}
      >
        <Text className="hidato-cell-text">{visible ? label(cell.value) : ""}</Text>
        {isStart || isEnd ? (
          <Text className="hidato-cell-mark">{isStart ? "起" : "终"}</Text>
        ) : null}
      </View>
    );
  };

  return (
    <View className="hidato-page training-play">
      {puzzle ? (
        <View className="hidato-play">
          <View className="play-hud">
            <View className="play-hud-main">
              <View className="target-pill">
                <Text className="target-label">寻找</Text>
                <Text className="target-value">
                  {label(Math.min(puzzle.total, clickState.nextValue))}
                </Text>
              </View>
              <View className="progress-block">
                <Text className="progress-label">
                  {puzzle.reasoning
                    ? puzzle.reasoning.branches >= 7
                      ? "交叉推理"
                      : puzzle.reasoning.branches >= 4
                        ? "分段推理"
                        : "顺推"
                    : "进度"}{" "}
                  {progressPercent}%
                </Text>
                <View className="progress-track">
                  <View className="progress-fill" style={{ width: `${progressPercent}%` }} />
                </View>
              </View>
            </View>
            <View className="hud-meta-row">
              <Text className="hud-feedback">{feedback}</Text>
              <View className="hud-counters">
                <Text className="hud-counter">错 {clickState.mistakeCount}</Text>
                <Text className="hud-counter">提示 {clickState.hintCount}</Text>
              </View>
            </View>
          </View>

          <View className="board-shell">
            <View
              className={`hidato-board hidato-board-${difficulty}`}
              style={{
                gridTemplateColumns: `repeat(${puzzle.cols}, 1fr)`,
                gridTemplateRows: `repeat(${puzzle.rows}, ${boardLength(difficulty === "hard" ? 88 : 92)})`,
              }}
            >
              <View className="hidato-line-layer">
                {lineSegments.map((segment) => (
                  <View
                    key={`${segment.fromValue}-${segment.toValue}`}
                    className="hidato-line-segment"
                    style={{
                      left: `${segment.left}px`,
                      top: `${segment.top}px`,
                      width: `${segment.width}px`,
                      transform: `translateY(-50%) rotate(${segment.angle}deg)`,
                    }}
                  />
                ))}
              </View>
              {puzzle.cells.map(renderCell)}
            </View>
          </View>

          <View className="action-row">
            <View className="secondary-button" onClick={useHint}>
              <Text className="secondary-button-text">
                {hintValue === null ? "提示下一步" : "已高亮"}
              </Text>
            </View>
            <View className="secondary-button secondary-button-quiet" onClick={leaveGame}>
              <Text className="secondary-button-text">重新选择</Text>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}
