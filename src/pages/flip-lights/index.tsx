import { useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import FlipLightsIcon from "../../components/FlipLightsIcon";
import { goToGamePlay } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { FLIP_LIGHTS_LEVELS, FLIP_LIGHTS_TIERS } from "./gameLogic";
import { createFlipLightsRun, readFlipLightsProgress } from "./run";
import "./index.scss";

export default function FlipLightsStart() {
  usePageShare("pages/flip-lights/index");
  const [progress, setProgress] = useState(readFlipLightsProgress);
  const [tierIndex, setTierIndex] = useState(0);
  const [selectedNumber, setSelectedNumber] = useState<number>();
  const tier = FLIP_LIGHTS_TIERS[tierIndex];
  const cleared = progress[tierIndex];
  const latestNumber = Math.min(cleared + 1, tier.levels.length);
  const selected = tier.levels[(selectedNumber ?? latestNumber) - 1];
  const clearedTotal = progress.reduce((total, count) => total + count, 0);

  useDidShow(() => {
    const current = readFlipLightsProgress();
    if (current[tierIndex] !== cleared) setSelectedNumber(undefined);
    setProgress(current);
  });

  function start() {
    const run = createFlipLightsRun(selected.id);
    if (run) void goToGamePlay("flip-lights", run.runId);
  }

  return (
    <View className="flip-page start-screen">
      <View className="header-section">
        <View className="logo-icon">
          <FlipLightsIcon />
        </View>
        <Text className="game-title">翻灯电台</Text>
        <Text className="game-subtitle">用尽量少的步数，熄灭棋盘上的灯</Text>
        <View className="high-score-badge">
          已通关 {clearedTotal} / {FLIP_LIGHTS_LEVELS.length}
        </View>
      </View>
      <View className="rules-card">
        <Text className="section-title">游戏规则</Text>
        <Text className="rule-item">点击一盏灯，它和上下左右相邻的灯会一起翻转。</Text>
        <Text className="rule-item">
          熄灭所有亮灯即可解锁同难度的下一关。超过目标步数仍可通关，但会扣分。
        </Text>
      </View>
      <View className="summary-card">
        <Text className="section-title">选择难度和关卡</Text>
        <View className="flip-tiers">
          {FLIP_LIGHTS_TIERS.map(({ label, columns, levels }, index) => {
            const expanded = tierIndex === index;
            return (
              <View
                key={label}
                className={expanded ? "flip-tier-group flip-tier-open" : "flip-tier-group"}
              >
                <Button
                  className="flip-tier"
                  ariaLabel={`${label}，${columns} 乘 ${columns} 棋盘，已通关 ${progress[index]} / ${levels.length}，${expanded ? "已展开" : "点击展开"}`}
                  onClick={() => {
                    if (expanded) return;
                    setTierIndex(index);
                    setSelectedNumber(undefined);
                  }}
                >
                  <View className="flip-tier-title">
                    <Text>{label}</Text>
                    <Text className="flip-tier-size">
                      {columns} × {columns}
                    </Text>
                  </View>
                  <View className="flip-tier-progress">
                    <Text>
                      已通关 {progress[index]} / {levels.length}
                    </Text>
                    <View className="flip-tier-chevron" />
                  </View>
                </Button>
                {expanded && (
                  <View className="flip-levels">
                    {levels.map(({ id, number, target }) => {
                      const locked = number > cleared + 1;
                      const status = locked ? "未解锁" : number <= cleared ? "已通关" : "已解锁";
                      return (
                        <Button
                          key={id}
                          className={
                            selected.id === id ? "flip-level flip-level-selected" : "flip-level"
                          }
                          disabled={locked}
                          ariaLabel={`第 ${number} 关，目标 ${target} 步，${status}${selected.id === id ? "，已选择" : ""}`}
                          onClick={() => setSelectedNumber(number)}
                        >
                          <Text>第 {number} 关</Text>
                          <Text className="flip-level-meta">{status}</Text>
                        </Button>
                      );
                    })}
                  </View>
                )}
              </View>
            );
          })}
        </View>
        <Text className="flip-selection-detail">目标 {selected.target} 步</Text>
        <Button className="primary-button" onClick={start}>
          开始{tier.label}第 {selected.number} 关
        </Button>
      </View>
    </View>
  );
}
