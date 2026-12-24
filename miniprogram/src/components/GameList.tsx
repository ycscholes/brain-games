import { memo, useMemo } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import {
  getGameCategoryClass,
  groupGames,
  type GameCatalogItem,
  type GameLevel,
} from "../config/gameCatalog";
import { readTrainingSummary, type TrainingRecord } from "../utils/trainingStorage";
import { playTap } from "../services/audio/audioFeedbackService";

function openGame(url: string) {
  playTap();
  void Taro.navigateTo({ url });
}

interface GameListProps {
  items: GameCatalogItem[];
  records: TrainingRecord[];
  query: string;
  level?: GameLevel;
}

export const GameList = memo(function GameList({ items, records, query, level }: GameListProps) {
  const summaries = useMemo(
    () => new Map(items.map((game) => [game.id, readTrainingSummary(game.id, records)])),
    [items, records],
  );
  const groupedGames = groupGames(items, query, level).map((category) => ({
    ...category,
    games: category.games.map((game) => ({ ...game, summary: summaries.get(game.id)! })),
  }));
  return (
    <View className="game-category-list">
      {groupedGames.map((category) => (
        <View
          key={category.id}
          className={`game-category-section ${getGameCategoryClass(category.id)}`}
        >
          <View className="game-category-header">
            <Text className="game-category-title">{category.title}</Text>
            <Text className="game-category-count">{category.games.length} 项</Text>
          </View>

          <View
            className={category.games.length === 1 ? "game-list game-list-single" : "game-list"}
          >
            {category.games.map((game) => (
              <View
                key={game.id}
                className={`game-card ${game.cardClass}`}
                onClick={() => openGame(game.url)}
              >
                <View className="game-copy">
                  <View
                    className={
                      game.id === "game-gauntlet"
                        ? "art-cup story-trophy"
                        : `art-icons toy-${game.id}`
                    }
                  />
                  <Text className="game-title">{game.title}</Text>
                </View>

                <View className="game-meta">
                  <View className="game-badge-row">
                    <Text className="game-badge">{game.badge}</Text>
                    <Text
                      className={`game-level game-level-${game.level === "进阶" ? "advanced" : game.level === "标准" ? "standard" : "easy"}`}
                    >
                      {game.level}
                    </Text>
                  </View>
                  <Text className="game-detail-line">
                    {game.duration} · {game.skill}
                  </Text>
                  {game.showBestScore && game.summary.played ? (
                    <>
                      <Text className="score-line">最高分 {game.summary.best}</Text>
                      {game.summary.totalSessions > 0 && (
                        <Text className="score-line score-line-secondary">
                          最近 {game.summary.recent} · 记录 {game.summary.totalSessions} 次
                        </Text>
                      )}
                    </>
                  ) : (
                    <Text className="score-line game-invite">
                      {game.id === "digit-span" ? "选择记忆模式" : game.showBestScore ? "试试第一局" : "随机挑战 3 局"}
                    </Text>
                  )}
                </View>
              </View>
            ))}
          </View>
        </View>
      ))}
      {groupedGames.length === 0 && (
        <View className="game-search-empty">
          <Text className="game-search-empty-title">没有找到游戏</Text>
          <Text className="game-search-empty-copy">试试其他关键词或训练难度</Text>
        </View>
      )}
    </View>
  );
});
