import { Button, Image, Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useState } from "react";
import { ALL_GAME_ITEMS, GAME_CATEGORIES, HOME_GAME_ITEMS } from "../../config/gameCatalog";
import { getAssetUrl } from "../../config/backend";
import {
  readDashboardStats,
  readTrainingRecords,
  readTrainingSummary,
} from "../../utils/trainingStorage";
import { dailyPlan } from "../../domain/training/plan";
import { readPlanCards } from "../../utils/notebook";
import "./textures.scss";
import "./lobby.scss";

function openPage(url: string) {
  void Taro.navigateTo({ url });
}

export default function Lobby() {
  const [category, select] = useState("");
  const [records, refresh] = useState(() => readTrainingRecords());
  useDidShow(() => {
    document.title = "Cici 的脑部锻炼 · 游戏大厅";
    refresh(readTrainingRecords());
  });
  const plan = dailyPlan(records, readPlanCards());
  const stats = readDashboardStats(records);
  const games = category
    ? ALL_GAME_ITEMS.filter((game) => category === "all" || category === game.category)
    : HOME_GAME_ITEMS;
  return (
    <View className="lobby">
      <View className="lobby-bar">
        <Text className="lobby-brand">Cici 的脑部锻炼</Text>
        <Button onClick={() => openPage("/pages/training-records/index")}>训练记录 ↗</Button>
      </View>
      <View className="lobby-hero art-meadow">
        <View className="orbit">
          {["cat", "rabbit", "panda"].map((pet) => (
            <Image
              key={pet}
              mode="aspectFit"
              src={getAssetUrl("assets/v1/pets/" + pet + "-idle.png")}
            />
          ))}
        </View>
        <View className="lobby-copy">
          <Text className="lobby-label">
            今日已练 {stats.todaySessions} 局　·　连续 {stats.streakDays} 天
          </Text>
          <Text className="lobby-title">来场脑力热身</Text>
          <Text>随机挑战三款游戏，看看能拿多少分。</Text>
          <Button onClick={() => openPage("/pages/game-gauntlet/index")}>开始大闯关　→</Button>
        </View>
      </View>
      {!category && (
        <View className="lobby-daily">
          <Text>
            每日精选 · {plan.completed}/{plan.total}　
            {plan.picks.length ? "计算、记忆、推理同类任选" : "已完成 · " + plan.growth}
          </Text>
          <View>
            {plan.picks.map(({ game, reason }) => (
              <Button key={game.id} onClick={() => openPage(game.url)}>
                {game.title}
                <Text>{reason}</Text>
              </Button>
            ))}
          </View>
        </View>
      )}
      <View className="lobby-tabs">
        {[
          { id: "", title: "精选" },
          { id: "all", title: "全部游戏" },
          ...GAME_CATEGORIES.filter((item) => item.id !== "challenge"),
        ].map((item) => (
          <Button
            key={item.id}
            className={category === item.id ? "selected" : ""}
            onClick={() => select(item.id)}
          >
            {item.title}
          </Button>
        ))}
      </View>
      <View className="lobby-grid">
        {games.map((game) => {
          const summary = readTrainingSummary(game.id, records);
          return (
            <Button
              key={game.id}
              className={"tile tile-" + game.category}
              onClick={() => openPage(game.url)}
            >
              <View
                className={
                  game.id === "game-gauntlet" ? "art-cup story-trophy" : `art-icons toy-${game.id}`
                }
              />
              <Text className="tile-meta">
                {game.level} · {game.duration}
              </Text>
              <Text className="tile-title">{game.title}</Text>
              <Text className="tile-detail">
                {game.skill}
                {summary.played && game.showBestScore ? " · 最高 " + summary.best : ""}
              </Text>
            </Button>
          );
        })}
      </View>
      <Text className="lobby-note">训练记录仅保存在当前浏览器，清除网站数据会删除记录。</Text>
    </View>
  );
}
