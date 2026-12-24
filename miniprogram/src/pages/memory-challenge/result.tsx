import { useEffect, useState } from "react";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { goBackToGameStart, readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { SHAPE_ITEMS } from "./shapes";
import { memoryError, getMemoryChallengeRewardCap } from "./gameLogic";
import MemoryChallengeResultPanel from "./components/MemoryChallengeResultPanel";
import { createMemoryChallengeRun, readMemoryChallengeRun } from "./run";

const MODE_LABELS = { shape: "图形", pet: "宠物", calculation: "计算" } as const;
const MEMORY_LABELS = { 1: "1-Back", 2: "2-Back", 3: "3-Back", 4: "4-Back" } as const;

function readHighScore(mode: keyof typeof MODE_LABELS, n: 1 | 2 | 3 | 4) {
  const raw = Taro.getStorageSync(`memory_highscore_${mode}_M${n}`);
  if (typeof raw !== "string" || !raw) return 0;
  try {
    const parsed = JSON.parse(raw) as { score?: unknown };
    return typeof parsed.score === "number" ? parsed.score : 0;
  } catch {
    return 0;
  }
}

export default function MemoryChallengeResult() {
  usePageShare("pages/memory-challenge/index");
  const isGauntletPreset = readGameGauntletModePreset() !== null;
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readMemoryChallengeRun(runId));
  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/memory-challenge/index" });
    }
  }, [run]);
  if (!run || run.status !== "settled" || !run.result) return null;
  const mode = run.payload.mode;
  const memoryN = run.payload.n;
  const restart = () => {
    const nextRun = createMemoryChallengeRun({
      difficulty: run.payload.difficulty,
      mode,
      n: memoryN,
      lures: run.payload.lures,
    });
    void replaceWithGamePlay("memory-challenge", nextRun.runId, readGameRouteParams());
  };
  const state = run.payload.state;
  const mistakes =
    state?.targetItem && state.feedback !== "correct"
      ? [
          {
            prompt:
              mode === "calculation"
                ? `回忆前 ${memoryN} 题 · ${state.targetItem.prompt}`
                : `回忆前 ${memoryN} 题的${MODE_LABELS[mode]}`,
            givenImage: SHAPE_ITEMS.find((item) => item.id === state.selectedId)?.imageSrc,
            expectedImage: SHAPE_ITEMS.find((item) => item.id === state.targetItem?.id)?.imageSrc,
            given: state.options.find((item) => item.id === state.selectedId)?.label ?? "超时",
            expected: state.targetItem.answerLabel,
            note: memoryError(state.history, state.selectedId, memoryN),
          },
        ]
      : [];
  return (
    <MemoryChallengeResultPanel
      mistakes={mistakes}
      score={run.result.score}
      correctCount={run.result.correctCount}
      modeLabel={(run.payload.lures ? "相邻干扰 · " : "") + MODE_LABELS[mode]}
      memoryLabel={MEMORY_LABELS[memoryN]}
      awardedPoints={run.result.awardedPoints}
      rewardCap={getMemoryChallengeRewardCap(mode, memoryN)}
      highScore={readHighScore(mode, memoryN)}
      isNewRecord={run.result.isNewBest}
      isGauntlet={isGauntletPreset}
      onRestart={restart}
      onBackToStart={() => void goBackToGameStart("memory-challenge")}
      onBackHome={() => void Taro.reLaunch({ url: "/pages/index/index" })}
    />
  );
}
