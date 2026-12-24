import { collect, matches, practiceMode, type Book } from "../../src/domain/training/notebook";
const empty: Book = { cards: [], runs: [] };
const item = { prompt: "第1题 · 6 × 7", given: "40", expected: "42" };
test("book merges repeated errors across runs without counting page reloads", () => {
  const book = collect(empty, "mental-math", "one", [item]);
  expect(collect(book, "mental-math", "one", [item])).toBe(book);
  book.cards[0].mastered = true;
  const next = collect(book, "mental-math", "two", [{ ...item, prompt: "第3题 · 6 × 7" }]);
  expect(next.cards).toHaveLength(1);
  expect(next.cards[0]).toMatchObject({ count: 2, mastered: false });
  expect(collect(next, "word-scramble", "two", [item]).cards).toHaveLength(2);
});
test("memory practice preserves leading zeroes and sequence boundaries", () => {
  const card = collect(empty, "digit-span", "1", [{ ...item, expected: "012" }]).cards[0];
  expect(matches(card, "12")).toBe(false);
  expect(matches(card, "012")).toBe(true);
  const seq = { ...card, gameId: "number-order" as const, expected: "1 → 23" };
  expect(matches(seq, "1 23")).toBe(true);
  expect(matches(seq, "12 3")).toBe(false);
  expect(practiceMode("bird-count")).toBe("review");
});
test("storage stays bounded", () => {
  let book = empty;
  for (let i = 0; i < 501; i++)
    book = collect(book, "mental-math", String(i), [{ ...item, prompt: String(i) }]);
  expect(book.cards).toHaveLength(150);
  expect(book.runs).toHaveLength(500);
});

test("multiple choice cards support answers even for games normally reviewed", () => {
  expect(practiceMode("pattern-completion", ["A", "B"])).toBe("answer");
  expect(practiceMode("pattern-completion")).toBe("review");
});
