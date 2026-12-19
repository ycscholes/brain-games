import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { usePageShare } from "../../utils/share";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { createTrafficEscapeRun, readTrafficEscapeRun } from "./run";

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
  const restart = () => {
    const nextRun = createTrafficEscapeRun(run.payload.difficulty);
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
      ]}
      onRestart={restart}
    >
      <StickerShareButton
        gameTitle="车阵突围"
        score={result.score}
        pagePath="pages/traffic-escape/index"
        isGauntlet={false}
      />
    </TrainingResult>
  );
}
