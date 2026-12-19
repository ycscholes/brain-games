import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import { createSumpleteGridRun, readSumpleteGridRun } from "./run";

function formatTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = `${totalSeconds % 60}`.padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export default function SumpleteGridResult() {
  usePageShare("pages/sumplete-grid/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readSumpleteGridRun(runId));
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result)
      void Taro.redirectTo({ url: "/pages/sumplete-grid/index" });
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const { result } = run;
  const restart = () => {
    const nextRun = createSumpleteGridRun(run.payload.difficulty);
    void replaceWithGamePlay("sumplete-grid", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="sumplete-grid"
      score={result.score}
      points={result.awardedPoints}
      record={result.isNewBest}
      details={[
        `${getTrainingDifficultyLabel(run.payload.difficulty)} · 用时 ${formatTime(result.durationSeconds)}`,
        `未通过的提交 ${result.mistakes} 次`,
      ]}
      onRestart={restart}
      mistakes={run.payload.review}
    >
      <StickerShareButton
        gameTitle="删数求和"
        score={result.score}
        pagePath="pages/sumplete-grid/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
