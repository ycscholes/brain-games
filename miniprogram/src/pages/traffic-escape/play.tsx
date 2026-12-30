import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View, type ITouchEvent } from "@tarojs/components";
import Taro, { getCurrentInstance, useUnload, useReady, useResize, useDidHide } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { usePlayObservation } from "../../utils/usePlayObservation";
import { shouldRedirectInvalidGameRun } from "../../utils/gameRoute";
import { useGameAtlas } from "../../hooks/useGameAtlas";
import {
  abandonTrafficEscapeRun,
  reviseRun,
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
import { createTrafficDrag } from "./drag";
import { levelOf, chapterOf, chapters, readCampaign } from "./campaign";
import { isRandomPuzzle } from "./random";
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
  const [feedback, setFeedback] = useState("按住车身拖动，横车左右移，竖车上下移。");
  const vehicleAtlasUrl = useGameAtlas("vehicles");
  const overheadUrl = useGameAtlas("overhead");

  const cellSize = useRef(0);
  const drag = useRef<{ id: string; track: ReturnType<typeof createTrafficDrag> } | null>(null);
  const [preview, setPreview] = useState<{ id: string; offset: number } | null>(null);
  const cancelDrag = () => {
    drag.current = null;
    setPreview(null);
  };
  const measureCell = () => {
    Taro.nextTick(() => {
      Taro.createSelectorQuery()
        .select(".traffic-cell")
        .boundingClientRect((rect) => {
          if (rect && !Array.isArray(rect) && rect.width > 0) cellSize.current = rect.width;
        })
        .exec();
    });
  };
  useReady(measureCell);
  useResize(() => {
    cancelDrag();
    measureCell();
  });
  useDidHide(cancelDrag);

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
      const level = levelOf(payload.puzzle.id);
      const random = isRandomPuzzle(payload.puzzle.id);
      const score = scoreTrafficEscapeGame({
        optimalMoves: level || random ? payload.puzzle.solutionMoves.length : undefined,
        difficulty: payload.difficulty,
        elapsedSeconds: durationSeconds,
        moveCount: payload.trafficState.moveCount,
        hintCount: nextHints,
        completed: true,
      });
      const prefix = random ? "traffic_random_best" : STORAGE_KEY_PREFIX;
      const best = Number(Taro.getStorageSync(`${prefix}_${payload.difficulty}`) || 0) || 0;
      const storageKey = `${prefix}_moves_${payload.difficulty}`;
      const records: Record<string, number> = Taro.getStorageSync(storageKey) || {};
      const layout = trafficLayoutKey(payload.puzzle);
      const prior = level ? readCampaign().records[level - 1]?.moves : records[layout];
      const bestMoves = Math.min(prior || Infinity, payload.trafficState.moveCount);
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

      playComplete();
      if (settled.settlement.gauntletHandled) return;
      // Keep only the 100 most recent layouts.
      delete records[layout];
      records[layout] = bestMoves;
      Taro.setStorageSync(storageKey, Object.fromEntries(Object.entries(records).slice(-100)));
      if (score > best) Taro.setStorageSync(`${prefix}_${payload.difficulty}`, score);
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
        history: [...(run.payload.history ?? []), move],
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

  const backToStart = useCallback(
    (unloading = false) => {
      if (!run || run.status !== "active") return;
      const durationSeconds = Math.max(
        1,
        Math.round((clock.now() - run.payload.startedAt) / 1_000),
      );
      const settlement = abandonTrafficEscapeRun(runId, {
        gameId: "traffic-escape",
        score: 0,
        durationSeconds,
        difficulty: run.payload.difficulty,
        outcome: "interrupted",
      });
      if (unloading || !settlement || settlement.gauntletHandled) return;
      void Taro.navigateBack().catch(() => Taro.redirectTo({ url: "/pages/traffic-escape/index" }));
    },
    [clock, run, runId],
  );

  useUnload(() => backToStart(true));

  if (!run || run.status !== "active") return null;
  const { payload } = run;
  const level = levelOf(payload.puzzle.id);
  const random = isRandomPuzzle(payload.puzzle.id);
  const revise = (reset: boolean) => {
    if (drag.current) return;
    const updated = reviseRun(runId, reset);
    if (updated) {
      setRun(updated);
      setFeedback(reset ? "已重置车阵，计时和提示次数保留。" : "已撤销上一步。");
    }
  };
  const selectedVehicle = payload.trafficState.vehicles.find((v) => v.id === preview?.id);
  const renderVehicle = (vehicle: TrafficVehicle) => {
    const selected = vehicle.id === preview?.id;
    const horizontal = vehicle.orientation === "horizontal";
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
          transform: selected ? `translate${horizontal ? "X" : "Y"}(${preview.offset}px)` : "",
        }}
        onTouchStart={(event) => {
          const e = event as ITouchEvent;
          if (e.touches.length !== 1) return cancelDrag();
          if (!cellSize.current) return measureCell();
          const deltas = getTrafficEscapeLegalMoves(payload.puzzle, payload.trafficState)
            .filter((move) => move.vehicleId === vehicle.id)
            .map((move) => move.delta);
          drag.current = {
            id: vehicle.id,
            track: createTrafficDrag(horizontal, e.touches[0], cellSize.current, deltas),
          };
          setPreview({ id: vehicle.id, offset: 0 });
        }}
        onTouchMove={(event) => {
          const e = event as ITouchEvent;
          if (drag.current?.id !== vehicle.id) return;
          if (e.touches.length !== 1) return cancelDrag();
          const { offset } = drag.current.track(e.touches[0]);
          setPreview({ id: vehicle.id, offset });
        }}
        onTouchCancel={cancelDrag}
        onTouchEnd={(event) => {
          const e = event as ITouchEvent;
          const active = drag.current;
          if (active?.id !== vehicle.id) return;
          cancelDrag();
          if (!e.changedTouches.length || e.touches.length) return;
          const { delta, blocked } = active.track(e.changedTouches[0]);
          if (delta) applyMove({ vehicleId: vehicle.id, delta });
          else if (blocked) setFeedback("这边被挡住了，换个方向或先移开其他车。");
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
          <View onClick={() => backToStart()}>
            <Text className="traffic-hud-label">返回</Text>
            <Text className="traffic-hud-value">‹</Text>
          </View>
        </View>
        <View className="traffic-feedback-card">
          <Text className="traffic-feedback-title">
            {selectedVehicle
              ? `${selectedVehicle.isTarget ? "红车" : "拖动车辆"} · 向${selectedVehicle.orientation === "vertical" ? "上 / 下" : "左 / 右"}拖动`
              : level
                ? `第 ${level} 关 · ${chapters[chapterOf(level)]} · 最优 ${payload.puzzle.solutionMoves.length} 步`
                : random
                  ? `随机挑战 · ${payload.difficulty === "hard" ? "困难" : "普通"} · 最优 ${payload.puzzle.solutionMoves.length} 步`
                  : "让红车开到右侧出口"}
          </Text>
          <Text className="traffic-feedback-copy">{feedback}</Text>
        </View>
        <View className="traffic-board-shell" catchMove>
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
              <View
                className="traffic-cell"
                key={index}
                style={{
                  gridColumn: String((index % payload.puzzle.size) + 1),
                  gridRow: String(Math.floor(index / payload.puzzle.size) + 1),
                }}
              />
            ))}
            {payload.trafficState.vehicles.map(renderVehicle)}
          </View>
        </View>
        <View className="traffic-controls-card">
          <Text className="traffic-controls-label">
            {level || random
              ? "重置保留计时和提示次数 · 每次提示扣 4 分"
              : `一次拖动多格也算一步 · 参考 ${payload.puzzle.solutionMoves.length} 步`}
          </Text>
          <View className="traffic-tools">
            {(!!level || random) && (
              <>
                <View
                  className="traffic-secondary-button traffic-secondary-button-text"
                  style={{ opacity: payload.trafficState.moveCount ? 1 : 0.45 }}
                  onClick={() => revise(false)}
                >
                  撤销
                </View>
                <View
                  className="traffic-secondary-button traffic-secondary-button-text"
                  onClick={() => revise(true)}
                >
                  重置
                </View>
              </>
            )}
            <View
              className="traffic-secondary-button"
              onClick={() => {
                if (drag.current) return;
                const hint = getTrafficEscapeHint(payload.puzzle, payload.trafficState);
                if (hint) applyMove(hint, true);
                else setFeedback("暂时找不到下一步，本次未扣分。");
              }}
            >
              <Text className="traffic-secondary-button-text">
                {level || random ? "提示一步" : "提示一步（−4 分）"}
              </Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}
