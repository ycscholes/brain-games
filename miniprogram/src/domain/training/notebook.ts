import type { ReviewEntry } from "./review";
import type { TrainingGameId } from "./types";

export interface Card extends ReviewEntry {
  gameId: TrainingGameId;
  count: number;
  mastered: boolean;
  stage?: number;
  due?: string;
}
export interface Book {
  cards: Card[];
  runs: string[];
}

// Legacy IDs such as head-count still have reviewable cards outside the public catalog.
export function isReviewableCard(card: Card) {
  return !["music-theory", "color-trap", "word-scramble", "pattern-completion", "pattern",
    "rock-paper-scissors", "rps", "tents-camp", "netwalk", "loop-line",
    "sumplete-grid", "spatial-rotation"].includes(card.gameId);
}

export function practiceMode(game: TrainingGameId, choices?: string[]) {
  if (choices?.length) return "answer";
  switch (game) {
    case "mental-math":
    case "word-scramble":
    case "rock-paper-scissors":
    case "spatial-rotation":
      return "answer";
    case "digit-span":
    case "number-order":
      return "recall";
    default:
      return "review";
  }
}

export function collect(
  book: Book,
  gameId: TrainingGameId,
  run: string,
  entries: ReviewEntry[],
): Book {
  const key = gameId + ":" + run;
  if (!run || !entries.length || book.runs.includes(key)) return book;
  const cards = book.cards.slice();
  for (const entry of entries) {
    const prompt = entry.prompt.replace(/^第\d+题 · /, "");
    const index = cards.findIndex(
      (c) =>
        c.gameId === gameId &&
        c.prompt === prompt &&
        c.expected === entry.expected &&
        c.note === entry.note &&
        c.expectedImage === entry.expectedImage &&
        JSON.stringify(c.shapes) === JSON.stringify(entry.shapes),
    );
    const count = index < 0 ? 0 : cards.splice(index, 1)[0].count;
    cards.unshift({ ...entry, prompt, gameId, count: count + 1, mastered: false });
  }
  return { cards: cards.slice(0, 150), runs: [key, ...book.runs].slice(0, 500) };
}

export function matches(card: Card, value: string) {
  const normalize = (s: string) => s.trim().replace(/\s/g, "").toUpperCase();
  if (card.gameId === "number-order")
    return (
      value
        .trim()
        .split(/[、,，→\s]+/)
        .join("→") === normalize(card.expected)
    );
  return normalize(value) === normalize(card.expected);
}
