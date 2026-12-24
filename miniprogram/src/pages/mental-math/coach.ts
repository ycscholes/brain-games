import type { MathProblem } from "./mathStages";

export const COACH = "math_coach_v1";
export function skillOf(p: MathProblem) {
  const [a, b] = p.question.match(/\d+/g)?.map(Number) ?? [];
  if (!p.question.split("=")[0].includes("?")) {
    for (let n = 10; n <= Math.max(a, b) * 10 && n < 1e12; n *= 10) {
      if (p.operation === "add" && (a % n) + (b % n) >= n) return "进位加法";
      if (p.operation === "subtract" && a % n < b % n) return "退位减法";
    }
  }
  return { add: "加法", subtract: "减法", multiply: "乘法", divide: "除法", mixed: "混合运算" }[
    p.operation
  ];
}
export type Drill = { problem: MathProblem; errors: number; slow: boolean };
export function readDrills(raw: unknown): Drill[] {
  return Array.isArray(raw)
    ? raw.filter(
        (d) => typeof d?.problem?.question === "string" && Number.isFinite(d.problem.answer),
      )
    : [];
}
export function updateDrills(list: Drill[], problem: MathProblem, correct: boolean, ms: number) {
  const old = list.find((d) => d.problem.question === problem.question);
  const next = list.filter((d) => d !== old);
  if (!correct || ms >= 6000)
    next.unshift({ problem, errors: (old?.errors || 0) + Number(!correct), slow: correct });
  return next.slice(0, 40);
}
export function weakest(list: Drill[]) {
  const weights = new Map<string, number>();
  list.forEach((d) => {
    const k = skillOf(d.problem);
    weights.set(k, (weights.get(k) || 0) + 1 + d.errors * 2);
  });
  return [...weights].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function expressionKey(p: MathProblem) {
  if (p.operation === "add" || p.operation === "multiply")
    return p.operation + ":" + p.question.match(/\d+/g)?.sort().join(",");
  return p.question;
}
export function chooseProblem(generate: () => MathProblem, recent: string[], focus?: string) {
  let best = generate();
  for (let attempt = 0; attempt < 12; attempt++) {
    if (!recent.includes(expressionKey(best)) && (!focus || skillOf(best) === focus)) break;
    const candidate = generate();
    if (!recent.includes(expressionKey(candidate))) best = candidate;
  }
  return best;
}
