import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import { createColorTrapRun, readColorTrapRun } from "./run";
import { COLOR_TRAP_TOTAL_QUESTIONS } from "./gameLogic";

export default function ColorTrapResult() {
  usePageShare("pages/color-trap/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readColorTrapRun(runId));
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result)
      void Taro.redirectTo({ url: "/pages/color-trap/index" });
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const accuracyText = `${Math.round((run.result.correctQuestions / COLOR_TRAP_TOTAL_QUESTIONS) * 100)}%`;
  const restart = () => {
    const nextRun = createColorTrapRun(run.payload.difficulty);
    void replaceWithGamePlay("color-trap", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="color-trap"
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
        gameTitle="颜色陷阱"
        score={run.result.score}
        pagePath="pages/color-trap/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
