import Taro from "@tarojs/taro";
import type { GameRun } from "../utils/gameFlowSession";
import { readCloudSyncMeta } from "./user-data/local/cloudSyncMetaStore";
import { sendPlayBatch } from "./user-data/cloud/backendHttpClient";

export const PLAY_LOG = "play_observations_v1";
type Run = GameRun<object, object>;
export interface Observation {
  run_id: string;
  game_id: string;
  state: "active" | "completed" | "failed" | "exited";
  started_ms: number;
  ended_ms?: number;
}
type LocalRow = Observation & { sent?: boolean };
interface Log {
  owner: string | null;
  rows: LocalRow[];
}
const supported = new Set([
  "traffic-escape",
  "netwalk",
  "loop-line",
  "hidato",
  "flip-lights",
  "number-order",
  "digit-span",
  "bird-count",
  "tents-camp",
  "twenty-four",
  "mental-math",
  "rock-paper-scissors",
  "memory-challenge",
  "multiple-object-tracking",
]);
const remote = process.env.TARO_ENV === "weapp";
const recentAnonymous = new Set<string>();
let sending = false;
let changed = false;

export function finishedState(
  gameId: string,
  payload: object,
  result: object,
): Observation["state"] {
  const r = result as Record<string, number>;
  switch (gameId) {
    case "memory-challenge":
    case "multiple-object-tracking":
    case "digit-span":
    case "rock-paper-scissors":
      return "failed";
    case "twenty-four":
      return r.solvedCount === 0 ? "failed" : "completed";
    case "mental-math":
      return (payload as { mode?: string }).mode === "death" || r.correctCount === 0
        ? "failed"
        : "completed";
    case "number-order":
      return r.correctQuestions === 0 ? "failed" : "completed";
    case "bird-count":
      return r.correctCount === 0 ? "failed" : "completed";
    case "tents-camp":
      return r.correctPuzzles === 0 ? "failed" : "completed";
    default:
      return "completed";
  }
}

function readLog(): Log {
  const stored = Taro.getStorageSync(PLAY_LOG);
  if (stored && Array.isArray(stored.rows)) return stored;
  return { owner: null, rows: [] };
}
function save(log: Log) {
  log.rows = log.rows.slice(-512);
  Taro.setStorageSync(PLAY_LOG, log);
}
function currentLog(): Log {
  const log = readLog();
  if (!remote) return log;
  const owner = readCloudSyncMeta().openid;
  if (!owner && log.owner) return { owner: null, rows: [] };
  if (owner && owner !== log.owner) {
    // Only bind first-launch events from this process, never another account's history.
    return {
      owner,
      rows: log.owner ? [] : log.rows.filter((row) => recentAnonymous.has(row.run_id)),
    };
  }
  return log;
}

export function observeStart(run: Run, gauntlet: boolean) {
  try {
    if (
      gauntlet ||
      run.status !== "active" ||
      !supported.has(run.gameId) ||
      (run.payload as { daily?: unknown }).daily
    )
      return;
    const log = currentLog();
    if (log.rows.some((row) => row.run_id === run.runId)) return;
    log.rows.push({
      game_id: run.gameId === "number-order" ? "digit-span" : run.gameId,
      run_id: run.runId,
      started_ms: Date.now(),
      state: "active",
    });
    if (remote && !log.owner) {
      if (recentAnonymous.size >= 512)
        recentAnonymous.delete(recentAnonymous.values().next().value ?? "");
      recentAnonymous.add(run.runId);
    }
    save(log);
    void flushObservations();
  } catch {
    /* Storage pressure must not prevent gameplay. */
  }
}

export function observeEnd(run: Run, result?: object) {
  try {
    const log = currentLog();
    const row = log.rows.find((r) => r.run_id === run.runId);
    if (!row || row.state !== "active") return;
    row.state = result ? finishedState(run.gameId, run.payload, result) : "exited";
    row.ended_ms = Math.max(Date.now(), row.started_ms);
    row.sent = false;
    save(log);
    void flushObservations();
  } catch {
    /* Independent of reward settlement. */
  }
}

export async function flushObservations() {
  if (!remote) return;
  if (sending) {
    changed = true;
    return;
  }
  sending = true;
  try {
    do {
      changed = false;
      const log = currentLog();
      if (!log.owner || !readCloudSyncMeta().cloudEnabled) return;
      const now = Date.now();
      const rows = log.rows
        .filter(
          (r) =>
            !r.sent &&
            r.started_ms >= now - 30 * 86400000 &&
            r.started_ms <= now + 300000 &&
            (r.ended_ms ?? 0) <= now + 300000,
        )
        .slice(0, 40);
      if (!rows.length) return;
      save(log);
      const batch = rows.map(({ run_id, game_id, state, started_ms, ended_ms }) => ({
        run_id,
        game_id,
        state,
        started_ms,
        ended_ms,
      }));
      if (!(await sendPlayBatch(log.owner, batch))) return;
      const latest = readLog();
      if (latest.owner !== log.owner) return;
      for (const row of latest.rows) {
        if (batch.some((b) => b.run_id === row.run_id && b.state === row.state)) row.sent = true;
      }
      save(latest);
      if (rows.length === 40) changed = true;
    } while (changed);
  } catch {
    /* Retry on next play or authenticated launch. */
  } finally {
    sending = false;
  }
}
