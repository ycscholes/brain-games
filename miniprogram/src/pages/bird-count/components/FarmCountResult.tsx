import { TrainingResult } from "../../../components/TrainingSurface";
import type { ReviewEntry } from "../../../domain/training/review";
import StickerShareButton from "../../../components/stickers/StickerShareButton";

export interface FarmCountResultProps {
  score: number;
  modeTitle: string;
  difficultyLabel: string;
  accuracyText: string;
  bestCombo: number;
  awardedPoints: number;
  isNewBest: boolean;
  mistakes?: ReviewEntry[];
  isGauntlet: boolean;
  onBack: () => void;
  onRestart: () => void;
}

export default function FarmCountResult({
  score,
  modeTitle,
  difficultyLabel,
  accuracyText,
  bestCombo,
  awardedPoints,
  isNewBest,
  mistakes,
  isGauntlet,
  onBack,
  onRestart,
}: FarmCountResultProps) {
  return (
    <TrainingResult
      gameId="bird-count"
      score={score}
      points={awardedPoints}
      record={isNewBest}
      details={[
        `${modeTitle} · ${difficultyLabel}`,
        `答对 ${accuracyText} · 最佳连击 ${bestCombo}`,
      ]}
      onRestart={onRestart}
      onBack={onBack}
      mistakes={mistakes}
    >
      <StickerShareButton
        gameTitle="农场清点"
        score={score}
        pagePath="pages/bird-count/index"
        isGauntlet={isGauntlet}
      />
    </TrainingResult>
  );
}
