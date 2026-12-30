import Taro from "@tarojs/taro";
import { campaignPuzzles } from "./campaign.generated";
import { assignTrafficVehicleAppearances, createSeededRandom } from "./gameLogic";

export const chapters = ["初识车阵", "疏通道路", "交错车流", "迂回突围", "重重封锁", "调度大师"];
export const total = campaignPuzzles.length;
export const chapterOf = (level: number) => Math.floor((level - 1) / 10);
export const levelOf = (id: string) => campaignPuzzles.findIndex((p) => p.id === id) + 1;
const key = "traffic_campaign_v1";
type RecordEntry = { moves: number; seconds: number; perfect: boolean };

export function readCampaign() {
  const stored = Taro.getStorageSync(key);
  const records: RecordEntry[] = [];
  for (const puzzle of campaignPuzzles) {
    const entry = stored?.[puzzle.id];
    if (
      !Number.isSafeInteger(entry?.moves) ||
      entry.moves < puzzle.solutionMoves.length ||
      !Number.isSafeInteger(entry.seconds) ||
      entry.seconds < 1
    )
      break;
    records.push({
      moves: entry.moves,
      seconds: entry.seconds,
      perfect: entry.perfect === true && entry.moves === puzzle.solutionMoves.length,
    });
  }
  return {
    records,
    cleared: records.length,
    perfect: records.filter((r) => r.perfect).length,
    current: Math.min(records.length + 1, total),
  };
}

export function campaignLevel(level: number) {
  const p = campaignPuzzles[level - 1];
  if (!p || level > readCampaign().current) return null;
  const vehicles = assignTrafficVehicleAppearances(p.vehicles, createSeededRandom(level));
  for (const v of vehicles)
    if (!v.isTarget && v.appearance === "sport") v.appearance = "compact-van";
  return {
    difficulty: level <= 30 ? ("normal" as const) : ("hard" as const),
    puzzle: { ...p, vehicles },
  };
}

export function saveCompletion(id: string, moves: number, seconds: number, hints: number) {
  const level = levelOf(id);
  const { records, current } = readCampaign();
  if (!level || level > current) return;
  const optimal = campaignPuzzles[level - 1].solutionMoves.length;
  if (moves < optimal) return;
  const old = records[level - 1];
  records[level - 1] = {
    moves: Math.min(old?.moves ?? Infinity, moves),
    seconds: Math.min(old?.seconds ?? Infinity, seconds),
    perfect: !!old?.perfect || (!hints && moves === optimal),
  };
  Taro.setStorageSync(
    key,
    Object.fromEntries(records.map((entry, i) => [campaignPuzzles[i].id, entry])),
  );
}
