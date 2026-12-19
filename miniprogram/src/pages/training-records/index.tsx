import { View, Text } from "@tarojs/components";
import Taro, { getCurrentInstance, useDidShow } from "@tarojs/taro";
import { useState } from "react";
import Notebook from "./Notebook";
import { GAME_TITLE_MAP } from "../../config/gameCatalog";
import {
  getTrainingDifficultyLabel,
  readTrainingRecords,
  readDashboardStats,
  type TrainingRecord,
} from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import "./index.scss";

function formatPlayedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "刚刚";
  }

  const now = Date.now();
  const diffMinutes = Math.max(1, Math.floor((now - date.getTime()) / (1000 * 60)));
  if (diffMinutes < 60) {
    return `${diffMinutes} 分钟前`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours} 小时前`;
  }

  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} 天前`;
}

export default function TrainingRecords() {
  usePageShare("pages/training-records/index");

  const [book, setBook] = useState(() => getCurrentInstance().router?.params?.book || "");
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [dashboard, setDashboard] = useState({ totalSessions: 0, totalAwardedPoints: 0 });

  useDidShow(() => {
    const snapshot = readTrainingRecords();
    setRecords(snapshot);
    setDashboard(readDashboardStats(snapshot));
  });

  const goBack = () => {
    Taro.navigateBack();
  };

  return (
    <View className="training-records-page">
      <View className="page-header">
        <View
          className="back-button"
          onClick={() => (book ? setBook("") : goBack())}
          aria-label="返回上一页"
        >
          <Text className="back-icon">‹</Text>
        </View>
        <Text className="page-title">{book ? "错题本" : "训练记录"}</Text>
      </View>

      {book ? (
        <Notebook initial={book} />
      ) : (
        <>
          <View className="training-box training-line" onClick={() => setBook("all")}>
            <Text className="training-heading">错题本</Text>
            <Text className="training-link">查看与重练 ›</Text>
          </View>
          <View className="records-summary">
            <View className="summary-item">
              <Text className="summary-value">{dashboard.totalSessions}</Text>
              <Text className="summary-label">训练记录</Text>
            </View>
            <View className="summary-item">
              <Text className="summary-value">{dashboard.totalAwardedPoints}</Text>
              <Text className="summary-label">记录内积分</Text>
            </View>
          </View>

          {records.length > 0 ? (
            <View className="records-list">
              {records.map((record) => (
                <View key={record.id} className="record-item-full">
                  <View className="record-main">
                    <View className="record-copy">
                      <Text className="record-game-title">
                        {GAME_TITLE_MAP[record.gameId] || record.gameId}
                      </Text>
                      <Text className="record-meta">
                        {record.difficulty
                          ? `${getTrainingDifficultyLabel(record.difficulty)} · `
                          : ""}
                        {record.outcome === "completed" ? "正常完成" : "中途返回"} ·{" "}
                        {formatPlayedAt(record.playedAt)}
                      </Text>
                    </View>
                    <View className="record-score-block">
                      <Text className="record-score">{record.score}</Text>
                      <Text className="record-points">+{record.awardedPoints} 积分</Text>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View className="empty-records">
              <Text className="empty-icon">0</Text>
              <Text className="empty-title">还没有训练记录</Text>
              <Text className="empty-copy">从任意一项游戏开始，这里会自动汇总你的训练轨迹。</Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}
