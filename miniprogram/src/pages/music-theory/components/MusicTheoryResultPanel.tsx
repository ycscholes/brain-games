import { TrainingResult } from "../../../components/TrainingSurface";
import type { ReviewEntry } from "../../../domain/training/review";
import StickerShareButton from "../../../components/stickers/StickerShareButton";

export interface MusicTheoryResultPanelProps {
  score: number;
  awardedPoints: number;
  quizCorrectCount: number;
  placementCorrectCount: number;
  hintCount: number;
  isNewBest: boolean;
  mistakes?: ReviewEntry[];
  isGauntlet: boolean;
  onRestart: () => void;
}

export default function MusicTheoryResultPanel({
  score,
  awardedPoints,
  quizCorrectCount,
  placementCorrectCount,
  hintCount,
  isNewBest,
  mistakes,
  isGauntlet,
  onRestart,
}: MusicTheoryResultPanelProps) {
  return (
    <TrainingResult
      gameId="music-theory"
      score={score}
      points={awardedPoints}
      record={isNewBest}
      details={[
        `识谱答对 ${quizCorrectCount} 题 · 放对 ${placementCorrectCount} 个音符`,
        `使用提示 ${hintCount} 次`,
      ]}
      onRestart={onRestart}
      mistakes={mistakes}
    >
      <StickerShareButton
        gameTitle="音符小探险"
        score={score}
        pagePath="pages/music-theory/index"
        isGauntlet={isGauntlet}
      />
    </TrainingResult>
  );
}
