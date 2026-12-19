import { Input, Text, View } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import { useState } from "react";
import { ALL_GAME_ITEMS, type GameLevel } from "../../config/gameCatalog";
import { GameList } from "../../components/GameList";
import { readTrainingRecords, type TrainingRecord } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import "./index.scss";

const levels = ["全部", "轻松", "标准", "进阶"] as const;

export default function AllGames() {
  usePageShare("pages/all-games/index");
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [level, setLevel] = useState<GameLevel | undefined>();
  useDidShow(() => setRecords(readTrainingRecords()));

  return (
    <View className="all-games-page">
      <View className="all-games-shell">
        <View className="game-search-panel">
          <Input
            className="game-search-input"
            value={searchQuery}
            placeholder="搜索游戏、能力或时长"
            confirmType="search"
            onInput={(event) => setSearchQuery(String(event.detail.value ?? ""))}
          />
          {searchQuery ? (
            <View className="game-search-clear" onClick={() => setSearchQuery("")}>
              <Text className="game-search-clear-text">清除</Text>
            </View>
          ) : null}
        </View>

        <View className="level-picker">
          {levels.map((item) => (
            <View
              key={item}
              className={`level-choice ${(level ?? "全部") === item ? "level-selected" : ""}`}
              onClick={() => setLevel(item === "全部" ? undefined : item)}
            >
              <Text>{item}</Text>
            </View>
          ))}
        </View>
        <GameList items={ALL_GAME_ITEMS} records={records} query={searchQuery} level={level} />
      </View>
    </View>
  );
}
