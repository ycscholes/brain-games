// Stored only in the local game run, never in synced training history or score posters.
export interface ReviewEntry {
  prompt: string;
  given: string;
  expected: string;
  note?: string;
  choices?: string[];
  letters?: string[];
  givenImage?: string;
  expectedImage?: string;
  shapes?: [number, number][][];
}

export function digitMistake(state?: { sequence: string; inputValue: string }): ReviewEntry[] {
  if (!state?.sequence || state.sequence === state.inputValue) return [];
  const first = Array.from(state.sequence).findIndex((digit, i) => digit !== state.inputValue[i]);
  return [
    {
      prompt: `${state.sequence.length} 位数字回忆`,
      given: state.inputValue || "未输入",
      expected: state.sequence,
      note: `从第 ${first + 1} 位开始不同。试着每三位分成一组。`,
    },
  ];
}

export function optionLetter(ids: string[], selected: string) {
  const index = ids.indexOf(selected);
  return index === -1 ? "超时" : String.fromCharCode(65 + index);
}

export function addMistake(entries: ReviewEntry[] = [], entry: ReviewEntry) {
  return [...entries.slice(-19), entry];
}

export function coordinate({ row, col }: { row: number; col: number }) {
  return `第${row + 1}行第${col + 1}列`;
}
