import { Text, View } from "@tarojs/components";
import "./QuizStatus.scss";

interface QuizStatusProps {
  index: number;
  total: number;
  score: number;
  combo: number;
  limit: number;
  result: { correct: boolean; score: number } | null;
  answer: string;
  timedOut: boolean;
}

export function QuizStatus({
  index,
  total,
  score,
  combo,
  limit,
  result,
  answer,
  timedOut,
}: QuizStatusProps) {
  return (
    <View className="quiz-status">
      <View className="quiz-stats">
        <Text>
          第 {index + 1} / {total} 题
        </Text>
        <Text>{score} 分</Text>
        <Text>连击 {combo}</Text>
      </View>
      <View className="quiz-message">
        {result ? (
          <Text className={result.correct ? "quiz-hit" : "quiz-miss"}>
            {result.correct ? `答对了 +${result.score}` : timedOut ? "时间到" : "答错了"} · 答案{" "}
            {answer}
          </Text>
        ) : (
          <>
            <View className="quiz-track">
              <View key={index} className="quiz-time" style={{ animationDuration: `${limit}ms` }} />
            </View>
            <Text>限时 {(limit / 1000).toFixed(1)} 秒</Text>
          </>
        )}
      </View>
    </View>
  );
}
