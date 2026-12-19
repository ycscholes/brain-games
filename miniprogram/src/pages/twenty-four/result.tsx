import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { createTwentyFourRun, readTwentyFourRun } from "./run";

export default function TwentyFourResult() {
  usePageShare("pages/twenty-four/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readTwentyFourRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/twenty-four/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const restart = () => {
    const nextRun = createTwentyFourRun(run.payload.difficulty);
    void replaceWithGamePlay("twenty-four", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="twenty-four"
      score={run.result.score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[`解出 ${run.result.solvedCount} 题 · 用时 ${run.result.durationSeconds} 秒`]}
      onRestart={restart}
      mistakes={run.payload.state?.review}
    >
      <StickerShareButton
        gameTitle="24 点"
        score={run.result.score}
        pagePath="pages/twenty-four/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
