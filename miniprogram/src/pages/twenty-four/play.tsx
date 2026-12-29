import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { getCurrentInstance, useDidShow, useLoad, useUnload } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { usePlayObservation } from "../../utils/usePlayObservation";
import {
  MASTERY_KEY,
  REVIEW_KEY,
  readPending,
  packs,
  packNames,
  drawPractice,
  firstStep,
  handKey,
  readMastery,
} from "./practice";
import { addMistake } from "../../domain/training/review";
import { shouldRedirectInvalidGameRun } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import {
  playComplete,
  playCorrect,
  playTap,
  playWrong,
} from "../../services/audio/audioFeedbackService";
import {
  canAppend,
  evaluateExpression,
  GAME_SECONDS,
  generateTimedRound,
  getPointsForAttempt,
  type CardValue,
  type Operator,
  type Token,
} from "./gameLogic";
import {
  abandonTwentyFourRun,
  readTwentyFourRun,
  settleTwentyFourCompletion,
  updateTwentyFourRun,
} from "./run";
import "./index.scss";

type Phase = "playing";

const STORAGE_KEY_PREFIX = "twenty_four_best";
const REWARD_DIFFICULTY = "normal";
const EPSILON = 1e-6;
const OPERATORS: Operator[] = ["+", "-", "*", "/"];

function formatOperator(operator: Operator) {
  if (operator === "*") return "×";
  if (operator === "/") return "÷";
  return operator;
}

function tokenToText(token: Token) {
  if (token.type === "number") return token.label;
  if (token.type === "operator") return formatOperator(token.value);
  return token.value;
}

export default function TwentyFour() {
  const clock = useGameClock();
  usePageShare("pages/twenty-four/index");
  const runId =
    typeof getCurrentInstance().router?.params?.runId === "string"
      ? (getCurrentInstance().router?.params?.runId ?? "")
      : "";
  const practice = !runId && getCurrentInstance().router?.params?.practice === "1";
  const pack = getCurrentInstance().router?.params?.pack;
  const [pending, setPending] = useState(() => readPending(Taro.getStorageSync(REVIEW_KEY)));
  const pool = pack === "review" ? pending : packs[Number(pack)];
  const fractions = practice && getCurrentInstance().router?.params?.pack === "fractions";
  const recent = useRef<string[]>([]);
  const routeRun = useMemo(() => readTwentyFourRun(runId), [runId]);
  usePlayObservation(routeRun);
  const advancing = useRef<number | null>(null);
  const allowSettledRef = useRef(false);

  useEffect(() => {
    if (
      !practice &&
      shouldRedirectInvalidGameRun(runId, routeRun?.status, allowSettledRef.current)
    ) {
      void Taro.redirectTo({ url: "/pages/twenty-four/index" });
    }
  }, [practice, routeRun, runId]);

  const persistedState = routeRun?.payload.state;
  const review = useRef(persistedState?.review ?? []);
  const [round, setRound] = useState(
    () =>
      persistedState?.round ??
      (practice
        ? drawPractice(readMastery(Taro.getStorageSync(MASTERY_KEY)), fractions, [], pool)
        : generateTimedRound()),
  );
  const [phase] = useState<Phase>("playing");
  const [tokens, setTokens] = useState<Token[]>(() => persistedState?.tokens ?? []);
  const [score, setScore] = useState(() => persistedState?.score ?? 0);
  const [solvedCount, setSolvedCount] = useState(() => persistedState?.solvedCount ?? 0);
  const [best, setBest] = useState(0);
  const [timeLeft, setTimeLeft] = useState(() => persistedState?.timeLeft ?? GAME_SECONDS);
  const [feedback, setFeedback] = useState(
    () => persistedState?.feedback ?? "用四张牌和运算符凑出 24",
  );
  const [hintUsed, setHintUsed] = useState(() => persistedState?.hintUsed ?? false);

  const timerRef = useRef<number | null>(null);
  const scoreRef = useRef(persistedState?.score ?? 0);
  const solvedCountRef = useRef(persistedState?.solvedCount ?? 0);
  const startedAtRef = useRef(persistedState?.clockStartedAt ?? routeRun?.payload.startedAt ?? 0);
  const autoStartedRef = useRef(false);

  useEffect(() => {
    scoreRef.current = score;
  }, [score]);
  useEffect(() => {
    solvedCountRef.current = solvedCount;
  }, [solvedCount]);

  const persistRunState = useCallback(
    (
      nextRound: typeof round,
      nextTokens: Token[],
      nextScore: number,
      nextSolvedCount: number,
      nextTimeLeft: number,
      nextHintUsed: boolean,
      nextFeedback: string,
    ) => {
      if (!runId) return;
      updateTwentyFourRun(runId, {
        state: {
          review: review.current,
          round: nextRound,
          tokens: nextTokens,
          score: nextScore,
          solvedCount: nextSolvedCount,
          timeLeft: nextTimeLeft,
          hintUsed: nextHintUsed,
          feedback: nextFeedback,
          clockStartedAt: startedAtRef.current,
        },
      });
    },
    [runId],
  );

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clock.cancel(timerRef.current);
      timerRef.current = null;
    }
  }, [clock]);

  const refreshBest = useCallback(() => {
    const value = Number(
      Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${REWARD_DIFFICULTY}`) ||
        Taro.getStorageSync(STORAGE_KEY_PREFIX),
    );
    setBest(Number.isFinite(value) ? value : 0);
  }, []);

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
      clearTimer();
      if (advancing.current) clock.cancel(advancing.current);
    };
  }, [clearTimer, clock]);

  const finishGame = useCallback(() => {
    clearTimer();
    playComplete();
    const finalScore = scoreRef.current;
    const settlementInput = {
      gameId: "twenty-four",
      score: finalScore,
      durationSeconds: GAME_SECONDS,
      mode: `${GAME_SECONDS}s`,
      difficulty: REWARD_DIFFICULTY,
      outcome: "completed",
    } as const;
    const nextIsNewBest = finalScore > best;
    allowSettledRef.current = true;
    const routeSettlement = settleTwentyFourCompletion(
      runId,
      {
        score: finalScore,
        awardedPoints: 0,
        durationSeconds: GAME_SECONDS,
        solvedCount: solvedCountRef.current,
        isNewBest: nextIsNewBest,
      },
      settlementInput,
    );
    const settlement = routeSettlement?.settlement ?? null;
    if (!settlement) return;
    if (settlement.gauntletHandled) {
      return;
    }

    if (nextIsNewBest) {
      Taro.setStorageSync(`${STORAGE_KEY_PREFIX}_${REWARD_DIFFICULTY}`, finalScore);
      setBest(finalScore);
    }
    void Taro.redirectTo({ url: `/pages/twenty-four/result?runId=${encodeURIComponent(runId)}` });
  }, [best, clearTimer, runId]);

  // Token edits must not restart the countdown.
  useEffect(() => {
    if (practice || phase !== "playing" || !runId || allowSettledRef.current) return;
    timerRef.current = clock.repeat(() => {
      const remaining = GAME_SECONDS - Math.floor((clock.now() - startedAtRef.current) / 1000);
      setTimeLeft(Math.max(0, remaining));
      if (remaining <= 0) {
        if (advancing.current) clock.cancel(advancing.current);
        finishGame();
      }
    }, 1000);
    return clearTimer;
  }, [clearTimer, clock, finishGame, phase, practice, runId]);

  const startGame = useCallback(() => {
    playTap();
    startedAtRef.current = clock.now();
    scoreRef.current = 0;
    solvedCountRef.current = 0;
    const nextRound = generateTimedRound();
    setRound(nextRound);
    setTokens([]);
    setScore(0);
    setSolvedCount(0);
    setTimeLeft(GAME_SECONDS);
    setFeedback("用四张牌和运算符凑出 24");
    setHintUsed(false);
    persistRunState(nextRound, [], 0, 0, GAME_SECONDS, false, "用四张牌和运算符凑出 24");
  }, [clock, persistRunState]);

  const restoreGame = useCallback(() => {
    if (!persistedState) {
      startGame();
      return;
    }
    startedAtRef.current = persistedState.clockStartedAt;
    scoreRef.current = persistedState.score;
    solvedCountRef.current = persistedState.solvedCount;
    setRound(persistedState.round);
    setTokens(persistedState.tokens);
    setScore(persistedState.score);
    setSolvedCount(persistedState.solvedCount);
    setHintUsed(persistedState.hintUsed);
    setFeedback(persistedState.feedback);
    setTimeLeft(
      Math.max(
        0,
        Math.min(
          persistedState.timeLeft,
          GAME_SECONDS - Math.floor((clock.now() - persistedState.clockStartedAt) / 1000),
        ),
      ),
    );
  }, [clock, persistedState, startGame]);

  useEffect(() => {
    if (!routeRun || routeRun.status !== "active" || autoStartedRef.current) return;
    autoStartedRef.current = true;
    restoreGame();
  }, [restoreGame, routeRun]);

  const handleRouteBack = useCallback(() => {
    if (!runId || !routeRun || routeRun.status !== "active") return;
    abandonTwentyFourRun(runId, {
      gameId: "twenty-four",
      score: 0,
      durationSeconds: Math.max(1, Math.round((clock.now() - routeRun.payload.startedAt) / 1_000)),
      mode: `${GAME_SECONDS}s`,
      difficulty: routeRun.payload.difficulty,
      outcome: "interrupted",
    });
  }, [clock, routeRun, runId]);
  useUnload(handleRouteBack);

  function track(done = false) {
    const key = handKey(round);
    const list = readPending(Taro.getStorageSync(REVIEW_KEY)).filter((k) => k !== key);
    if (!done) list.unshift(key);
    Taro.setStorageSync(REVIEW_KEY, list);
    setPending(list);
  }
  const nextRound = () => {
    if (advancing.current) clock.cancel(advancing.current);
    advancing.current = null;
    recent.current = [handKey(round), ...recent.current.slice(0, 3)];
    const remaining = pack === "review" ? readPending(Taro.getStorageSync(REVIEW_KEY)) : pool;
    if (practice && pack === "review" && !remaining?.length) {
      void Taro.navigateBack();
      return;
    }
    const nextGeneratedRound = practice
      ? drawPractice(
          readMastery(Taro.getStorageSync(MASTERY_KEY)),
          fractions,
          recent.current,
          remaining,
        )
      : generateTimedRound();
    setRound(nextGeneratedRound);
    setTokens([]);
    setHintUsed(false);
    setFeedback("继续凑出 24");
    persistRunState(
      nextGeneratedRound,
      [],
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      false,
      "继续凑出 24",
    );
  };

  const showHint = () => {
    if (phase !== "playing") return;
    if (advancing.current) return;
    track();
    setHintUsed(true);
    const step = firstStep(round.solution);
    const nextFeedback =
      !hintUsed && step
        ? `先试试 ${step}，再用剩下两张牌。本题不计分。`
        : `参考解法：${round.solution} = 24。本题不计分。`;
    setFeedback(nextFeedback);
    persistRunState(
      round,
      tokens,
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      true,
      nextFeedback,
    );
  };

  const usedCardIndexes = new Set(
    tokens
      .filter((token): token is Extract<Token, { type: "number" }> => token.type === "number")
      .map((token) => token.cardIndex),
  );

  const expressionText = tokens.map(tokenToText).join(" ");

  const appendCard = (card: CardValue, cardIndex: number) => {
    if (phase !== "playing" || usedCardIndexes.has(cardIndex)) return;
    if (!canAppend(tokens, "number")) return setFeedback("两个数字之间需要运算符");
    const nextTokens: Token[] = [
      ...tokens,
      { type: "number", value: card.value, cardIndex, label: card.label },
    ];
    setTokens(nextTokens);
    persistRunState(
      round,
      nextTokens,
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      hintUsed,
      feedback,
    );
  };

  const appendOperator = (operator: Operator) => {
    if (phase !== "playing") return;
    if (!canAppend(tokens, "operator")) return setFeedback("请先选一张数字牌");
    const nextTokens: Token[] = [...tokens, { type: "operator", value: operator }];
    setTokens(nextTokens);
    persistRunState(
      round,
      nextTokens,
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      hintUsed,
      feedback,
    );
  };

  const appendParen = (value: "(" | ")") => {
    if (phase !== "playing") return;
    if (!canAppend(tokens, value))
      return setFeedback(value === "(" ? "左括号前需要运算符" : "请检查括号和数字是否配对");
    const nextTokens: Token[] = [...tokens, { type: "paren", value }];
    setTokens(nextTokens);
    persistRunState(
      round,
      nextTokens,
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      hintUsed,
      feedback,
    );
  };

  const undo = () => {
    if (phase !== "playing") return;
    const nextTokens = tokens.slice(0, -1);
    setTokens(nextTokens);
    persistRunState(
      round,
      nextTokens,
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      hintUsed,
      feedback,
    );
  };

  const clearExpression = () => {
    if (phase !== "playing") return;
    setTokens([]);
    const nextFeedback = "已清空，重新组合";
    setFeedback(nextFeedback);
    persistRunState(
      round,
      [],
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      hintUsed,
      nextFeedback,
    );
  };

  const submitExpression = () => {
    if (
      advancing.current ||
      (!practice && clock.now() - startedAtRef.current >= GAME_SECONDS * 1000)
    )
      return;
    playTap();
    if (usedCardIndexes.size !== round.cards.length) {
      const nextFeedback = "需要用完四张牌";
      setFeedback(nextFeedback);
      persistRunState(
        round,
        tokens,
        scoreRef.current,
        solvedCountRef.current,
        timeLeft,
        hintUsed,
        nextFeedback,
      );
      return;
    }

    const result = evaluateExpression(tokens);
    if (result === null || !Number.isFinite(result)) {
      const nextFeedback = "表达式还不完整";
      setFeedback(nextFeedback);
      persistRunState(
        round,
        tokens,
        scoreRef.current,
        solvedCountRef.current,
        timeLeft,
        hintUsed,
        nextFeedback,
      );
      return;
    }

    const isCorrect = Math.abs(result - 24) < EPSILON;
    if (isCorrect) {
      playCorrect();
      if (!hintUsed) {
        const mastered = readMastery(Taro.getStorageSync(MASTERY_KEY));
        track(true);
        mastered.add(handKey(round));
        Taro.setStorageSync(MASTERY_KEY, Array.from(mastered));
      }
      if (practice) {
        setSolvedCount((count) => count + 1);
        setFeedback("答对了，准备下一题");
        advancing.current = clock.schedule(nextRound, 650);
        return;
      }
      const roundPoints = getPointsForAttempt(solvedCountRef.current, isCorrect, hintUsed);
      const nextScore = scoreRef.current + roundPoints;
      const nextSolvedCount = solvedCountRef.current + (roundPoints > 0 ? 1 : 0);
      scoreRef.current = nextScore;
      solvedCountRef.current = nextSolvedCount;
      if (roundPoints > 0) {
        const nextFeedback = `正确，获得 ${roundPoints} 分，进入下一题`;
        setScore(nextScore);
        setSolvedCount(nextSolvedCount);
        setFeedback(nextFeedback);
        persistRunState(
          round,
          tokens,
          nextScore,
          nextSolvedCount,
          timeLeft,
          hintUsed,
          nextFeedback,
        );
      } else {
        const nextFeedback = "已完成提示题，进入下一题";
        setScore(nextScore);
        setSolvedCount(nextSolvedCount);
        setFeedback(nextFeedback);
        persistRunState(
          round,
          tokens,
          nextScore,
          nextSolvedCount,
          timeLeft,
          hintUsed,
          nextFeedback,
        );
      }
      advancing.current = clock.schedule(nextRound, 450);
      return;
    }

    track();
    playWrong();
    review.current = addMistake(review.current, {
      prompt: round.cards.map((card) => card.value).join("、") + " 凑 24",
      given: tokens.map(tokenToText).join("") + " ≈ " + Number(result.toFixed(2)),
      expected: round.solution + " = 24",
      note: "这是一种可行解法。",
    });
    const nextFeedback = `当前结果 ${Number(result.toFixed(2))}，还不是 24`;
    setFeedback(nextFeedback);
    persistRunState(
      round,
      tokens,
      scoreRef.current,
      solvedCountRef.current,
      timeLeft,
      hintUsed,
      nextFeedback,
    );
  };

  return (
    <View className="twenty-four-page training-play">
      {phase === "playing" && (
        <View className="tf-play">
          {practice ? (
            <Text className="tf-status-label">
              {pack === "review"
                ? "待巩固 " + pending.length
                : fractions
                  ? "分数难题"
                  : packNames[Number(pack)] || "不限时练习"}{" "}
              · 已完成 {solvedCount} 题 · 不计分
            </Text>
          ) : (
            <View className="tf-status-row">
              <View className="tf-status-card">
                <Text className="tf-status-value">{timeLeft}</Text>
                <Text className="tf-status-label">剩余秒数</Text>
              </View>
              <View className="tf-status-card">
                <Text className="tf-status-value">{score}</Text>
                <Text className="tf-status-label">当前得分</Text>
              </View>
              <View className="tf-status-card">
                <Text className="tf-status-value">{best}</Text>
                <Text className="tf-status-label">最高纪录</Text>
              </View>
            </View>
          )}
          <View className="tf-card-row">
            {round.cards.map((card, index) => (
              <View
                key={`${card.label}-${index}`}
                className={`tf-number-card ${usedCardIndexes.has(index) ? "tf-number-card-used" : ""}`}
                onClick={() => appendCard(card, index)}
              >
                <Text className="tf-number-text">{card.label}</Text>
              </View>
            ))}
          </View>

          <View className="tf-expression-card">
            <Text className="tf-expression-label">表达式</Text>
            <Text
              className={`tf-expression-text ${expressionText ? "" : "tf-expression-placeholder"}`}
            >
              {expressionText || "点击数字和符号开始组合"}
            </Text>
            <Text className="tf-feedback">{feedback}</Text>
          </View>

          <View className="tf-keypad">
            {OPERATORS.map((operator) => (
              <View
                key={operator}
                className="tf-key tf-key-operator"
                onClick={() => appendOperator(operator)}
              >
                <Text className="tf-key-text">{formatOperator(operator)}</Text>
              </View>
            ))}
            <View className="tf-key" onClick={() => appendParen("(")}>
              <Text className="tf-key-text">(</Text>
            </View>
            <View className="tf-key" onClick={() => appendParen(")")}>
              <Text className="tf-key-text">)</Text>
            </View>
            <View className="tf-key tf-key-muted" onClick={undo}>
              <Text className="tf-key-text">退格</Text>
            </View>
            <View className="tf-key tf-key-muted" onClick={clearExpression}>
              <Text className="tf-key-text">清空</Text>
            </View>
          </View>

          <View className="tf-actions">
            <View className="tf-submit-button" onClick={submitExpression}>
              <Text className="tf-submit-button-text">提交答案</Text>
            </View>
            <View
              className="tf-skip-button"
              onClick={() => {
                if (!advancing.current) {
                  track();
                  nextRound();
                }
              }}
            >
              <Text className="tf-skip-button-text">换一题</Text>
            </View>
            <View className="tf-hint-button" onClick={showHint}>
              <Text className="tf-hint-button-text">
                {hintUsed ? "看解法" : practice ? "提示首步" : "提示后不计分"}
              </Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}
