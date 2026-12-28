import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { getCurrentInstance, useUnload } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { usePlayObservation } from "../../utils/usePlayObservation";
import { shouldRedirectInvalidGameRun } from "../../utils/gameRoute";
import { useGameAtlas } from "../../hooks/useGameAtlas";
import {
  abandonTrafficEscapeRun,
  markRoute,
  readTrafficEscapeRun,
  settleTrafficEscapeCompletion,
  updateTrafficEscapeRun,
  type TrafficEscapeRun,
} from "./run";
import { usePageShare } from "../../utils/share";
import {
  playComplete,
  playCorrect,
  playTap,
  playWrong,
} from "../../services/audio/audioFeedbackService";
import {
  applyTrafficEscapeMove,
  getTrafficEscapeHint,
  getTrafficEscapeLegalMoves,
  isTrafficEscapeSolved,
  trafficLayoutKey,
  scoreTrafficEscapeGame,
  type TrafficEscapeMove,
  type TrafficVehicle,
} from "./gameLogic";
import {
  getTrafficVehicleAtlasClassName,
  getTrafficVehicleAtlasCropStyle,
  getTrafficVehicleAtlasMaskStyle,
} from "./vehicleAtlas";
import "./index.scss";

const STORAGE_KEY_PREFIX = "traffic_escape_best";

export default function TrafficEscapePlay() {
  const clock = useGameClock();
  usePageShare("pages/traffic-escape/index");
  const params = getCurrentInstance().router?.params ?? {};
  const runId = typeof params.runId === "string" ? params.runId : "";
  const [run, setRun] = useState<TrafficEscapeRun | null>(() => readTrafficEscapeRun(runId));
  usePlayObservation(run);
  const allowSettledRef = useRef(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [feedback, setFeedback] = useState("红车驶向右侧出口。先腾出它前方的车道。");
  const vehicleAtlasUrl = useGameAtlas("vehicles");
  const overheadUrl = useGameAtlas("overhead");

  useEffect(() => {
    if (shouldRedirectInvalidGameRun(runId, run?.status, allowSettledRef.current))
      void Taro.redirectTo({ url: "/pages/traffic-escape/index" });
  }, [run, runId]);
  const runStartedAt = run?.payload.startedAt;
  const runStatus = run?.status;

  useEffect(() => {
    if (!runStartedAt || runStatus !== "active") return undefined;
    const timer = clock.repeat(
      () => setElapsedSeconds(Math.max(1, Math.floor((clock.now() - runStartedAt) / 1000))),
      1_000,
    );
    return () => clock.cancel(timer);
  }, [clock, runStartedAt, runStatus]);

  const finishGame = useCallback(
    (nextRun: TrafficEscapeRun, nextHints: number) => {
      const { payload } = nextRun;
      const durationSeconds = Math.max(1, Math.round((clock.now() - payload.startedAt) / 1_000));
      const score = scoreTrafficEscapeGame({
        difficulty: payload.difficulty,
        elapsedSeconds: durationSeconds,
        moveCount: payload.trafficState.moveCount,
        hintCount: nextHints,
        completed: true,
      });
      const best =
        Number(Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${payload.difficulty}`) || 0) || 0;
      const storageKey = `${STORAGE_KEY_PREFIX}_moves_${payload.difficulty}`;
      const records: Record<string, number> = Taro.getStorageSync(storageKey) || {};
      const layout = trafficLayoutKey(payload.puzzle);
      const bestMoves = Math.min(records[layout] || Infinity, payload.trafficState.moveCount);
      allowSettledRef.current = true;
      const settled = settleTrafficEscapeCompletion(
        runId,
        {
          score,
          awardedPoints: 0,
          durationSeconds,
          moveCount: payload.trafficState.moveCount,
          hintCount: nextHints,
          isNewBest: score > best,
          bestMoves,
        },
        {
          gameId: "traffic-escape",
          score,
          durationSeconds,
          difficulty: payload.difficulty,
          outcome: "completed",
        },
      );
      if (!settled) return;
      markRoute(payload);
      playComplete();
      // Ordinary boards are generated on demand. Keep only the 100 most recent layouts.
      delete records[layout];
      records[layout] = bestMoves;
      Taro.setStorageSync(storageKey, Object.fromEntries(Object.entries(records).slice(-100)));
      if (settled.settlement.gauntletHandled) return;
      if (score > best) Taro.setStorageSync(`${STORAGE_KEY_PREFIX}_${payload.difficulty}`, score);
      void Taro.redirectTo({
        url: `/pages/traffic-escape/result?runId=${encodeURIComponent(runId)}`,
      });
    },
    [clock, runId],
  );

  const applyMove = useCallback(
    (move: TrafficEscapeMove, usedHint = false) => {
      if (!run || run.status !== "active") return;
      const result = applyTrafficEscapeMove(run.payload.puzzle, run.payload.trafficState, move);
      playTap();
      if (!result.moved) {
        playWrong();
        setFeedback("这边被其他车辆堵住了，换个方向试试。");
        return;
      }
      const hintCount = run.payload.hintCount + (usedHint ? 1 : 0);
      const updated = updateTrafficEscapeRun(runId, {
        trafficState: result.state,
        hintMove: null,
        hintCount,
      });
      if (!updated) return;
      playCorrect();
      setRun(updated);
      const moved = run.payload.trafficState.vehicles.find((v) => v.id === move.vehicleId);
      if (usedHint && moved) {
        const direction =
          moved.orientation === "vertical"
            ? move.delta < 0
              ? "上"
              : "下"
            : move.delta < 0
              ? "左"
              : "右";
        setFeedback(
          `提示：第${moved.row + 1}行第${moved.col + 1}列的车向${direction}移了${Math.abs(move.delta)}格。`,
        );
      } else setFeedback("调度成功，继续观察出口通道。");
      if (isTrafficEscapeSolved(updated.payload.puzzle, result.state))
        finishGame(updated, hintCount);
    },
    [finishGame, run, runId],
  );

  const backToStart = useCallback(() => {
    if (!run || run.status !== "active") return;
    const durationSeconds = Math.max(1, Math.round((clock.now() - run.payload.startedAt) / 1_000));
    const settlement = abandonTrafficEscapeRun(runId, {
      gameId: "traffic-escape",
      score: 0,
      durationSeconds,
      difficulty: run.payload.difficulty,
      outcome: "interrupted",
    });
    if (!settlement || settlement.gauntletHandled) return;
    void Taro.navigateBack().catch(() => Taro.redirectTo({ url: "/pages/traffic-escape/index" }));
  }, [clock, run, runId]);

  useUnload(backToStart);

  if (!run || run.status !== "active") return null;
  const { payload } = run;
  const selectedVehicle =
    payload.trafficState.vehicles.find((vehicle) => vehicle.id === payload.selectedVehicleId) ??
    null;
  const choices = getTrafficEscapeLegalMoves(payload.puzzle, payload.trafficState)
    .filter((move) => move.vehicleId === selectedVehicle?.id)
    .sort((a, b) => a.delta - b.delta);
  const moveButton = (delta: number, label: string) => (
    <View
      key={delta}
      className="traffic-move-button"
      onClick={() => {
        if (!selectedVehicle) {
          setFeedback("先选中一辆车。");
          return;
        }
        applyMove({ vehicleId: selectedVehicle.id, delta });
      }}
    >
      <Text className="traffic-move-button-text">{label}</Text>
    </View>
  );
  const renderVehicle = (vehicle: TrafficVehicle) => {
    const selected = vehicle.id === payload.selectedVehicleId;
    const appearance = vehicle.appearance ?? "sport";
    const overheadColumn =
      vehicle.length === 3
        ? appearance === "city-bus" || appearance === "stretch-sedan"
          ? 3
          : 4
        : appearance === "city-taxi"
          ? 2
          : appearance === "pink-sport"
            ? 1
            : 0;
    const className = getTrafficVehicleAtlasClassName(
      appearance,
      vehicle.length,
      vehicle.orientation,
      selected,
    );
    return (
      <View
        key={vehicle.id}
        className={`traffic-vehicle traffic-vehicle-has-atlas ${selected ? "traffic-vehicle-selected" : ""}`}
        style={{
          gridColumn: `${vehicle.col + 1} / span ${vehicle.orientation === "horizontal" ? vehicle.length : 1}`,
          gridRow: `${vehicle.row + 1} / span ${vehicle.orientation === "horizontal" ? 1 : vehicle.length}`,
        }}
        onClick={() => {
          const updated = updateTrafficEscapeRun(runId, {
            selectedVehicleId: vehicle.id,
            hintMove: null,
          });
          if (updated) setRun(updated);
        }}
      >
        {vehicle.orientation === "vertical" ? (
          <View
            className={`traffic-overhead ${vehicle.length === 2 ? "traffic-overhead-short" : ""}`}
            style={{
              backgroundImage: overheadUrl ? `url(${overheadUrl})` : "",
              backgroundPosition: `${overheadColumn * 25}% 50%`,
            }}
          />
        ) : (
          <>
            <View
              className={`traffic-vehicle-atlas-mask ${className}`}
              style={getTrafficVehicleAtlasMaskStyle(appearance, vehicle.length, vehicleAtlasUrl)}
            />
            <View
              className={`traffic-vehicle-atlas-viewport ${className}`}
              style={getTrafficVehicleAtlasCropStyle(appearance, vehicle.length, vehicleAtlasUrl)}
            />
          </>
        )}
        {vehicle.isTarget ? <Text className="traffic-vehicle-mark">出</Text> : null}
      </View>
    );
  };
  return (
    <View className="traffic-escape-page training-play">
      <View className="traffic-play">
        <View className="traffic-hud">
          <View>
            <Text className="traffic-hud-label">已用时间</Text>
            <Text className="traffic-hud-value">{elapsedSeconds}s</Text>
          </View>
          <View className="traffic-hud-divider" />
          <View>
            <Text className="traffic-hud-label">调度</Text>
            <Text className="traffic-hud-value">{payload.trafficState.moveCount} 次</Text>
          </View>
          <View className="traffic-hud-divider" />
          <View>
            <Text className="traffic-hud-label">提示</Text>
            <Text className="traffic-hud-value">{payload.hintCount}</Text>
          </View>
          <View className="traffic-hud-divider" />
          <View onClick={backToStart}>
            <Text className="traffic-hud-label">返回</Text>
            <Text className="traffic-hud-value">‹</Text>
          </View>
        </View>
        <View className="traffic-feedback-card">
          <Text className="traffic-feedback-title">
            {selectedVehicle
              ? `${selectedVehicle.isTarget ? "红车" : "已选车辆"} · 可向${selectedVehicle.orientation === "vertical" ? "上 / 下" : "左 / 右"}调度`
              : "让红车开到右侧出口"}
          </Text>
          <Text className="traffic-feedback-copy">{feedback}</Text>
        </View>
        <View className="traffic-board-shell">
          <View
            className="traffic-exit-sign"
            style={{ top: `${(100 * (payload.puzzle.exitRow + 0.5)) / payload.puzzle.size}%` }}
          >
            <Text className="traffic-exit-sign-text">➜</Text>
          </View>
          <View
            className="traffic-board"
            style={{
              gridTemplateColumns: `repeat(${payload.puzzle.size}, 1fr)`,
              gridTemplateRows: `repeat(${payload.puzzle.size}, 1fr)`,
            }}
          >
            {Array.from({ length: payload.puzzle.size * payload.puzzle.size }, (_, index) => (
              <View className="traffic-cell" key={index} />
            ))}
            {payload.trafficState.vehicles.map(renderVehicle)}
          </View>
        </View>
        <View className="traffic-controls-card">
          <Text className="traffic-controls-label">
            移动已选车辆 · 参考 {payload.puzzle.solutionMoves.length} 步
          </Text>
          <View
            className="traffic-controls-row"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, choices.length)}, minmax(0,1fr))` }}
          >
            {!choices.length && (
              <Text className="traffic-feedback-copy">这辆车被挡住了，先选另一辆车</Text>
            )}
            {choices.map(({ delta }) => {
              const arrows = selectedVehicle?.orientation === "vertical" ? ["↑", "↓"] : ["←", "→"];
              return moveButton(delta, arrows[delta < 0 ? 0 : 1] + " " + Math.abs(delta) + "格");
            })}
          </View>
          <View
            className="traffic-secondary-button"
            onClick={() => {
              const hint = getTrafficEscapeHint(payload.puzzle, payload.trafficState);
              if (hint) applyMove(hint, true);
              else setFeedback("暂时找不到下一步，本次未扣分。");
            }}
          >
            <Text className="traffic-secondary-button-text">💡 提示一步（−4 分）</Text>
          </View>
        </View>
      </View>
    </View>
  );
}
