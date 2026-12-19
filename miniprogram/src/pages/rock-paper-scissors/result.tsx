import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { TrainingResult } from "../../components/TrainingSurface";
import { requiredHand } from "./gameLogic";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { getTrainingDifficultyLabel, MAX_POINTS_PER_SESSION } from "../../utils/trainingStorage";
import { readRockPaperScissorsHighScore } from "./highScoreStorage";
import { createRockPaperScissorsRun, readRockPaperScissorsRun } from "./run";

const DIFFICULTY_CONFIG = {
  1: { label: "入门" },
  2: { label: "简单" },
  3: { label: "中等" },
  4: { label: "困难" },
} as const;
export default function RockPaperScissorsResult() {
  usePageShare("pages/rock-paper-scissors/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readRockPaperScissorsRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/rock-paper-scissors/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const restart = () => {
    const nextRun = createRockPaperScissorsRun(
      run.payload.difficulty,
      run.payload.rounds,
      run.payload.level,
    );
    void replaceWithGamePlay("rock-paper-scissors", nextRun.runId, readGameRouteParams());
  };
  const level = run.payload.level;
  const score = Math.min(MAX_POINTS_PER_SESSION, run.result.score);
  const rewardDifficulty = run.payload.difficulty;
  const storedBest = readRockPaperScissorsHighScore(Taro.getStorageSync(`rps_highscore_D${level}`));
  const best = run.result.isNewBest ? score : (storedBest?.score ?? 0);
  const state = run.payload.state;
  const names = { rock: "石头", paper: "布", scissors: "剪刀" };
  const targets = { win: "赢", draw: "平", lose: "输" };
  const mistakes =
    state?.currentHand && state.targetOutcome && state.feedback !== "correct"
      ? [
          {
            prompt: `对手出${names[state.currentHand]}，目标是${targets[state.targetOutcome]}`,
            choices: Object.values(names),
            given: state.selectedHand ? names[state.selectedHand] : "超时",
            expected: names[requiredHand(state.currentHand, state.targetOutcome)],
          },
        ]
      : [];
  return (
    <TrainingResult
      gameId="rock-paper-scissors"
      score={score}
      points={run.result.awardedPoints}
      record={run.result.isNewBest}
      details={[
        `${DIFFICULTY_CONFIG[level].label} · 积分${getTrainingDifficultyLabel(rewardDifficulty)}`,
        `答对 ${run.result.correctCount} 题 · 最高连击 ${run.result.bestStreak}`,
        `历史最高 ${best} 分`,
      ]}
      onRestart={restart}
      mistakes={mistakes}
    >
      <StickerShareButton
        gameTitle="逆向猜拳"
        score={score}
        pagePath="pages/rock-paper-scissors/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
