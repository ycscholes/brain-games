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
    const pairs = Array.from({ length: 9 }, (_, i) => i);
    const first = shuffle(pairs).map((i) =>
      variant === "chain" && Math.random() < 0.5 ? i + 9 : i,
    );
    const second = variant === "chain" ? shuffle(first.map((i) => (i + 9) % 18)) : [];
    const avoid = (block: number[], prior: number) => {
      if (block.length && block[0] % 9 === prior) block.push(block.shift()!);
    };
    if (last) avoid(first, hands.indexOf(last.shown) * 3 + goals.indexOf(last.goal));
    avoid(second, first[8] % 9);
    remaining = [...first, ...second];
  }
  const index = remaining.shift()!;
  return {
    remaining,
    shown: hands[Math.floor((index % 9) / 3)],
    goal: goals[index % 3],
    previous: variant === "recall" ? last?.shown : undefined,
    transform: variant === "chain" ? (index < 9 ? "win" : "lose") : undefined,
  };
}
