import {
  addMistake,
  coordinate,
  digitMistake,
  optionLetter,
} from "../../src/domain/training/review";

test("review handles legacy runs, leading zeros and the first different digit", () => {
  expect(digitMistake()).toEqual([]);
  expect(digitMistake({ sequence: "00", inputValue: "00" })).toEqual([]);
  const [error] = digitMistake({ sequence: "0159", inputValue: "0195" });
  expect(error.expected).toBe("0159");
  expect(error.given).toBe("0195");
  expect(error.note).toContain("第 3 位");
});

test("review uses the displayed order and distinguishes unanswered questions", () => {
  expect(optionLetter(["decoy", "answer", "other"], "answer")).toBe("B");
  expect(optionLetter(["a", "b"], "")).toBe("超时");
  expect(coordinate({ row: 0, col: 2 })).toBe("第1行第3列");
});

test("only the latest 20 mistakes survive and a new game has no previous entries", () => {
  const entry = { prompt: "6 × 7", given: "41", expected: "42" };
  const initial = addMistake(undefined, entry);
  let entries = initial;
  for (let i = 1; i <= 22; i++) entries = addMistake(entries, { ...entry, prompt: String(i) });
  expect(entries).toHaveLength(20);
  expect(entries[0].prompt).toBe("3");
  expect(entries[19].prompt).toBe("22");
  expect(initial).toEqual([entry]);
  expect(addMistake(undefined, entry)).toEqual(initial);
});
