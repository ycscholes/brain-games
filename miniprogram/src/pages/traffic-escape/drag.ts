type Point = { clientX: number; clientY: number };

export function createTrafficDrag(
  horizontal: boolean,
  start: Point,
  cell: number,
  deltas: number[],
) {
  const origin = horizontal ? start.clientX : start.clientY;
  const min = Math.min(0, ...deltas) * cell;
  const max = Math.max(0, ...deltas) * cell;
  return (point: Point) => {
    const distance = (horizontal ? point.clientX : point.clientY) - origin;
    const offset = Math.max(min, Math.min(max, distance));
    const delta = Math.sign(offset) * Math.round(Math.abs(offset) / cell) || 0;
    return { offset, delta, blocked: !offset && Math.abs(distance) >= cell / 2 };
  };
}
