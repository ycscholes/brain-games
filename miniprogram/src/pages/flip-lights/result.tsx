import { useEffect, useState } from "react";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { goToGameStart, readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { FLIP_LIGHTS_TIERS } from "./gameLogic";
import { createFlipLightsRun, getFlipLightsRunLevel, readFlipLightsRun } from "./run";

export default function FlipLightsResult() {
  usePageShare("pages/flip-lights/index");
  const { runId = "" } = readGameRouteParams();
  const [run] = useState(() => readFlipLightsRun(runId));
  const level = run ? getFlipLightsRunLevel(run.payload) : undefined;
  const result = run?.status === "settled" ? run.result : undefined;
  useEffect(() => {
    if (!level || !result) void goToGameStart("flip-lights");
  }, [level, result]);
  if (!level || !result) return null;

  const nextLevel = FLIP_LIGHTS_TIERS[level.tierIndex].levels[level.number];
  function playLevel(id: number) {
    const nextRun = createFlipLightsRun(id);
    if (nextRun) void replaceWithGamePlay("flip-lights", nextRun.runId);
  }

  const excess = result.moves - level.target;
  return (
    <TrainingResult
      gameId="flip-lights"
      score={result.score}
      points={result.awardedPoints}
      details={[
        nextLevel
          ? `${level.tierLabel} · 第 ${level.number} 关完成`
          : `${level.tierLabel} 10 关全部完成！`,
        `实际 ${result.moves} 步　·　目标 ${level.target} 步`,
        excess > 0 ? `再少 ${excess} 步就能拿满分` : "正好达成目标，满分通关！",
      ]}
      restartLabel={nextLevel ? `下一关 · 第 ${nextLevel.number} 关` : "重玩本关"}
      onReplay={nextLevel ? () => playLevel(level.id) : undefined}
      onRestart={() => playLevel(nextLevel?.id ?? level.id)}
    >
      <StickerShareButton
        gameTitle="翻灯电台"
        score={result.score}
        pagePath="pages/flip-lights/index"
      />
    </TrainingResult>
  );
}
