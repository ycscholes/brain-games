import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import { NUMBER_ORDER_TOTAL_QUESTIONS } from "./gameLogic";
import { createNumberOrderRun, readNumberOrderRun } from "./run";

export default function NumberOrderResult() {
  usePageShare("pages/number-order/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readNumberOrderRun(runId));
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result)
      void Taro.redirectTo({ url: "/pages/number-order/index" });
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const { result } = run;
  const accuracyText = `${Math.round((result.correctQuestions / NUMBER_ORDER_TOTAL_QUESTIONS) * 100)}%`;
  const longestEchoLength = run.payload.questions.reduce(
    (max, question) => Math.max(max, question.answerIds.length),
    0,
  );
  const restart = () => {
    const nextRun = createNumberOrderRun(run.payload.difficulty);
    void replaceWithGamePlay("number-order", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="number-order"
      score={result.score}
      points={result.awardedPoints}
      record={result.isNewBest}
      details={[
        `${getTrainingDifficultyLabel(run.payload.difficulty)} · 完整回响 ${result.correctQuestions}/${NUMBER_ORDER_TOTAL_QUESTIONS} · 正确率 ${accuracyText}`,
        `最长星链 ${longestEchoLength} 步 · 最佳连击 ${result.bestCombo}`,
        `历史最高 ${result.best} 分`,
      ]}
      onRestart={restart}
      mistakes={run.payload.review}
    >
      <StickerShareButton
        gameTitle="星链回响"
        score={result.score}
        pagePath="pages/number-order/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
