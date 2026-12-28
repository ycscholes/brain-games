import { useEffect, useMemo, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { TrainingResult } from "../../components/TrainingSurface";
import StickerShareButton from "../../components/stickers/StickerShareButton";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { readGameRouteParams, replaceWithGamePlay } from "../../utils/gameRoute";
import { getTrainingDifficultyLabel } from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import {
  TRACKING_DURATION,
  trackingReplay,
  hiddenDuringTracking,
  STORAGE_KEY_PREFIX,
} from "./gameLogic";
import { createMultipleObjectTrackingRun, readMultipleObjectTrackingRun } from "./run";

export default function MultipleObjectTrackingResult() {
  const clock = useGameClock();
  usePageShare("pages/multiple-object-tracking/index");
  const runId = getCurrentInstance().router?.params?.runId ?? "";
  const [run] = useState(() => readMultipleObjectTrackingRun(runId));
  const frameAt = useMemo(
    () =>
      run?.payload.replayStart
        ? trackingReplay(run.payload.replayStart, run.payload.boardSize)
        : null,
    [run],
  );
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const duration = TRACKING_DURATION[run?.payload.difficulty ?? "normal"];
  useEffect(() => {
    if (!playing) return;
    const start = clock.now();
    const offset = elapsed ?? 0;
    const timer = clock.repeat(() => {
      const time = Math.min(duration, offset + (clock.now() - start) / 2);
      if (time >= duration) {
        setPlaying(false);
        setElapsed(null);
      } else setElapsed(time);
    }, 40);
    return () => clock.cancel(timer);
    // Capture the offset only when playback starts or resumes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, duration]);
  const isGauntletPreset = readGameGauntletModePreset() !== null;

  useEffect(() => {
    if (!run || run.status !== "settled" || !run.result) {
      void Taro.redirectTo({ url: "/pages/multiple-object-tracking/index" });
    }
  }, [run]);

  if (!run || run.status !== "settled" || !run.result) return null;
  const { result } = run;
  const best =
    Number(
      Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${run.payload.difficulty}`) ||
        (run.payload.difficulty === "normal" ? Taro.getStorageSync(STORAGE_KEY_PREFIX) : 0),
    ) || result.score;
  const restart = () => {
    const nextRun = createMultipleObjectTrackingRun(
      run.payload.difficulty,
      Date.now(),
      run.payload.boardSize,
      run.payload.occlusion,
    );
    void replaceWithGamePlay("multiple-object-tracking", nextRun.runId, readGameRouteParams());
  };

  const { circles, selectedIds } = run.payload;
  const origin = run.payload.replayStart;
  const replay = frameAt && elapsed !== null ? frameAt(elapsed) : null;
  const occluded =
    run.payload.occlusion &&
    elapsed !== null &&
    hiddenDuringTracking(elapsed, run.payload.difficulty, run.payload.score);
  const missed = circles.filter((c) => c.isTarget && !selectedIds.includes(c.id));
  const wrong = circles.filter((c) => !c.isTarget && selectedIds.includes(c.id));
  const position = (circle: (typeof circles)[number]) => {
    const { width, height } = run.payload.boardSize;
    const row = circle.y < height / 3 ? "上" : circle.y < (2 * height) / 3 ? "中" : "下";
    const col = circle.x < width / 3 ? "左" : circle.x < (2 * width) / 3 ? "中" : "右";
    return col + row;
  };
  const mistakes = wrong.length
    ? [
        {
          prompt: "最后一轮 · 停止时的位置",
          given: "误选 " + wrong.map(position).join("、"),
          expected: "漏选 " + missed.map(position).join("、"),
          note: "按九宫格划分区域，多个目标可能停在同一区域。",
        },
      ]
    : [];
  return (
    <TrainingResult
      gameId="multiple-object-tracking"
      score={result.score}
      points={result.awardedPoints}
      record={result.isNewBest}
      details={[
        `${run.payload.occlusion ? "隐踪 · " : ""}${getTrainingDifficultyLabel(run.payload.difficulty)} · 连续 ${result.score} 轮正确`,
        `末轮追踪 ${run.payload.targetCount} 个 · 漏选 ${missed.length} 个 · 误选 ${wrong.length} 个`,
        `历史最高 ${best} 分 · 下次挑战连对 ${best + 1} 轮`,
      ]}
      onRestart={restart}
      mistakes={mistakes}
    >
      {wrong.length > 0 && (
        <View className="training-box">
          <Text className="training-heading">
            {replay
              ? "绿色为目标 · 红色为误选" + (occluded ? " · 原局隐踪" : "")
              : "末轮位置 · ✓ 选对　× 误选　？漏选"}
          </Text>
          <View
            style={{
              position: "relative",
              width: "100%",
              paddingBottom: `${(100 * run.payload.boardSize.height) / run.payload.boardSize.width}%`,
              background: "#edf2f7",
              borderRadius: "12px",
            }}
          >
            {(replay ?? circles).map((circle) => {
              const selected = selectedIds.includes(circle.id);
              const label = circle.isTarget ? (selected ? "✓" : "？") : selected ? "×" : "";
              return (
                <Text
                  key={circle.id}
                  style={{
                    position: "absolute",
                    left: `${(100 * circle.x) / run.payload.boardSize.width}%`,
                    top: `${(100 * circle.y) / run.payload.boardSize.height}%`,
                    transform: "translate(-50%, -50%)",
                    background:
                      replay && circle.isTarget
                        ? "#13765b"
                        : label === "✓"
                          ? "#13765b"
                          : label
                            ? "#a43c28"
                            : "#c3ced9",
                    color: "#fff",
                    borderRadius: "50%",
                    width: "24px",
                    height: "24px",
                    lineHeight: "24px",
                    textAlign: "center",
                    fontSize: "16px",
                  }}
                >
                  {replay && circle.isTarget ? "●" : label}
                </Text>
              );
            })}
          </View>
          {origin && (
            <>
              <Text className="training-rule">
                末轮 · {((elapsed ?? duration) / 1000).toFixed(1)} / {duration / 1000} 秒
              </Text>
              <View className="training-choices training-three">
                <View
                  className="training-choice"
                  onClick={() => {
                    setPlaying(false);
                    setElapsed(Math.max(0, (elapsed ?? duration) - 500));
                  }}
                >
                  <Text className="training-option">退 0.5 秒</Text>
                </View>
                <View
                  className="training-choice training-chosen"
                  onClick={() => {
                    if (elapsed === null) setElapsed(0);
                    setPlaying(!playing);
                  }}
                >
                  <Text className="training-option">
                    {playing ? "暂停" : elapsed === null ? "半速回放" : "继续"}
                  </Text>
                </View>
                <View
                  className="training-choice"
                  onClick={() => {
                    setPlaying(false);
                    setElapsed(null);
                  }}
                >
                  <Text className="training-option">看终点</Text>
                </View>
              </View>
            </>
          )}
        </View>
      )}
      <StickerShareButton
        gameTitle="追踪任务"
        score={result.score}
        pagePath="pages/multiple-object-tracking/index"
        isGauntlet={isGauntletPreset}
      />
    </TrainingResult>
  );
}
