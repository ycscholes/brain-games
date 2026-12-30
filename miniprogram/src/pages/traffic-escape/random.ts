import { randomBoards } from "./random.generated";
import {
  assignTrafficVehicleAppearances,
  type TrafficEscapePuzzle,
  type TrafficVehicle,
} from "./gameLogic";

export function challengeRange(cleared: number) {
  if (cleared >= 60) return [12, 25];
  if (cleared >= 51) return [12, 20];
  if (cleared >= 41) return [9, 16];
  if (cleared >= 31) return [7, 12];
  if (cleared >= 21) return [5, 9];
  if (cleared >= 11) return [3, 6];
  return [2, 4];
}

// Read just the matching metadata until a board is selected. The final
// blocker is vertical, so the sign of its displacement identifies the exit maneuver.
const catalog = randomBoards.map((row, index) => ({
  index,
  kind: row[0],
  steps: (row.length - row.indexOf(":") - 1) / 2,
  ending: Number(row[row.length - 3]) > 4,
}));

export function chooseBoard(cleared: number, recent: number[], random = Math.random) {
  const [low, high] = challengeRange(cleared);
  const excluded = new Set(recent.slice(-30));
  const last = recent
    .slice(-4)
    .map((i) => catalog[i])
    .filter(Boolean);
  const previous = last[last.length - 1];
  const kinds = new Set(last.map((x) => x.kind));
  const eligible = catalog.filter(
    (x) => x.steps >= low && x.steps <= high && !excluded.has(x.index),
  );
  // Draw from the lower, middle and upper parts of the band in a 1:3:1 ratio.
  const width = Math.round((high - low + 1) / 3);
  const roll = random();
  const from = roll < 0.2 ? low : roll < 0.8 ? low + width : high - width + 1;
  const to = roll < 0.2 ? low + width - 1 : roll < 0.8 ? high - width : high;
  // Keep variety and smooth transitions as constraints. Weight the remaining
  // boards instead of throwing out every board with a familiar ending.
  const penalty = (x: (typeof catalog)[number]) =>
    (x.kind === previous?.kind ? 8 : 0) +
    (last.length === 4 && kinds.size < 3 && kinds.has(x.kind) ? 4 : 0) +
    (previous && Math.abs(previous.steps - x.steps) > 6 ? 2 : 0) +
    (x.steps < from || x.steps > to ? 1 : 0);
  let best = Infinity;
  let weight = 0;
  const pool: { index: number; limit: number }[] = [];
  for (const x of eligible) {
    const cost = penalty(x);
    if (cost > best) continue;
    if (cost < best) {
      pool.length = 0;
      weight = 0;
      best = cost;
    }
    weight += (x.ending === previous?.ending ? 1 : 3) * (kinds.has(x.kind) ? 1 : 2);
    pool.push({ index: x.index, limit: weight });
  }
  const ticket = random() * weight;
  return pool.find((x) => ticket < x.limit)!.index;
}

// Each vehicle is a base-36 cell and a length (+2 for vertical).
// Each slide is a hexadecimal vehicle index followed by its signed delta + 4.
export function randomPuzzle(index: number, random = Math.random): TrafficEscapePuzzle {
  const [cars, moves] = randomBoards[index].slice(1).split(":");
  const vehicles: TrafficVehicle[] = [];
  for (let i = 0; i < cars.length; i += 2) {
    const cell = parseInt(cars[i], 36),
      shape = Number(cars[i + 1]);
    vehicles.push({
      id: i ? "v" + vehicles.length : "target",
      isTarget: !i,
      color: i ? "cyan" : "target",
      row: Math.floor(cell / 6),
      col: cell % 6,
      orientation: shape < 4 ? "horizontal" : "vertical",
      length: shape % 2 ? 3 : 2,
    });
  }
  const solutionMoves: TrafficEscapePuzzle["solutionMoves"] = [];
  for (let i = 0; i < moves.length; i += 2)
    solutionMoves.push({
      vehicleId: vehicles[parseInt(moves[i], 16)].id,
      delta: Number(moves[i + 1]) - 4,
    });
  const styled = assignTrafficVehicleAppearances(vehicles, random);
  for (const v of styled) if (!v.isTarget && v.appearance === "sport") v.appearance = "compact-van";
  return {
    id: "traffic-random-v1-" + index,
    size: 6,
    exitRow: vehicles[0].row,
    vehicles: styled,
    solutionMoves,
  };
}

export const isRandomPuzzle = (id: string) => id.startsWith("traffic-random-v1-");
