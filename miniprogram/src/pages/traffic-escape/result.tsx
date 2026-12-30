import { useEffect, useState } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import RouteReview from "./RouteReview";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { usePageShare } from "../../utils/share";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { levelOf, chapterOf, chapters, total, readCampaign } from "./campaign";
import { isRandomPuzzle } from "./random";
import {
  startRandom,
  startLevel,
  nextRouteIndex,
  createTrafficEscapeRun,
  readTrafficEscapeRun,
} from "./run";

export default function TrafficEscapeResult() {
  usePageShare("pages/traffic-escape/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readTrafficEscapeRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result)
      void Taro.redirectTo({ url: "/pages/traffic-escape/index" });
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const { result } = run;
  const benchmark = run.payload.puzzle.solutionMoves.length;
  const level = levelOf(run.payload.puzzle.id);
  const random = isRandomPuzzle(run.payload.puzzle.id);
  const chapter = chapters[chapterOf(level)];
  const summary =
    level === total
      ? `全部通关 · 完美 ${readCampaign().perfect} / ${total} 关`
      : level % 10 === 0
        ? `第 ${level} 关 · ${chapter} 全章完成`
        : `第 ${level} 关通过 · ${chapter}`;
  const levels = () => void Taro.redirectTo({ url: "/pages/traffic-escape/levels" });
  const restart = () => {
    if (random) {
      void replaceWithGamePlay("traffic-escape", startRandom().runId, {});
      return;
    }
    if (level === total) return levels();
    if (level) {
      const next = startLevel(level + 1);
      if (next) void replaceWithGamePlay("traffic-escape", next.runId, {});
      else levels();
      return;
    }
    const nextRun = createTrafficEscapeRun(
      run.payload.difficulty,
      run.payload.difficulty === "hard" ? nextRouteIndex(run.payload.puzzle.id) : Date.now(),
    );
    void replaceWithGamePlay("traffic-escape", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="traffic-escape"
      score={result.score}
      points={result.awardedPoints}
      record={result.isNewBest}
      details={[
        ...(level
          ? [summary]
          : random
            ? [`随机挑战 · ${run.payload.difficulty === "hard" ? "困难" : "普通"} · 主线进度不变`]
            : []),
        `红车已驶离 · 用时 ${result.durationSeconds} 秒`,
        `调度 ${result.moveCount} 次 · 使用提示 ${result.hintCount} 次`,
        `本布局最佳 ${result.bestMoves ?? result.moveCount} 步`,
        result.moveCount > benchmark
          ? `参考路线 ${benchmark} 步 · 还能少走 ${result.moveCount - benchmark} 步`
          : result.hintCount
            ? "已达参考步数，下次试试不用提示"
            : "★ 完美通关 · 无提示达到最优步数",
      ]}
      restartLabel={
        level === total
          ? "回顾全部关卡"
          : level
            ? `挑战第 ${level + 1} 关`
            : random
              ? "再来一盘随机挑战"
              : "挑战下一盘"
      }
      onReplay={() => {
        const next = createTrafficEscapeRun(
          run.payload.difficulty,
          undefined,
          undefined,
          run.payload.puzzle,
        );
        void replaceWithGamePlay("traffic-escape", next.runId, readGameRouteParams());
      }}
      onRestart={restart}
    >
      {!!level && (
        <View className="training-choice" onClick={levels}>
          <Text className="training-option">选择关卡</Text>
        </View>
      )}
      <RouteReview puzzle={run.payload.puzzle} />
      <StickerShareButton
        gameTitle="车阵突围"
        score={result.score}
        pagePath="pages/traffic-escape/index"
        isGauntlet={false}
      />
    </TrainingResult>
  );
}
