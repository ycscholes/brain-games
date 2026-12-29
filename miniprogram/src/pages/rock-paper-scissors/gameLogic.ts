import { shuffle } from "../../utils/shuffle";
import type { RockPaperScissorsHand, RockPaperScissorsOutcome } from "./run";

const beats: Record<RockPaperScissorsHand, RockPaperScissorsHand> = {
  rock: "scissors",
  paper: "rock",
  scissors: "paper",
};

export function requiredHand(opponent: RockPaperScissorsHand, target: RockPaperScissorsOutcome) {
  if (target === "draw") return opponent;
  if (target === "lose") return beats[opponent];
  return beats[beats[opponent]];
}

export function remainingSeconds(startedAt: number, seconds: number, now: number) {
  return Math.max(0, seconds - Math.max(0, now - startedAt) / 1000);
}

export const variants = { classic: "经典", recall: "记上一手", chain: "双重推理" };
export type Variant = keyof typeof variants;
export interface Challenge {
  recentAnswers?: RockPaperScissorsHand[];
  recentGoals?: RockPaperScissorsOutcome[];
  remaining?: number[];
  shown: RockPaperScissorsHand;
  goal: RockPaperScissorsOutcome;
  previous?: RockPaperScissorsHand;
  transform?: "win" | "lose";
}

export function referenceHand(q: Challenge) {
  return q.previous ?? (q.transform ? requiredHand(q.shown, q.transform) : q.shown);
}

export function nextChallenge(variant: Variant, last?: Challenge): Challenge {
  const hands = ["rock", "paper", "scissors"] as const;
  const goals = ["win", "draw", "lose"] as const;
  // One block covers all nine visible hand/goal pairs. A second block
  // in chain mode uses the opposite transformation for each pair.
  let remaining = last?.remaining?.slice() ?? [];
  if (!remaining.length) {
    // Optimize each nine-prompt block separately, carrying rhythm across both boundaries.
    let priorAnswers = last?.recentAnswers ?? [];
    let priorGoals = last?.recentGoals ?? [];
    let priorPair = last ? hands.indexOf(last.shown) * 3 + goals.indexOf(last.goal) : -1;
    const pairs = Array.from({ length: 9 }, (_, i) => i);
    for (let half = 0; half < (variant === "chain" ? 2 : 1); half++) {
      const pool = half ? remaining.map((i) => (i + 9) % 18) : pairs;
      let best = Infinity;
      let winner: number[] = [];
      let bestAnswers = priorAnswers;
      let bestGoals = priorGoals;
      for (let trial = 0; trial < 24; trial++) {
        const block = shuffle(pool).map((i) =>
          !half && variant === "chain" && Math.random() < 0.5 ? i + 9 : i,
        );
        if (block[0] % 9 === priorPair) block.push(block.shift()!);
        let previous = last?.shown;
        const answers = [...priorAnswers];
        const rules = [...priorGoals];
        let cost = 0;
        for (const i of block) {
          const shown = hands[Math.floor((i % 9) / 3)],
            goal = goals[i % 3];
          const opponent =
            variant === "recall" && previous
              ? previous
              : variant === "chain"
                ? requiredHand(shown, i < 9 ? "win" : "lose")
                : shown;
          const answer = requiredHand(opponent, goal);
          if (answers[answers.length - 1] === answer)
            cost += answers[answers.length - 2] === answer ? 12 : 0.5;
          if (
            answers[answers.length - 2] === answer &&
            answers[answers.length - 1] === answers[answers.length - 3] &&
            answers.length >= 3
          )
            cost += 4;
          const n = answers.length;
          if (
            n >= 5 &&
            answer === answers[n - 3] &&
            answers[n - 1] === answers[n - 4] &&
            answers[n - 2] === answers[n - 5]
          )
            cost += 5;
          if (rules[rules.length - 1] === goal && rules[rules.length - 2] === goal) cost += 6;
          answers.push(answer);
          rules.push(goal);
          previous = shown;
        }
        if (cost < best) {
          winner = block;
          bestAnswers = answers;
          bestGoals = rules;
          best = cost;
        }
        if (!cost) break;
      }
      remaining.push(...winner);
      priorAnswers = bestAnswers.slice(-5);
      priorGoals = bestGoals.slice(-2);
      priorPair = winner[8] % 9;
    }
  }
  const index = remaining.shift()!;
  const next: Challenge = {
    remaining,
    shown: hands[Math.floor((index % 9) / 3)],
    goal: goals[index % 3],
    previous: variant === "recall" ? last?.shown : undefined,
    transform: variant === "chain" ? (index < 9 ? "win" : "lose") : undefined,
  };
  next.recentAnswers = [
    ...(last?.recentAnswers ?? []).slice(-4),
    requiredHand(referenceHand(next), next.goal),
  ];
  next.recentGoals = [...(last?.recentGoals ?? []).slice(-1), next.goal];
  return next;
}
