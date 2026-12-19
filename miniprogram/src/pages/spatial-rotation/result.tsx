import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import { SPATIAL_ROTATION_TOTAL_PUZZLES } from "./gameLogic";
import { createSpatialRotationRun, readSpatialRotationRun } from "./run";

export default function SpatialRotationResult() {
  usePageShare("pages/spatial-rotation/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readSpatialRotationRun(runId));
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result)
      void Taro.redirectTo({ url: "/pages/spatial-rotation/index" });
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const accuracyText = `${Math.round((run.result.correctQuestions / SPATIAL_ROTATION_TOTAL_PUZZLES) * 100)}%`;
  const restart = () => {
    const nextRun = createSpatialRotationRun(run.payload.difficulty);
    void replaceWithGamePlay("spatial-rotation", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="spatial-rotation"
      score={run.result.score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[
        `${getTrainingDifficultyLabel(run.payload.difficulty)} · 正确率 ${accuracyText}`,
        `最佳连击 ${run.result.bestCombo}`,
      ]}
      onRestart={restart}
      mistakes={run.payload.state?.review}
    >
      <StickerShareButton
        gameTitle="旋影辨形"
        score={run.result.score}
        pagePath="pages/spatial-rotation/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
