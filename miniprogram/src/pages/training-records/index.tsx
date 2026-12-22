import { View, Text } from "@tarojs/components";
import Taro, { getCurrentInstance, useDidShow } from "@tarojs/taro";
import { useState } from "react";
import { dailyPlan } from "../../domain/training/plan";
import { readPlanCards } from "../../utils/notebook";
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
  const [areas, setAreas] = useState(() => dailyPlan([], []).areas);
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [dashboard, setDashboard] = useState({ totalSessions: 0, totalAwardedPoints: 0 });

  useDidShow(() => {
    const snapshot = readTrainingRecords();
    setRecords(snapshot);
    setAreas(dailyPlan(snapshot, readPlanCards()).areas);
    setDashboard(readDashboardStats(snapshot));
  });

  const goBack = () => {
    if (book) {
      setAreas(dailyPlan(records, readPlanCards()).areas);
      setBook("");
      return;
    }
    Taro.navigateBack();
  };

  return (
    <View className="training-records-page">
      <View className="page-header">
        <View className="back-button" onClick={goBack} aria-label="返回上一页">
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
          <View className="training-box book-card">
            <Text className="training-heading">能力分析</Text>
            <Text className="training-note">
              {areas[0].repeat
                ? `优先练习${areas[0].title}，有 ${areas[0].repeat} 道题反复答错。`
                : areas[0].open
                  ? "有待巩固的错题，暂未发现反复出错的题目。"
                  : "暂无待巩固的错题。练习较少时，可以先尝试不同类型。"}
            </Text>
            {areas.map((area) => (
              <View key={area.id}>
                <View className="training-line">
                  <Text className="training-heading">{area.title}</Text>
                  <Text className="training-note">
                    {area.sessions} 局 · 待巩固 {area.open} · 反复错 {area.repeat}
                  </Text>
                </View>
                {area.focus && (
                  <View
                    className="area-focus"
                    onClick={() => {
                      const focus = area.focus;
                      if (!focus) return;
                      if (focus.ready) setBook(focus.id);
                      else void Taro.navigateTo({ url: focus.url });
                    }}
                  >
                    <Text>
                      {area.focus.skill} · {area.focus.title}
                    </Text>
                    <Text>{area.focus.ready ? `复习 ${area.focus.ready} 道` : "同类练习"} ›</Text>
                  </View>
                )}
              </View>
            ))}
            <Text className="training-note">
              从最近 120 条记录中统计近 14
              天完成的单项训练。待巩固为本机未掌握的错题，答错至少两次计入反复错。
            </Text>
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
