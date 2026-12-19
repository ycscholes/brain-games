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
