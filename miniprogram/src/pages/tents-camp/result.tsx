import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { TENTS_CAMP_TOTAL_PUZZLES } from "./gameLogic";
import { createTentsCampRun, readTentsCampRun } from "./run";

export default function TentsCampResult() {
  usePageShare("pages/tents-camp/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readTentsCampRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/tents-camp/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const restart = () => {
    const nextRun = createTentsCampRun(run.payload.difficulty, Date.now(), run.payload.challenge);
    void replaceWithGamePlay("tents-camp", nextRun.runId, readGameRouteParams());
  };
  const accuracyText = `${Math.round((run.result.correctPuzzles / TENTS_CAMP_TOTAL_PUZZLES) * 100)}%`;
  return (
    <TrainingResult
      gameId="tents-camp"
      score={run.result.score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[
        run.payload.challenge ? "缺失线索" : "经典",
        `${getTrainingDifficultyLabel(run.payload.difficulty)} · 正确率 ${accuracyText}`,
        `最佳连击 ${run.result.bestCombo}`,
      ]}
      onRestart={restart}
      mistakes={run.payload.state?.review}
    >
      <StickerShareButton
        gameTitle="帐篷营地"
        score={run.result.score}
        pagePath="pages/tents-camp/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
