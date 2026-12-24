import { shuffle } from "./shuffle";

export function drawDeck(size: number, count: number, saved: unknown) {
  if (count < 1 || count > size || size % count) throw new Error("Invalid deck draw");
  const { order, cursor } = (saved ?? {}) as { order?: number[]; cursor?: number };
  const valid =
    Array.isArray(order) &&
    order.length === size &&
    new Set(order).size === size &&
    order.every((n) => Number.isInteger(n) && n >= 0 && n < size);
  let cards = valid ? order : shuffle(Array.from({ length: size }, (_, i) => i));
  let start =
    valid && typeof cursor === "number" && cursor >= 0 && cursor <= size && cursor % count === 0
      ? cursor
      : 0;
  if (start === size) {
    // Keep the last quarter out of the opening half of the next cycle.
    const split = Math.floor(size * 0.75);
    const older = shuffle(cards.slice(0, split));
    const half = Math.floor(size / 2);
    cards = [...older.slice(0, half), ...shuffle([...older.slice(half), ...cards.slice(split)])];
    start = 0;
  }
  return { draw: cards.slice(start, start + count), next: { order: cards, cursor: start + count } };
}
