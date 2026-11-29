import { useEffect, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import {
  goBackToGameStart,
  goToGameStart,
  readGameRouteParams,
  replaceWithGamePlay,
} from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { FLIP_LIGHTS_TIERS } from "./gameLogic";
import { createFlipLightsRun, getFlipLightsRunLevel, readFlipLightsRun } from "./run";
import "./index.scss";

export default function FlipLightsResult() {
  usePageShare("pages/flip-lights/index");
  const { runId = "" } = readGameRouteParams();
  const [run] = useState(() => readFlipLightsRun(runId));
  const level = run ? getFlipLightsRunLevel(run.payload) : undefined;
  const result = run?.status === "settled" ? run.result : undefined;
  useEffect(() => {
    if (!level || !result) void goToGameStart("flip-lights");
  }, [level, result]);
  if (!level || !result) return null;

  const nextLevel = FLIP_LIGHTS_TIERS[level.tierIndex].levels[level.number];
  function playLevel(id: number) {
    const nextRun = createFlipLightsRun(id);
    if (nextRun) void replaceWithGamePlay("flip-lights", nextRun.runId);
  }

  return (
    <View className="flip-page finish-screen">
      <View className="finish-panel">
        <Text className="section-title">
          {level.tierLabel} · 第 {level.number} 关
        </Text>
        <Text className="finish-title">
          {nextLevel ? "关卡完成" : `${level.tierLabel}全部通关`}
        </Text>
        <Text className="finish-score">
          {result.score}
          <Text className="finish-unit"> 分</Text>
        </Text>
        <Text className="finish-copy">获得 {result.awardedPoints} 宠物积分</Text>
        <View className="flip-stats">
          <View>
            <Text>目标步数</Text>
            <Text className="flip-stat-value">{level.target}</Text>
          </View>
          <View>
            <Text>实际步数</Text>
            <Text className="flip-stat-value">{result.moves}</Text>
          </View>
        </View>
        <View className="finish-actions">
          <Button className="primary-button" onClick={() => playLevel(nextLevel?.id ?? level.id)}>
            {nextLevel ? "下一关" : "重玩本关"}
          </Button>
          {nextLevel && (
            <Button className="secondary-button" onClick={() => playLevel(level.id)}>
              重玩本关
            </Button>
          )}
          <Button
            className="secondary-button"
            onClick={() => void goBackToGameStart("flip-lights")}
          >
            返回关卡
          </Button>
          <StickerShareButton
            gameTitle="翻灯电台"
            score={result.score}
            pagePath="pages/flip-lights/index"
          />
        </View>
      </View>
    </View>
  );
}
