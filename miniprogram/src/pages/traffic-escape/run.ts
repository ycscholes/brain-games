import Taro from "@tarojs/taro";
import { CERTIFIED_TRAFFIC_ESCAPE_HARD_PUZZLES as routes } from "./hardPuzzles.generated";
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
  return routes.map(({id}) => stored?.[id] === 2 ? 2 : stored?.[id] === 1 ? 1 : 0);
}

export function markRoute(payload: TrafficEscapeRunPayload) {
  if (payload.difficulty !== "hard") return;
  const index = routes.findIndex(route => route.id === payload.puzzle.id);
  if (index < 0) return;
  const progress = readRouteProgress();
  const perfect = !payload.hintCount && payload.trafficState.moveCount <= routes[index].solutionMoves.length;
  progress[index] = perfect || progress[index] === 2 ? 2 : 1;
  Taro.setStorageSync(ROUTES_KEY, Object.fromEntries(routes.map(({id}, i) => [id, progress[i]])));
}

export function nextRouteIndex(previousId?: string) {
  const progress = readRouteProgress();
  const start = routes.findIndex(route => route.id === previousId) + 1;
  const indices = progress.map((_, i) => (i + start) % progress.length);
  return indices.find(i => !progress[i]) ?? indices.find(i => progress[i] === 1 && routes[i].id !== previousId) ?? indices[0];
}

export function createTrafficEscapeRun(
  difficulty: TrainingDifficulty,
  seed = Date.now(),
  startedAt = Date.now(),
  puzzle = difficulty === "normal" ? drawNormalRoute(seed) : createTrafficEscapePuzzle(difficulty, seed),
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
  return updateGameRun<TrafficEscapeRunPayload>("traffic-escape", runId, patch) as TrafficEscapeRun | null;
}

export function settleTrafficEscapeRun(runId: string, result: TrafficEscapeRunResult) {
  return settleGameRun<TrafficEscapeRunPayload, TrafficEscapeRunResult>("traffic-escape", runId, result);
}

export function settleTrafficEscapeCompletion(
  runId: string,
  result: TrafficEscapeRunResult,
  settlementInput: GameSettlementInput,
): { run: TrafficEscapeRun; settlement: GameSettlementResult } | null {
  const settled = settleTrafficEscapeRun(runId, result);
  if (!settled) return null;
  const settlement = settleGame(settlementInput);
  const updated = updateSettledGameRunResult<TrafficEscapeRunPayload, TrafficEscapeRunResult>(
    "traffic-escape",
    runId,
    { awardedPoints: settlement.awardedPoints },
  );
  return { run: updated ?? settled, settlement };
}

export function abandonTrafficEscapeRun(runId: string, settlementInput: GameSettlementInput): GameSettlementResult | null {
  const abandoned = abandonGameRun<TrafficEscapeRunPayload>("traffic-escape", runId);
  if (!abandoned) return null;
  return settleGame(settlementInput);
}
