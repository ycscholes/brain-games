import { Text, View } from "@tarojs/components";
import { TrainingStart } from "../../../components/TrainingSurface";
import type { TrainingDifficulty } from "../../../utils/trainingStorage";

export interface MusicTheoryStartPanelProps {
  difficulty: TrainingDifficulty;
  onDifficultyChange: (difficulty: TrainingDifficulty) => void;
  onStart: () => void;
}

export default function MusicTheoryStartPanel({
  difficulty,
  onDifficultyChange,
  onStart,
}: MusicTheoryStartPanelProps) {
  return (
    <TrainingStart
      gameId="music-theory"
      subtitle="读懂节奏，认出音符在五线谱上的位置"
      onStart={onStart}
    >
      <View className="training-box">
        <Text>先完成 8 道选择题，再把 4 个音符放到谱线上。</Text>
        <Text>音域 C4 – G5</Text>
      </View>
      <View className="training-choices">
        <View
          className={
            difficulty === "normal" ? "training-choice training-chosen" : "training-choice"
          }
          onClick={() => onDifficultyChange("normal")}
        >
          <Text>普通</Text>
        </View>
        <View
          className={difficulty === "hard" ? "training-choice training-chosen" : "training-choice"}
          onClick={() => onDifficultyChange("hard")}
        >
          <Text>困难</Text>
        </View>
      </View>
    </TrainingStart>
  );
}
