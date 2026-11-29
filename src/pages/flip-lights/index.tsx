import { useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import FlipLightsIcon from "../../components/FlipLightsIcon";
import { goToGamePlay } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { FLIP_LIGHTS_LEVELS } from "./gameLogic";
import { createFlipLightsRun, readFlipLightsCleared } from "./run";
import "./index.scss";

const levelCount = FLIP_LIGHTS_LEVELS.length;
const latestLevel = (cleared: number) => Math.min(cleared + 1, levelCount);

export default function FlipLightsStart() {
  usePageShare("pages/flip-lights/index");
  const [cleared, setCleared] = useState(readFlipLightsCleared);
  const [selected, setSelected] = useState(() => latestLevel(cleared));
  useDidShow(() => {
    const current = readFlipLightsCleared();
    if (current !== cleared) {
      setCleared(current);
      setSelected(latestLevel(current));
    }
  });

  function start() {
    const run = createFlipLightsRun(selected);
    if (run) void goToGamePlay("flip-lights", run.runId);
  }

  return (
    <View className="flip-page start-screen">
      <View className="header-section">
        <View className="logo-icon">
          <FlipLightsIcon />
        </View>
        <Text className="game-title">翻灯电台</Text>
        <Text className="game-subtitle">用尽量少的步数，熄灭九宫格的灯</Text>
        <View className="high-score-badge">
          已通关 {cleared} / {levelCount}
        </View>
      </View>
      <View className="rules-card">
        <Text className="section-title">游戏规则</Text>
        <Text className="rule-item">点击一盏灯，它和上下左右相邻的灯会一起翻转。</Text>
        <Text className="rule-item">
          熄灭所有亮灯即可解锁下一关。超过目标步数仍可通关，但会扣分。
        </Text>
      </View>
      <View className="summary-card">
        <Text className="section-title">选择关卡</Text>
        <View className="flip-levels">
          {FLIP_LIGHTS_LEVELS.map(({ id, target }) => (
            <Button
              key={id}
              className={selected === id ? "flip-level flip-level-selected" : "flip-level"}
              disabled={id > cleared + 1}
              ariaLabel={`第 ${id} 关，目标 ${target} 步，${id <= cleared ? "已通关" : id === cleared + 1 ? "已解锁" : "未解锁"}`}
              onClick={() => setSelected(id)}
            >
              <Text className="flip-level-title">第 {id} 关</Text>
              <Text className="flip-level-meta">
                {id > cleared + 1 ? "未解锁" : `${target} 步${id <= cleared ? " · 已通关" : ""}`}
              </Text>
            </Button>
          ))}
        </View>
      </View>
      <View className="floating-start-action">
        <Button className="primary-button" onClick={start}>
          开始第 {selected} 关
        </Button>
      </View>
      <View className="floating-start-spacer" />
    </View>
  );
}
