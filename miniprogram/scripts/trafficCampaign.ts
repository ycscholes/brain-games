import {
  createSeededRandom,
  type TrafficEscapePuzzle,
  type TrafficVehicle,
} from "../src/pages/traffic-escape/gameLogic";

export function createSampler(seed: number) {
  const random = createSeededRandom(seed);
  const pick = (n: number) => Math.floor(random() * n);
  return (count: number, min: number, max: number) => {
    const exitRow = 2 + pick(2);
    const cars: TrafficVehicle[] = [];
    const grid = new Uint8Array(36);
    const axes: number[] = [],
      origins: number[] = [],
      lengths: number[] = [];
    let start = 0;
    for (let attempt = 0; cars.length < count && attempt < 100; attempt++) {
      const i = cars.length;
      const horizontal = !i || pick(2) === 0;
      const line = i ? pick(6) : exitRow;
      if (i && horizontal && line === exitRow) continue;
      const length = i && random() < 0.32 ? 3 : 2;
      const pos = pick(i ? 7 - length : 3);
      const axis = horizontal ? 1 : 6;
      const origin = horizontal ? line * 6 : line;
      const cell = origin + axis * pos;
      if (grid[cell] || grid[cell + axis] || (length === 3 && grid[cell + 2 * axis])) continue;
      for (let k = 0; k < length; k++) grid[cell + k * axis] = 1;
      cars.push({
        id: i ? "v" + i : "target",
        row: Math.floor(cell / 6),
        col: cell % 6,
        length,
        orientation: horizontal ? "horizontal" : "vertical",
        color: i ? "cyan" : "target",
        isTarget: !i,
      });
      axes.push(axis);
      origins.push(origin);
      lengths.push(length);
      start += pos * 6 ** i;
    }
    if (cars.length !== count) return [];

    // Base-six coordinates encode every legal slide along the fixed lanes.
    const powers = cars.map((_, i) => 6 ** i);
    const states = [start],
      indices = new Map([[start, 0]]);
    const edges: number[][] = [];
    const queue: number[] = [],
      depth: number[] = [];
    const positions = new Uint8Array(count);
    for (let j = 0; j < states.length; j++) {
      if (states.length > 1200) return [];
      const key = states[j];
      if (key % 6 === 4) {
        queue.push(j);
        depth[j] = 0;
      }
      grid.fill(0);
      for (let i = 0; i < count; i++) {
        const pos = (positions[i] = Math.floor(key / powers[i]) % 6);
        const cell = origins[i] + axes[i] * pos;
        for (let k = 0; k < lengths[i]; k++) grid[cell + k * axes[i]] = 1;
      }
      const neighbors: number[] = [];
      for (let i = 0; i < count; i++) {
        for (const sign of [-1, 1]) {
          for (let p = positions[i] + sign; p >= 0 && p + lengths[i] <= 6; p += sign) {
            if (grid[origins[i] + axes[i] * (p + (sign > 0 ? lengths[i] - 1 : 0))]) break;
            const next = key + (p - positions[i]) * powers[i];
            let id = indices.get(next);
            if (id === undefined) {
              id = states.length;
              states.push(next);
              indices.set(next, id);
            }
            neighbors.push(id);
          }
        }
      }
      edges.push(neighbors);
    }
    // All slides are reversible. Distance from the nearest solved state is exact.
    for (let k = 0; k < queue.length; k++) {
      const j = queue[k];
      for (const n of edges[j])
        if (depth[n] === undefined) {
          depth[n] = depth[j] + 1;
          queue.push(n);
        }
    }
    const candidates: {
      puzzle: TrafficEscapePuzzle;
      steps: number;
      choices: number;
      optimal: number;
    }[] = [];
    const seen = new Set<number>();
    for (let j = queue.length - 1; j >= 0; j--) {
      const id = queue[j],
        steps = depth[id];
      if (steps < min || steps > max || seen.has(steps)) continue;
      const optimal = edges[id].filter((n) => depth[n] < steps).length;
      if (optimal > (steps > 8 ? 2 : 3)) continue;
      const vehicles = cars.map((v, i) => {
        const cell = origins[i] + axes[i] * (Math.floor(states[id] / powers[i]) % 6);
        return { ...v, row: Math.floor(cell / 6), col: cell % 6 };
      });
      if (
        vehicles[0].col > 2 ||
        !vehicles.some(
          (v) =>
            v.orientation === "vertical" &&
            v.col > vehicles[0].col &&
            v.row <= exitRow &&
            v.row + v.length > exitRow,
        )
      )
        continue;
      const solutionMoves: TrafficEscapePuzzle["solutionMoves"] = [];
      let current = id;
      while (depth[current]) {
        const next = edges[current].find((n) => depth[n] === depth[current] - 1)!;
        const diff = states[next] - states[current];
        const i = powers.findIndex((power) => Math.abs(diff / power) < 6);
        solutionMoves.push({ vehicleId: cars[i].id, delta: diff / powers[i] });
        current = next;
      }
      seen.add(steps);
      candidates.push({
        puzzle: { id: "", size: 6, exitRow, vehicles, solutionMoves },
        steps,
        choices: edges[id].length,
        optimal,
      });
    }
    return candidates;
  };
}

export const chapterRanges = [
  [5, 7, 2, 4],
  [6, 8, 4, 6],
  [7, 10, 6, 9],
  [8, 11, 9, 12],
  [9, 12, 12, 16],
  [10, 13, 16, 22],
];

export function profile(p: TrafficEscapePuzzle) {
  const cars = p.vehicles,
    red = cars[0];
  const blockers = cars.filter(
    (v) =>
      v.orientation === "vertical" &&
      v.col > red.col &&
      v.row <= p.exitRow &&
      v.row + v.length > p.exitRow,
  );
  const lanes = (flip: boolean) =>
    cars
      .map((v) => {
        const h = v.orientation === "horizontal";
        return v.orientation[0] + v.length + (h ? (flip ? 5 - v.row : v.row) : v.col);
      })
      .sort()
      .join(",");
  const path = p.solutionMoves
    .map((m) => {
      const v = cars.find((c) => c.id === m.vehicleId)!;
      return v.isTarget
        ? m.delta < 0
          ? "退"
          : "进"
        : v.orientation === "horizontal"
          ? m.delta < 0
            ? "左"
            : "右"
          : m.delta < 0
            ? "上"
            : "下";
    })
    .join("");
  const repeats = path.length - new Set(p.solutionMoves.map((m) => m.vehicleId)).size;
  const kind = path.includes("退")
    ? "红车后退"
    : path.slice(0, -1).includes("进")
      ? "分段前进"
      : blockers.length >= 3
        ? "多车封路"
        : blockers.length === 2
          ? "双车封路"
          : repeats
            ? "空位周转"
            : path.includes("左") || path.includes("右")
              ? "横纵联动"
              : blockers[0].length === 3
                ? "长车封路"
                : "短车封路";
  return {
    lanes: [lanes(false), lanes(true)].sort()[0],
    path,
    kind,
    repeats,
    blockers: blockers.length,
  };
}
