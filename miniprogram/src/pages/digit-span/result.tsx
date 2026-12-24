import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import { digitMistake } from "../../domain/training/review";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { createDigitSpanRun, readDigitSpanRun } from "./run";

export default function DigitSpanResult() {
  usePageShare("pages/digit-span/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readDigitSpanRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/digit-span/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const restart = () => {
    const nextRun = createDigitSpanRun(run.payload.difficulty);
    void replaceWithGamePlay("digit-span", nextRun.runId, readGameRouteParams());
  };
  const best = run.result.isNewBest
    ? run.result.score
    : Number(Taro.getStorageSync(`digit_span_best_${run.payload.difficulty}`) || 0);
  return (
    <TrainingResult
      gameId="digit-span"
      score={run.result.score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[
        `${getTrainingDifficultyLabel(run.payload.difficulty)} · 成功回忆 ${run.result.maxLength} 位数字`,
        `历史最高 ${best} 位 · 下次挑战 ${Math.max(best + 1, run.payload.difficulty === "hard" ? 4 : 3)} 位`,
      ]}
      onRestart={restart}
      mistakes={digitMistake(run.payload.state)}
    >
      <StickerShareButton
        gameTitle="数字广度记忆"
        score={run.result.score}
        pagePath="pages/digit-span/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
