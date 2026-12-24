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
    // Compare whole shuffled decks so the final hand isn't forced by greedy choices.
    let best = Infinity;
    for (let trial = 0; trial < 24; trial++) {
      const first = shuffle(Array.from({ length: 9 }, (_, i) => i)).map((i) =>
        variant === "chain" && Math.random() < 0.5 ? i + 9 : i,
      );
      const second = variant === "chain" ? shuffle(first.map((i) => (i + 9) % 18)) : [];
      if (last && first[0] % 9 === hands.indexOf(last.shown) * 3 + goals.indexOf(last.goal))
        first.push(first.shift()!);
      if (second.length && second[0] % 9 === first[8] % 9) second.push(second.shift()!);
      const block = [...first, ...second];
      let previous = last?.shown;
      const answers = [...(last?.recentAnswers ?? [])];
      const rules = [...(last?.recentGoals ?? [])];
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
        remaining = block;
        best = cost;
      }
      if (!cost) break;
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
