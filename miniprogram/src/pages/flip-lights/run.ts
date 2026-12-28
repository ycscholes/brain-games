import Taro from "@tarojs/taro";
import { settleGame } from "../../services/gameSettlementService";
import {
  abandonGameRun,
  createGameRun,
  readGameRun,
  settleGameRun,
  updateGameRun,
  updateSettledGameRunResult,
} from "../../utils/gameFlowSession";
import { FLIP_LIGHTS_BEST_MOVES_KEY, FLIP_LIGHTS_CLEARED_KEY } from "../../utils/trainingStorage";
import {
  FLIP_LIGHTS_TIERS,
  dailyLights,
  localDay,
  flip,
  getFlipLightsLevel,
  scoreRound,
  shortestSolution,
} from "./gameLogic";

const GAME_ID = "flip-lights";

// The original string-board campaign grew from 9 to 38 cells with these row widths.
const PREVIOUS_CAMPAIGN_COLUMNS = [
  3, 3, 3, 3, 4, 4, 4, 3, 4, 4, 4, 4, 5, 5, 5, 5, 4, 5, 5, 5, 5, 5, 6, 6, 8, 6, 6, 6, 8, 6,
];

interface RunPayload {
  levelId: number;
  daily?: ReturnType<typeof dailyLights>;
  board: string;
  moves: number;
  startedAt: number;
  legacy?: true;
  compact?: true;
  history?: number[];
  hint?: number | null;
}

type StoredRunPayload = Omit<RunPayload, "board"> & { board: string | number };

interface RunResult {
  moves: number;
  score: number;
  awardedPoints: number;
}

export function readBestMoves(): Record<number, number> {
  const raw = Taro.getStorageSync(FLIP_LIGHTS_BEST_MOVES_KEY);
  const best: Record<number, number> = {};
  for (const { levels } of FLIP_LIGHTS_TIERS) {
    for (const { id, target } of levels) {
      const moves = raw?.[id];
      if (Number.isSafeInteger(moves) && moves >= target) best[id] = moves;
    }
  }
  return best;
}

export function readFlipLightsProgress() {
  const progress: unknown = Taro.getStorageSync(FLIP_LIGHTS_CLEARED_KEY);
  const hasTierProgress = Array.isArray(progress);
  const counts = hasTierProgress ? progress : [progress];
  return FLIP_LIGHTS_TIERS.map(({ levels }, index) => {
    const value: unknown = counts[index];
    const limit = hasTierProgress ? levels.length : 9;
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= limit
      ? value
      : 0;
  });
}

export function readFlipLightsCleared(tierIndex: number) {
  return readFlipLightsProgress()[tierIndex] ?? 0;
}

const DAILY_KEY = "flip_lights_daily_v1";

export function readDailyBest(tierIndex: number, day = localDay()) {
  const saved = Taro.getStorageSync(DAILY_KEY);
  return saved?.day === day ? Number(saved.moves?.[tierIndex]) || 0 : 0;
}

export function createDailyLightsRun(tierIndex: number, day = localDay()) {
  const daily = dailyLights(tierIndex, day);
  return createGameRun<RunPayload>(GAME_ID, {
    levelId: FLIP_LIGHTS_TIERS[tierIndex].levels[0].id,
    daily,
    board: daily.board,
    compact: true,
    history: [],
    moves: 0,
    startedAt: Date.now(),
  });
}

export function createFlipLightsRun(levelId: number) {
  const level = getFlipLightsLevel(levelId);
  if (!level || level.number > readFlipLightsCleared(level.tierIndex) + 1) return null;
  return createGameRun<RunPayload>(GAME_ID, {
    levelId,
    board: level.board,
    compact: true,
    history: [],
    moves: 0,
    startedAt: Date.now(),
  });
}

export function getFlipLightsRunLevel({ levelId, legacy, compact, board, daily }: RunPayload) {
  const level = getFlipLightsLevel(levelId);
  if (!level || typeof board !== "string") return undefined;
  let columns: number;
  if (legacy) {
    if (levelId > 9 || board.length !== 9) return undefined;
    columns = 3;
  } else if (compact) {
    if (board.length !== level.board.length) return undefined;
    columns = level.columns;
  } else if (board.length === (5 + level.tierIndex) ** 2) {
    columns = 5 + level.tierIndex;
  } else if (board.length === levelId + 8) {
    columns = PREVIOUS_CAMPAIGN_COLUMNS[levelId - 1];
  } else {
    return undefined;
  }
  const tier = FLIP_LIGHTS_TIERS[level.tierIndex];
  return {
    ...level,
    columns,
    target: daily?.target ?? (compact && !legacy ? level.target : levelId),
    tierLabel: tier.label,
    mode: legacy ? "cross-3x3" : "cross-campaign",
    difficulty: legacy ? (levelId < 5 ? ("normal" as const) : ("hard" as const)) : tier.difficulty,
  };
}

export function readFlipLightsRun(runId: string) {
  const run = readGameRun<StoredRunPayload, RunResult>(GAME_ID, runId);
  if (!run) return null;
  const { board, ...stored } = run.payload;
  if (typeof board === "number" && (!Number.isInteger(board) || board < 0 || board > 511)) {
    return null;
  }
  const payload: RunPayload =
    typeof board === "number"
      ? {
          ...stored,
          legacy: true,
          board: Array.from({ length: 9 }, (_, cell) => String((board >> cell) & 1)).join(""),
        }
      : { ...stored, board };
  const level = getFlipLightsRunLevel(payload);
  if (
    !level ||
    !Number.isInteger(payload.moves) ||
    payload.moves < 0 ||
    !Number.isFinite(payload.startedAt) ||
    (payload.history !== undefined &&
      (!Array.isArray(payload.history) ||
        payload.history.length > payload.moves ||
        payload.history.some(
          (cell) => !Number.isInteger(cell) || cell < 0 || cell >= payload.board.length,
        ))) ||
    /[^01]/.test(payload.board)
  ) {
    return null;
  }
  return { ...run, payload };
}

export function applyFlipLightsTool(runId: string, tool: "undo" | "reset" | "hint") {
  const run = readFlipLightsRun(runId);
  if (!run || run.status !== "active" || !run.payload.compact || run.payload.legacy) return null;
  const { board, moves, history = [], levelId, hint } = run.payload;
  const level = getFlipLightsLevel(levelId);
  if (tool === "hint") {
    if (hint !== undefined) return null;
    const cell = shortestSolution(board, level.columns)?.[0];
    if (cell === undefined) return null;
    return updateGameRun<RunPayload>(GAME_ID, runId, { hint: cell });
  }
  const last = history[history.length - 1];
  if (!moves || (tool === "undo" && last === undefined)) return null;
  return updateGameRun<RunPayload>(GAME_ID, runId, {
    board:
      tool === "reset"
        ? (run.payload.daily?.board ?? level.board)
        : flip(board, level.columns, last),
    moves: tool === "reset" ? 0 : moves - 1,
    history: tool === "reset" ? [] : history.slice(0, -1),
    hint: hint === undefined ? undefined : null,
  });
}

export function pressFlipLightsSwitch(runId: string, cell: number, now = Date.now()) {
  const run = readFlipLightsRun(runId);
  if (
    !run ||
    run.status !== "active" ||
    !Number.isInteger(cell) ||
    cell < 0 ||
    cell >= run.payload.board.length
  ) {
    return null;
  }
  const level = getFlipLightsRunLevel(run.payload);
  if (!level) return null;

  const board = flip(run.payload.board, level.columns, cell);
  const moves = run.payload.moves + 1;
  const payload = { ...run.payload, board, moves };
  if (payload.compact) {
    payload.history = [...(payload.history ?? []).slice(-49), cell];
    if (payload.hint !== undefined) payload.hint = null;
  }
  const updated = updateGameRun<RunPayload>(GAME_ID, runId, payload);
  if (!updated || board.includes("1")) return updated;

  const score = scoreRound(moves, level.target);
  const result = { moves, score, awardedPoints: 0 };
  const settled = settleGameRun<StoredRunPayload, RunResult>(GAME_ID, runId, result);
  if (!settled) return null;

  if (payload.daily) {
    const { day } = payload.daily;
    if (day === localDay() && moves < (readDailyBest(level.tierIndex, day) || Infinity)) {
      const records = FLIP_LIGHTS_TIERS.map((_, index) => readDailyBest(index, day));
      records[level.tierIndex] = moves;
      Taro.setStorageSync(DAILY_KEY, { day, moves: records });
    }
    return { ...settled, payload };
  }

  const { awardedPoints } = settleGame({
    gameId: GAME_ID,
    difficulty: level.difficulty,
    mode: level.mode,
    score,
    outcome: "completed",
    durationSeconds: elapsedSeconds(run.payload.startedAt, now),
  });
  const progress = readFlipLightsProgress();
  if (level.number > progress[level.tierIndex]) {
    progress[level.tierIndex] = level.number;
    Taro.setStorageSync(FLIP_LIGHTS_CLEARED_KEY, progress);
  }
  if (payload.compact && !payload.legacy) {
    const best = readBestMoves();
    if (moves < (best[level.id] ?? Infinity)) {
      best[level.id] = moves;
      Taro.setStorageSync(FLIP_LIGHTS_BEST_MOVES_KEY, best);
    }
  }
  const completed = updateSettledGameRunResult<StoredRunPayload, RunResult>(GAME_ID, runId, {
    awardedPoints,
  });
  return { ...(completed ?? settled), payload };
}

function elapsedSeconds(startedAt: number, now: number) {
  return Math.max(1, Math.round((now - startedAt) / 1000));
}

export function abandonFlipLightsRun(runId: string, now = Date.now()) {
  const run = readFlipLightsRun(runId);
  if (!run || !abandonGameRun<StoredRunPayload>(GAME_ID, runId)) return;
  const level = getFlipLightsRunLevel(run.payload);
  if (!level || run.payload.daily) return;
  settleGame({
    gameId: GAME_ID,
    difficulty: level.difficulty,
    mode: level.mode,
    score: 0,
    outcome: "interrupted",
    durationSeconds: elapsedSeconds(run.payload.startedAt, now),
  });
}
