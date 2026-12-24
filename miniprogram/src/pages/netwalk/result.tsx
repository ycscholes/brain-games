import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { createNetwalkRun, readNetwalkRun } from "./run";

export default function NetwalkResult() {
  usePageShare("pages/netwalk/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readNetwalkRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/netwalk/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const restart = () => {
    const nextRun = createNetwalkRun(run.payload.difficulty, Date.now(), run.payload.challenge);
    void replaceWithGamePlay("netwalk", nextRun.runId, readGameRouteParams());
  };
  return (
    <TrainingResult
      gameId="netwalk"
      score={run.result.score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[
        run.payload.challenge ? "断电布线" : "经典",
        ...(run.payload.state
          ? [
              !run.result.hintCount &&
              run.result.moveCount === run.payload.state.puzzle.minimumMoves
                ? "完美接通 · 没有多余旋转"
                : "目标 " + run.payload.state.puzzle.minimumMoves + " 次 · 不用提示",
            ]
          : []),
        `${getTrainingDifficultyLabel(run.payload.difficulty)} · 全网已接通`,
        `旋转 ${run.result.moveCount} 次 · 使用提示 ${run.result.hintCount} 次`,
      ]}
      onRestart={restart}
    >
      <StickerShareButton
        gameTitle="网络回路"
        score={run.result.score}
        pagePath="pages/netwalk/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
