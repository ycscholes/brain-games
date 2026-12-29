import { useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import FlipLightsIcon from "../../components/FlipLightsIcon";
import { goToGamePlay } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { FLIP_LIGHTS_LEVELS, FLIP_LIGHTS_TIERS } from "./gameLogic";
import {
  createDailyLightsRun,
  readDailyBest,
  createFlipLightsRun,
  readBestMoves,
  readFlipLightsProgress,
} from "./run";
import "./index.scss";

export default function FlipLightsStart() {
  usePageShare("pages/flip-lights/index");
  useAmbientMusic(true);
  const [best, setBest] = useState(readBestMoves);
  const [progress, setProgress] = useState(readFlipLightsProgress);
  const [daily, setDaily] = useState(() => FLIP_LIGHTS_TIERS.map((_, i) => readDailyBest(i)));
  const [tierIndex, setTierIndex] = useState(0);
  const [selectedNumber, setSelectedNumber] = useState<number>();
  const tier = FLIP_LIGHTS_TIERS[tierIndex];
  const cleared = progress[tierIndex];
  const latestNumber = Math.min(cleared + 1, tier.levels.length);
  const selected = tier.levels[(selectedNumber ?? latestNumber) - 1];
  const improve = tier.levels.find(
    (level) => level.number <= cleared && best[level.id] > level.target,
  );
  const clearedTotal = progress.reduce((total, count) => total + count, 0);

  useDidShow(() => {
    const current = readFlipLightsProgress();
    if (current[tierIndex] !== cleared) setSelectedNumber(undefined);
    setProgress(current);
    setBest(readBestMoves());
    setDaily(FLIP_LIGHTS_TIERS.map((_, i) => readDailyBest(i)));
  });

  function start() {
    const run = createFlipLightsRun(selected.id);
    if (run) void goToGamePlay("flip-lights", run.runId);
  }

  return (
    <TrainingStart
      gameId="flip-lights"
      subtitle={`熄灭所有灯　·　已通关 ${clearedTotal} / ${FLIP_LIGHTS_LEVELS.length}`}
      action={`${selected.number <= cleared ? "重玩" : "开始"}${tier.label}第 ${selected.number} 关`}
      actionDetail={`目标 ${selected.target} 步`}
      onStart={start}
    >
      <View className="training-box training-line">
        <View className="flip-demo">
          <FlipLightsIcon />
        </View>
        <View>
          <Text className="training-heading">点一下，十字翻转</Text>
          <Text className="training-rule">
            自己和上下左右的灯会亮灭互换。暗灯也能点，斜角不变。
          </Text>
        </View>
      </View>
      <View className="training-box flip-picker">
        <View className="flip-tiers">
          {FLIP_LIGHTS_TIERS.map(({ label, columns, levels }, index) => {
            const active = tierIndex === index;
            return (
              <Button
                key={label}
                className={active ? "flip-tier flip-tier-active" : "flip-tier"}
                ariaLabel={`${label}，${columns} 乘 ${columns} 棋盘，已通关 ${progress[index]} / ${levels.length}${active ? "，已选择" : ""}`}
                onClick={() => {
                  if (active) return;
                  setTierIndex(index);
                  setSelectedNumber(undefined);
                }}
              >
                <Text>{label}</Text>
                <Text className="flip-tier-size">
                  {columns} × {columns}
                </Text>
              </Button>
            );
          })}
        </View>
        <View
          className="training-choice"
          onClick={() => {
            const run = createDailyLightsRun(tierIndex);
            void goToGamePlay("flip-lights", run.runId);
          }}
        >
          <Text className="training-option">
            每日电台 · {tier.label} {daily[tierIndex] ? `最佳 ${daily[tierIndex]} 步` : "未挑战"}
          </Text>
          <Text className="training-caption">
            每天三档各一盘 · 已完成 {daily.filter(Boolean).length}/3 · 不发积分
          </Text>
        </View>
        <View className="flip-tier-panel">
          <View className="flip-tier-progress">
            <Text>关卡进度</Text>
            <View className="flip-progress-track">
              <View
                className="flip-progress-fill"
                style={{ width: `${(cleared / tier.levels.length) * 100}%` }}
              />
            </View>
            <Text className="flip-progress-count">
              {cleared} / {tier.levels.length}
            </Text>
          </View>
          <View className="flip-levels">
            {tier.levels.map(({ id, number, target }) => {
              const locked = number > cleared + 1;
              const completed = number <= cleared;
              const active = selected.id === id;
              const status = locked ? "未解锁" : completed ? "已通关" : "已解锁";
              const record = best[id] === target ? "最优" : best[id] ? `最佳${best[id]}步` : "";
              return (
                <Button
                  key={id}
                  className={
                    active
                      ? "flip-level flip-level-selected"
                      : locked
                        ? "flip-level flip-locked"
                        : "flip-level"
                  }
                  disabled={locked}
                  ariaLabel={`第 ${number} 关，目标 ${target} 步，${status} ${record}${active ? "，已选择" : ""}`}
                  onClick={() => setSelectedNumber(number)}
                >
                  <Text>{number}</Text>
                  {record && <Text className="flip-best">{record}</Text>}
                  {locked && <View className="flip-level-lock" />}
                  {completed && !record && <View className="flip-level-check" />}
                </Button>
              );
            })}
          </View>
        </View>
        {improve && (
          <Button className="training-choice" onClick={() => setSelectedNumber(improve.number)}>
            {selected.id === improve.id ? "已选" : "切换到"}第 {improve.number} 关 · 挑战少走{" "}
            {best[improve.id] - improve.target} 步
          </Button>
        )}
        <Text className="training-rule">
          {selected.number <= 3
            ? "先看角落，按角只翻动三格。"
            : selected.number <= 10
              ? "同一格按两次会抵消，按键顺序不影响结果。"
              : selected.number <= 15
                ? "进阶 · 先试第一行，再点亮灯正下方的格子，逐行清空。"
                : "进阶 · 末行还有亮灯？换一组首行按法，再逐行向下推。"}
        </Text>
      </View>
    </TrainingStart>
  );
}
