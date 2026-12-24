import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { createLoopLineRun, readLoopLineRun } from "./run";

export default function LoopLineResult() {
  usePageShare("pages/loop-line/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readLoopLineRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/loop-line/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const restart = () => {
    const nextRun = createLoopLineRun(run.payload.difficulty, Date.now(), run.payload.challenge);
    void replaceWithGamePlay("loop-line", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="loop-line"
      score={run.result.score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[
        run.payload.challenge ? "一笔成环" : "经典",
        `路线闭合成功 · 用时 ${run.result.durationSeconds} 秒`,
        `使用提示 ${run.result.hintCount} 次`,
      ]}
      onRestart={restart}
    >
      <StickerShareButton
        gameTitle="环线谜踪"
        score={run.result.score}
        pagePath="pages/loop-line/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
