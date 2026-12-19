import { TrainingResult } from "../../../components/TrainingSurface";
import type { ReviewEntry } from "../../../domain/training/review";
import StickerShareButton from "../../../components/stickers/StickerShareButton";

export interface MemoryChallengeResultPanelProps {
  score: number;
  correctCount: number;
  modeLabel: string;
  memoryLabel: string;
  awardedPoints: number;
  rewardCap: number;
  highScore: number;
  isNewRecord: boolean;
  mistakes?: ReviewEntry[];
  isGauntlet: boolean;
  onRestart: () => void;
  onBackToStart: () => void;
  onBackHome: () => void;
}

export default function MemoryChallengeResultPanel({
  score,
  correctCount,
  modeLabel,
  memoryLabel,
  awardedPoints,
  rewardCap,
  highScore,
  isNewRecord,
  mistakes,
  isGauntlet,
  onRestart,
  onBackToStart,
  onBackHome,
}: MemoryChallengeResultPanelProps) {
  return (
    <TrainingResult
      gameId="memory-challenge"
      score={score}
      points={awardedPoints}
      record={isNewRecord}
      details={[
        `${modeLabel} · ${memoryLabel} · 答对 ${correctCount} 题`,
        `历史最高 ${highScore} 分 · 积分上限 ${rewardCap}`,
      ]}
      onRestart={onRestart}
      onBack={onBackToStart}
      onHome={onBackHome}
      mistakes={mistakes}
    >
      <StickerShareButton
        gameTitle="奇趣记忆"
        score={score}
        pagePath="pages/memory-challenge/index"
        isGauntlet={isGauntlet}
      />
    </TrainingResult>
  );
}
