import { useEffect, useState } from "react";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { goToGameStart, readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { FLIP_LIGHTS_TIERS } from "./gameLogic";
import {
  createDailyLightsRun,
  readDailyBest,
  createFlipLightsRun,
  getFlipLightsRunLevel,
  readFlipLightsRun,
} from "./run";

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

  const daily = run?.payload.daily;
  if (daily) {
    const next = FLIP_LIGHTS_TIERS.findIndex(
      (_, index) => index !== level.tierIndex && !readDailyBest(index, daily.day),
    );
    const launch = (index: number) => {
      const nextRun = createDailyLightsRun(index, daily.day);
      void replaceWithGamePlay("flip-lights", nextRun.runId);
    };
    return (
      <TrainingResult
        gameId="flip-lights"
        score={result.score}
        points={0}
        details={[
          `每日电台 · ${level.tierLabel} · 实际 ${result.moves} 步 / 最少 ${level.target} 步`,
          result.moves === level.target
            ? "已用最少步数熄灭全部灯"
            : `再试一次，挑战少走 ${result.moves - level.target} 步`,
          next < 0 ? "今日三档全部完成！" : "每日盘单独记录，不影响闯关进度",
        ]}
        restartLabel={next < 0 ? "重玩本盘" : `继续挑战 · ${FLIP_LIGHTS_TIERS[next].label}`}
        onReplay={next < 0 ? undefined : () => launch(level.tierIndex)}
        onRestart={() => launch(next < 0 ? level.tierIndex : next)}
      />
    );
  }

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
          : `${level.tierLabel} 20 关全部完成！`,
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
