type Point = { clientX: number; clientY: number };

export function createTrafficDrag(
  horizontal: boolean,
  start: Point,
  cell: number | (() => number),
  deltas: number[] | (() => number[]),
) {
  const origin = horizontal ? start.clientX : start.clientY;
  let bounds: { min: number; max: number } | undefined;
  return (point: Point) => {
    const width = typeof cell === "function" ? cell() : cell;
    if (!(width > 0)) return { offset: 0, delta: 0, blocked: false };
    if (!bounds) {
      const legal = typeof deltas === "function" ? deltas() : deltas;
      bounds = { min: Math.min(0, ...legal), max: Math.max(0, ...legal) };
    }
    const { min, max } = bounds;
    const distance = (horizontal ? point.clientX : point.clientY) - origin;
    const offset = Math.max(min * width, Math.min(max * width, distance));
    const delta = Math.sign(offset) * Math.round(Math.abs(offset) / width) || 0;
    return { offset, delta, blocked: !offset && Math.abs(distance) >= width / 2 };
  };
}
