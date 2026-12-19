import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import { WORD_SCRAMBLE_TOTAL_QUESTIONS } from "./gameLogic";
import { createWordScrambleRun, readWordScrambleRun } from "./run";

export default function WordScrambleResult() {
  usePageShare("pages/word-scramble/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readWordScrambleRun(runId));
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result)
      void Taro.redirectTo({ url: "/pages/word-scramble/index" });
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const accuracyText = `${Math.round((run.result.correctQuestions / WORD_SCRAMBLE_TOTAL_QUESTIONS) * 100)}%`;
  const restart = () => {
    const nextRun = createWordScrambleRun(run.payload.difficulty);
    void replaceWithGamePlay("word-scramble", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="word-scramble"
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
        gameTitle="词语拼盘"
        score={run.result.score}
        pagePath="pages/word-scramble/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
