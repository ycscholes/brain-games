import { TrainingResult } from "../../../components/TrainingSurface";
import type { ReviewEntry } from "../../../domain/training/review";
import StickerShareButton from "../../../components/stickers/StickerShareButton";

export interface PatternResultPanelProps {
  finalScore: number;
  correctCount: number;
  totalQuestions: number;
  longestCombo: number;
  hintsUsed: number;
  multiruleCases: number;
  elapsedText: string;
  difficultyLabel: string;
  awardedPoints: number;
  best: number;
  isNewBest: boolean;
  mistakes?: ReviewEntry[];
  isGauntlet: boolean;
  onRestart: () => void;
  onBackToStart: () => void;
  onBackHome: () => void;
}

export default function PatternResultPanel({
  finalScore,
  correctCount,
  totalQuestions,
  longestCombo,
  hintsUsed,
  multiruleCases,
  elapsedText,
  difficultyLabel,
  awardedPoints,
  best,
  isNewBest,
  mistakes,
  isGauntlet,
  onRestart,
  onBackToStart,
  onBackHome,
}: PatternResultPanelProps) {
  return (
    <TrainingResult
      gameId="pattern-completion"
      score={finalScore}
      points={awardedPoints}
      record={isNewBest}
      details={[
        `${difficultyLabel} · 答对 ${correctCount}/${totalQuestions} 题 · 用时 ${elapsedText}`,
        `多规则题 ${multiruleCases} 道 · 使用线索 ${hintsUsed} 次`,
        `最长连击 ${longestCombo} · 历史最高 ${best} 分`,
      ]}
      onRestart={onRestart}
      onBack={onBackToStart}
      onHome={onBackHome}
      mistakes={mistakes}
    >
      <StickerShareButton
        gameTitle="找规律"
        score={finalScore}
        pagePath="pages/pattern-completion/index"
        isGauntlet={isGauntlet}
      />
    </TrainingResult>
  );
}
