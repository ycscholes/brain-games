export type DigitPractice = "reverse" | "ordered";

export function practiceAnswer(sequence: string, mode: DigitPractice) {
  const digits = sequence.split("");
  return (mode === "ordered" ? digits.sort() : digits.reverse()).join("");
}

export function practiceKey(mode: DigitPractice, difficulty: string) {
  return `digit_practice_${mode}_${difficulty}`;
}
