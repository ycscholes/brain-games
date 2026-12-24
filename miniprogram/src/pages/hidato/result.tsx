import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { createHidatoRun, readHidatoRun } from "./run";

export default function HidatoResult() {
  usePageShare("pages/hidato/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readHidatoRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/hidato/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const restart = () => {
    const nextRun = createHidatoRun(run.payload.difficulty, Date.now(), run.payload.descending);
    void replaceWithGamePlay("hidato", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="hidato"
      score={run.result.score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[
        `${run.payload.descending ? "倒数 · " : ""}${getTrainingDifficultyLabel(run.payload.difficulty)} · 用时 ${run.result.durationSeconds} 秒`,
        `误选 ${run.result.mistakeCount} 次 · 提示 ${run.result.hintCount} 次`,
      ]}
      onRestart={restart}
      mistakes={run.payload.state?.review}
    >
      <StickerShareButton
        gameTitle="连数迷阵"
        score={run.result.score}
        pagePath="pages/hidato/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
