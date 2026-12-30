import Taro from "@tarojs/taro";
import { CERTIFIED_TRAFFIC_ESCAPE_HARD_PUZZLES as routes } from "./hardPuzzles.generated";
import { chooseBoard, isRandomPuzzle, randomPuzzle } from "./random";
import { campaignLevel, saveCompletion, readCampaign, levelOf } from "./campaign";
import type { TrainingDifficulty } from "../../utils/trainingStorage";
import {
  abandonGameRun,
  createGameRun,
  readGameRun,
  settleGameRun,
  updateSettledGameRunResult,
  updateGameRun,
  type GameRun,
} from "../../utils/gameFlowSession";
import { settleGame } from "../../services/gameSettlementService";
import type { GameSettlementInput, GameSettlementResult } from "../../domain/training/settlement";
import {
  trafficRewardScore,
  scoreTrafficEscapeGame,
  trafficLayoutKey,
  applyTrafficEscapeMove,
  isTrafficEscapeSolved,
  createTrafficEscapePuzzle,
  drawNormalRoute,
  createTrafficEscapeState,
  type TrafficEscapeMove,
  type TrafficEscapePuzzle,
  type TrafficEscapeState,
} from "./gameLogic";

export interface TrafficEscapeRunPayload {
  difficulty: TrainingDifficulty;
  puzzle: TrafficEscapePuzzle;
  trafficState: TrafficEscapeState;
  selectedVehicleId: string;
  hintMove: TrafficEscapeMove | null;
  history?: TrafficEscapeMove[];
  hintCount: number;
  startedAt: number;
}

export interface TrafficEscapeRunResult {
  score: number;
  awardedPoints: number;
  durationSeconds: number;
  moveCount: number;
  hintCount: number;
  isNewBest: boolean;
  bestMoves?: number;
}

export type TrafficEscapeRun = GameRun<TrafficEscapeRunPayload, TrafficEscapeRunResult>;

const ROUTES_KEY = "traffic_routes_v1";

export function readRouteProgress() {
  const stored = Taro.getStorageSync(ROUTES_KEY);
  return routes.map(({ id }) => (stored?.[id] === 2 ? 2 : stored?.[id] === 1 ? 1 : 0));
}

export function markRoute(payload: TrafficEscapeRunPayload) {
  if (payload.difficulty !== "hard") return;
  const index = routes.findIndex((route) => route.id === payload.puzzle.id);
  if (index < 0) return;
  const progress = readRouteProgress();
  const perfect =
    !payload.hintCount && payload.trafficState.moveCount <= routes[index].solutionMoves.length;
  progress[index] = perfect || progress[index] === 2 ? 2 : 1;
  Taro.setStorageSync(ROUTES_KEY, Object.fromEntries(routes.map(({ id }, i) => [id, progress[i]])));
}

export function nextRouteIndex(previousId?: string) {
  const progress = readRouteProgress();
  const start = routes.findIndex((route) => route.id === previousId) + 1;
  const indices = progress.map((_, i) => (i + start) % progress.length);
  return (
    indices.find((i) => !progress[i]) ??
    indices.find((i) => progress[i] === 1 && routes[i].id !== previousId) ??
    indices[0]
  );
}

export function createTrafficEscapeRun(
  difficulty: TrainingDifficulty,
  seed = Date.now(),
  startedAt = Date.now(),
  puzzle = difficulty === "normal"
    ? drawNormalRoute(seed)
    : createTrafficEscapePuzzle(difficulty, seed),
) {
  return createGameRun("traffic-escape", {
    difficulty,
    puzzle,
    trafficState: createTrafficEscapeState(puzzle),
    selectedVehicleId: "target",
    hintMove: null,
    hintCount: 0,
    startedAt,
  });
}

export function readTrafficEscapeRun(runId: string) {
  return readGameRun<TrafficEscapeRunPayload, TrafficEscapeRunResult>("traffic-escape", runId);
}

export function updateTrafficEscapeRun(runId: string, patch: Partial<TrafficEscapeRunPayload>) {
  return updateGameRun<TrafficEscapeRunPayload>(
    "traffic-escape",
    runId,
    patch,
  ) as TrafficEscapeRun | null;
}

// Use the saved board for both the displayed score and the shared reward.
export function settleTrafficEscapeCompletion(
  runId: string,
  durationSeconds: number,
): { run: TrafficEscapeRun; settlement: GameSettlementResult } | null {
  const active = readTrafficEscapeRun(runId);
  if (
    !active ||
    active.status !== "active" ||
    !Number.isSafeInteger(durationSeconds) ||
    durationSeconds < 1
  )
    return null;
  const { puzzle, trafficState, hintCount, difficulty } = active.payload;
  const { moveCount } = trafficState;
  if (!isTrafficEscapeSolved(puzzle, trafficState) || moveCount < puzzle.solutionMoves.length)
    return null;
  const level = levelOf(puzzle.id);
  const random = isRandomPuzzle(puzzle.id);
  const score = scoreTrafficEscapeGame({
    optimalMoves: level || random ? puzzle.solutionMoves.length : undefined,
    elapsedSeconds: durationSeconds,
    difficulty,
    moveCount,
    hintCount,
    completed: true,
  });
  const prefix = random ? "traffic_random_best" : "traffic_escape_best";
  const bestKey = prefix + "_" + difficulty;
  const best = Number(Taro.getStorageSync(bestKey)) || 0;
  const storageKey = prefix + "_moves_" + difficulty;
  const records: Record<string, number> = level ? {} : Taro.getStorageSync(storageKey) || {};
  const layout = trafficLayoutKey(puzzle);
  const prior = level ? readCampaign().records[level - 1]?.moves : records[layout];
  const bestMoves = Math.min(prior || Infinity, moveCount);
  const settled = settleGameRun<TrafficEscapeRunPayload, TrafficEscapeRunResult>(
    "traffic-escape",
    runId,
    {
      score,
      awardedPoints: 0,
      durationSeconds,
      moveCount,
      hintCount,
      isNewBest: score > best,
      bestMoves,
    },
  );
  if (!settled) return null;
  const settlement = settleGame(
    singlePlayerInput(settled.payload, {
      gameId: "traffic-escape",
      score,
      durationSeconds,
      difficulty,
      outcome: "completed",
    }),
  );
  if (!settlement.gauntletHandled) {
    if (level) saveCompletion(puzzle.id, moveCount, durationSeconds, hintCount);
    else {
      delete records[layout];
      records[layout] = bestMoves;
      Taro.setStorageSync(storageKey, Object.fromEntries(Object.entries(records).slice(-100)));
    }
    if (score > best) Taro.setStorageSync(bestKey, score);
  }
  const updated = updateSettledGameRunResult<TrafficEscapeRunPayload, TrafficEscapeRunResult>(
    "traffic-escape",
    runId,
    { awardedPoints: settlement.awardedPoints },
  );
  return { run: updated ?? settled, settlement };
}

export function abandonTrafficEscapeRun(
  runId: string,
  durationSeconds: number,
): GameSettlementResult | null {
  const abandoned = abandonGameRun<TrafficEscapeRunPayload>("traffic-escape", runId);
  if (!abandoned) return null;
  return settleGame(
    singlePlayerInput(abandoned.payload, {
      gameId: "traffic-escape",
      difficulty: abandoned.payload.difficulty,
      durationSeconds,
      outcome: "interrupted",
      score: 0,
    }),
  );
}

export function startLevel(level: number) {
  const entry = campaignLevel(level);
  return entry && createTrafficEscapeRun(entry.difficulty, undefined, undefined, entry.puzzle);
}

// Undo and reset stay in the same timed attempt, including any hints spent.
export function reviseRun(runId: string, reset: boolean) {
  const run = readTrafficEscapeRun(runId);
  if (!run || run.status !== "active") return null;
  const { history = [], trafficState, puzzle } = run.payload;
  if (reset)
    return updateTrafficEscapeRun(runId, {
      history: [],
      trafficState: createTrafficEscapeState(puzzle),
    });
  const last = history[history.length - 1];
  if (!last) return null;
  const inverse = applyTrafficEscapeMove(puzzle, trafficState, {
    vehicleId: last.vehicleId,
    delta: -last.delta,
  });
  if (!inverse.moved) return null;
  return updateTrafficEscapeRun(runId, {
    history: history.slice(0, -1),
    trafficState: { ...inverse.state, moveCount: trafficState.moveCount - 1 },
  });
}

function singlePlayerInput(payload: TrafficEscapeRunPayload, input: GameSettlementInput) {
  const id = payload.puzzle.id;
  const level = levelOf(id);
  if (!level && !isRandomPuzzle(id)) return input;
  return {
    ...input,
    mode: level ? "campaign:" + level : "random",
    rewardScore: trafficRewardScore(input.score, payload.difficulty),
  };
}

export function startRandom() {
  const key = "traffic_random_recent_v1";
  const stored = Taro.getStorageSync(key);
  const recent: number[] = Array.isArray(stored)
    ? stored.filter(Number.isSafeInteger).slice(-30)
    : [];
  const index = chooseBoard(readCampaign().cleared, recent);
  const puzzle = randomPuzzle(index);
  const run = createTrafficEscapeRun(
    puzzle.solutionMoves.length >= 10 ? "hard" : "normal",
    undefined,
    undefined,
    puzzle,
  );
  Taro.setStorageSync(key, [...recent, index].slice(-30));
  return run;
}
