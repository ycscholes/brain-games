import deck from "./deck.json";
import type { TrainingDifficulty } from "../../utils/trainingStorage";

export type NetwalkDirection = "up" | "right" | "down" | "left";

export interface NetwalkTile {
  id: string;
  row: number;
  col: number;
  isServer: boolean;
  connections: NetwalkDirection[];
}

export interface NetwalkTemplate {
  id: string;
  difficulty: TrainingDifficulty;
  size: number;
  serverId: string;
  edges: Array<[string, string]>;
}

export interface NetwalkPuzzle {
  id: string;
  difficulty: TrainingDifficulty;
  size: number;
  solutionTiles: NetwalkTile[];
  initialTiles: NetwalkTile[];
  minimumMoves: number;
}

export interface NetwalkState {
  tiles: NetwalkTile[];
  moveCount: number;
}

export interface NetwalkHint {
  tileId: string;
}

export interface NetwalkScoreInput {
  difficulty: TrainingDifficulty;
  elapsedSeconds: number;
  moveCount: number;
  minimumMoves: number;
  hintCount: number;
  completed: boolean;
}

const DIRECTION_ORDER: NetwalkDirection[] = ["up", "right", "down", "left"];

const OPPOSITE_DIRECTION: Record<NetwalkDirection, NetwalkDirection> = {
  up: "down",
  right: "left",
  down: "up",
  left: "right",
};

const DIRECTION_OFFSET: Record<NetwalkDirection, [number, number]> = {
  up: [-1, 0],
  right: [0, 1],
  down: [1, 0],
  left: [0, -1],
};

function parseTileId(id: string): [number, number] {
  const [row, col] = id.split("-").map(Number);
  return [row, col];
}

function toTileId(row: number, col: number) {
  return `${row}-${col}`;
}

function templates(difficulty: TrainingDifficulty): NetwalkTemplate[] {
  const size = difficulty === "hard" ? 5 : 4;
  const id = (i: number) => toTileId(Math.floor(i / size), i % size);
  return deck[difficulty].map(([server, encoded], index) => {
    const edges: NetwalkTemplate["edges"] = [];
    Array.from(String(encoded)).forEach((digit, i) => {
      const mask = parseInt(digit, 16);
      if (mask & 2) edges.push([id(i), id(i + 1)]);
      if (mask & 4) edges.push([id(i), id(i + size)]);
    });
    return {
      id: `network-${difficulty}-${index}`,
      difficulty,
      size,
      serverId: id(Number(server)),
      edges,
    };
  });
}

export const NETWALK_TEMPLATES = [...templates("normal"), ...templates("hard")];
export const networkSize = (difficulty: TrainingDifficulty) => deck[difficulty].length;

function sortConnections(connections: NetwalkDirection[]) {
  return [...connections].sort(
    (first, second) => DIRECTION_ORDER.indexOf(first) - DIRECTION_ORDER.indexOf(second),
  );
}

function rotateConnections(connections: NetwalkDirection[]) {
  return sortConnections(
    connections.map((direction) => {
      const index = DIRECTION_ORDER.indexOf(direction);
      return DIRECTION_ORDER[(index + 1) % DIRECTION_ORDER.length];
    }),
  );
}

function connectionKey(connections: NetwalkDirection[]) {
  return sortConnections(connections).join("|");
}

function getDirection(fromId: string, toId: string): NetwalkDirection {
  const [fromRow, fromCol] = parseTileId(fromId);
  const [toRow, toCol] = parseTileId(toId);
  if (toRow === fromRow - 1 && toCol === fromCol) return "up";
  if (toRow === fromRow && toCol === fromCol + 1) return "right";
  if (toRow === fromRow + 1 && toCol === fromCol) return "down";
  return "left";
}

function createSolutionTiles(template: NetwalkTemplate) {
  const connectionMap = new Map<string, NetwalkDirection[]>();
  for (let row = 0; row < template.size; row += 1) {
    for (let col = 0; col < template.size; col += 1) {
      connectionMap.set(toTileId(row, col), []);
    }
  }

  template.edges.forEach(([first, second]) => {
    connectionMap.get(first)?.push(getDirection(first, second));
    connectionMap.get(second)?.push(getDirection(second, first));
  });

  return Array.from(connectionMap.entries()).map(([id, connections]) => {
    const [row, col] = parseTileId(id);
    return {
      id,
      row,
      col,
      isServer: id === template.serverId,
      connections: sortConnections(connections),
    };
  });
}

function rotateTileTimes(tile: NetwalkTile, count: number) {
  let connections = tile.connections;
  for (let index = 0; index < count; index += 1) {
    connections = rotateConnections(connections);
  }
  return { ...tile, connections };
}

export function createNetwalkPuzzle(
  difficulty: TrainingDifficulty,
  templateId?: string | number,
): NetwalkPuzzle {
  const candidates = NETWALK_TEMPLATES.filter((template) => template.difficulty === difficulty);
  const selectedTemplate =
    typeof templateId === "number"
      ? candidates[templateId]
      : templateId
        ? candidates.find((template) => template.id === templateId)
        : candidates[Math.floor(Math.random() * candidates.length)];
  const template = selectedTemplate ?? candidates[0];
  const solutionTiles = createSolutionTiles(template);
  const initialTiles = solutionTiles.map((tile) => {
    if (tile.isServer) return tile;
    const rotations = 1 + Math.floor(Math.random() * 3);
    return rotateTileTimes(tile, rotations);
  });
  const minimumMoves = initialTiles.reduce((total, tile, index) => {
    let rotations = 0;
    let connections = tile.connections;
    const solutionConnections = solutionTiles[index]?.connections ?? [];
    while (connectionKey(connections) !== connectionKey(solutionConnections) && rotations < 4) {
      connections = rotateConnections(connections);
      rotations += 1;
    }
    return total + rotations;
  }, 0);

  return {
    id: template.id,
    difficulty: template.difficulty,
    size: template.size,
    solutionTiles,
    initialTiles,
    minimumMoves,
  };
}

export function createNetwalkState(puzzle: NetwalkPuzzle): NetwalkState {
  return {
    tiles: puzzle.initialTiles.map((tile) => ({ ...tile, connections: [...tile.connections] })),
    moveCount: 0,
  };
}

export function rotateNetwalkTile(state: NetwalkState, tileId: string): NetwalkState {
  const tile = state.tiles.find((item) => item.id === tileId);
  if (!tile || tile.isServer) return state;
  return {
    moveCount: state.moveCount + 1,
    tiles: state.tiles.map((item) =>
      item.id === tileId ? { ...item, connections: rotateConnections(item.connections) } : item,
    ),
  };
}

export function getNetwalkHint(puzzle: NetwalkPuzzle, state: NetwalkState): NetwalkHint | null {
  const solutionById = new Map(puzzle.solutionTiles.map((tile) => [tile.id, tile]));
  const tile = state.tiles.find(
    (item) =>
      !item.isServer &&
      connectionKey(item.connections) !==
        connectionKey(solutionById.get(item.id)?.connections ?? []),
  );
  return tile ? { tileId: tile.id } : null;
}

function getReciprocalNeighbor(
  puzzle: NetwalkPuzzle,
  tilesById: Map<string, NetwalkTile>,
  tile: NetwalkTile,
  direction: NetwalkDirection,
) {
  const [rowOffset, colOffset] = DIRECTION_OFFSET[direction];
  const neighbor = tilesById.get(toTileId(tile.row + rowOffset, tile.col + colOffset));
  if (
    !neighbor ||
    tile.row + rowOffset < 0 ||
    tile.row + rowOffset >= puzzle.size ||
    tile.col + colOffset < 0 ||
    tile.col + colOffset >= puzzle.size
  ) {
    return null;
  }
  return neighbor.connections.includes(OPPOSITE_DIRECTION[direction]) ? neighbor : null;
}

export function getConnectedNetwalkTileIds(puzzle: NetwalkPuzzle, state: NetwalkState) {
  const tilesById = new Map(state.tiles.map((tile) => [tile.id, tile]));
  const server = state.tiles.find((tile) => tile.isServer);
  if (!server) return [];

  const visited = new Set<string>([server.id]);
  const queue = [server];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    current.connections.forEach((direction) => {
      const neighbor = getReciprocalNeighbor(puzzle, tilesById, current, direction);
      if (neighbor && !visited.has(neighbor.id)) {
        visited.add(neighbor.id);
        queue.push(neighbor);
      }
    });
  }
  return Array.from(visited);
}

export function isNetwalkSolved(puzzle: NetwalkPuzzle, state: NetwalkState) {
  if (state.tiles.length !== puzzle.size * puzzle.size) return false;
  const tilesById = new Map(state.tiles.map((tile) => [tile.id, tile]));
  const hasInvalidConnection = state.tiles.some((tile) =>
    tile.connections.some(
      (direction) => !getReciprocalNeighbor(puzzle, tilesById, tile, direction),
    ),
  );
  return (
    !hasInvalidConnection && getConnectedNetwalkTileIds(puzzle, state).length === state.tiles.length
  );
}

export function scoreNetwalkGame({
  difficulty,
  elapsedSeconds,
  moveCount,
  minimumMoves,
  hintCount,
  completed,
}: NetwalkScoreInput) {
  if (!completed) return 0;
  const isHard = difficulty === "hard";
  const base = isHard ? 25 : 20;
  const speedBonus =
    elapsedSeconds <= (isHard ? 60 : 45)
      ? isHard
        ? 13
        : 10
      : elapsedSeconds <= (isHard ? 110 : 90)
        ? isHard
          ? 7
          : 5
        : 3;
  const efficiencyBonus =
    moveCount <= minimumMoves + (isHard ? 6 : 4)
      ? isHard
        ? 12
        : 10
      : moveCount <= minimumMoves + (isHard ? 14 : 10)
        ? isHard
          ? 6
          : 4
        : 0;
  const maxScore = isHard ? 50 : 40;
  return Math.max(5, Math.min(maxScore, base + speedBonus + efficiencyBonus - hintCount * 5));
}

export const PERFECT_KEY = "net_perfect_v1";
export function perfectBoards(raw: unknown) {
  const ids = new Set(NETWALK_TEMPLATES.map((t) => t.id));
  return new Set<string>(Array.isArray(raw) ? raw.filter((k) => ids.has(k)) : []);
}
export function branchCount(template: NetwalkTemplate) {
  const degree = new Map<string, number>();
  template.edges.forEach((pair) => pair.forEach((k) => degree.set(k, (degree.get(k) || 0) + 1)));
  return [...degree.values()].filter((n) => n >= 3).length;
}
// Preserve deck membership and cycle boundaries. Within each block, build up to busier junctions.
export function arrangeNetworks(order: number[], difficulty: TrainingDifficulty) {
  const layouts = NETWALK_TEMPLATES.filter((t) => t.difficulty === difficulty);
  const weights = layouts.map(branchCount);
  const result: number[] = [];
  for (let i = 0; i < order.length; i += 8)
    result.push(...order.slice(i, i + 8).sort((a, b) => weights[a] - weights[b]));
  return result;
}
