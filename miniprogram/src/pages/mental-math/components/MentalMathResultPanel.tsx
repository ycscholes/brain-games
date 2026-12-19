import { TrainingResult } from "../../../components/TrainingSurface";
import type { ReviewEntry } from "../../../domain/training/review";
import StickerShareButton from "../../../components/stickers/StickerShareButton";
import type { MentalMathGameMode } from "./MentalMathStartPanel";

export interface MentalMathResultPanelProps {
  score: number;
  correctCount: number;
  gameMode: MentalMathGameMode;
  stageTitle: string;
  stageShortName: string;
  difficultyLabel: string;
  awardedPoints: number;
  highScore: number;
  isNewRecord: boolean;
  mistakes?: ReviewEntry[];
  isGauntlet: boolean;
  onRestart: () => void;
  onBackToStart: () => void;
  onBackHome: () => void;
}

export default function MentalMathResultPanel({
  score,
  correctCount,
  gameMode,
  stageTitle,
  stageShortName,
  difficultyLabel,
  awardedPoints,
  highScore,
  isNewRecord,
  mistakes,
  isGauntlet,
  onRestart,
  onBackToStart,
  onBackHome,
}: MentalMathResultPanelProps) {
  return (
    <TrainingResult
      gameId="mental-math"
      score={score}
      points={awardedPoints}
      record={isNewRecord}
      details={[
        `${stageTitle} · ${stageShortName}`,
        `${gameMode === "timed" ? "限时" : "闯关"} · ${difficultyLabel} · 答对 ${correctCount} 题`,
        `历史最高 ${highScore} 分`,
      ]}
      onRestart={onRestart}
      onBack={onBackToStart}
      onHome={onBackHome}
      mistakes={mistakes}
    >
      <StickerShareButton
        gameTitle="速算挑战"
        score={score}
        pagePath="pages/mental-math/index"
        isGauntlet={isGauntlet}
      />
    </TrainingResult>
  );
}
