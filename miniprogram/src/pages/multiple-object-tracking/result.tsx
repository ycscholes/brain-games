import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import { STORAGE_KEY_PREFIX } from "./gameLogic";
import { createMultipleObjectTrackingRun, readMultipleObjectTrackingRun } from "./run";

export default function MultipleObjectTrackingResult() {
  usePageShare("pages/multiple-object-tracking/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readMultipleObjectTrackingRun(runId));
  const isGauntletPreset = readGameGauntletModePreset() !== null;

  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/multiple-object-tracking/index" });
    }
  }, [run]);

  if (!run || run.status !== "settled" || !run.result) return null;
  const { result } = run;
  const best =
    Number(
      Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${run.payload.difficulty}`) ||
        (run.payload.difficulty === "normal" ? Taro.getStorageSync(STORAGE_KEY_PREFIX) : 0),
    ) || result.score;
  const restart = () => {
    const nextRun = createMultipleObjectTrackingRun(run.payload.difficulty, Date.now(), run.payload.boardSize);
    void replaceWithGamePlay("multiple-object-tracking", nextRun.runId, readGameRouteParams());
  };

  const { circles, selectedIds } = run.payload;
  const missed = circles.filter((c) => c.isTarget && !selectedIds.includes(c.id));
  const wrong = circles.filter((c) => !c.isTarget && selectedIds.includes(c.id));
  const position = (circle: (typeof circles)[number]) => {
    const { width, height } = run.payload.boardSize;
    const row = circle.y < height / 3 ? "上" : circle.y < (2 * height) / 3 ? "中" : "下";
    const col = circle.x < width / 3 ? "左" : circle.x < (2 * width) / 3 ? "中" : "右";
    return col + row;
  };
  const mistakes = wrong.length
    ? [
        {
          prompt: "最后一轮 · 停止时的位置",
          given: "误选 " + wrong.map(position).join("、"),
          expected: "漏选 " + missed.map(position).join("、"),
          note: "按九宫格划分区域，多个目标可能停在同一区域。",
        },
      ]
    : [];
  return (
    <TrainingResult
      gameId="multiple-object-tracking"
      score={result.score}
      points={result.awardedPoints}
      record={result.isNewBest}
      details={[
        `${getTrainingDifficultyLabel(run.payload.difficulty)} · 连续 ${result.score} 轮正确`,
        `末轮追踪 ${run.payload.targetCount} 个 · 漏选 ${missed.length} 个 · 误选 ${wrong.length} 个`,
        `历史最高 ${best} 分`,
      ]}
      onRestart={restart}
      mistakes={mistakes}
    >
      <StickerShareButton
        gameTitle="追踪任务"
        score={result.score}
        pagePath="pages/multiple-object-tracking/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
