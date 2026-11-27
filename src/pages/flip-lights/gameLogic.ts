export function flip(board: number, cell: number) {
  const column = cell % 3;
  let mask = 1 << cell;
  if (cell >= 3) mask |= 1 << (cell - 3);
  if (cell < 6) mask |= 1 << (cell + 3);
  if (column > 0) mask |= 1 << (cell - 1);
  if (column < 2) mask |= 1 << (cell + 1);
  return board ^ mask;
}

export function deal(target: number, random = Math.random) {
  const cells = Array.from({ length: 9 }, (_, i) => i);
  let board = 0;
  for (let i = 0; i < target; i++) {
    const choice = i + Math.floor(random() * (9 - i));
    [cells[i], cells[choice]] = [cells[choice], cells[i]];
    board = flip(board, cells[i]);
  }
  return board;
}

export function scoreRound(moves: number, target: number) {
  return Math.max(10, 50 - Math.max(0, moves - target) * 3);
}
