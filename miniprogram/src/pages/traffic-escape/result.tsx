import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import RouteReview from "./RouteReview";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { usePageShare } from "../../utils/share";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { nextRouteIndex, createTrafficEscapeRun, readTrafficEscapeRun } from "./run";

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
  const restart = () => {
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
        `红车已驶离 · 用时 ${result.durationSeconds} 秒`,
        `调度 ${result.moveCount} 次 · 使用提示 ${result.hintCount} 次`,
        `本布局最佳 ${result.bestMoves ?? result.moveCount} 步`,
        result.moveCount > benchmark
          ? `参考路线 ${benchmark} 步 · 还能少走 ${result.moveCount - benchmark} 步`
          : result.hintCount
            ? "已达参考步数，下次试试不用提示"
            : "无提示达成参考步数",
      ]}
      restartLabel="挑战下一盘"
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
