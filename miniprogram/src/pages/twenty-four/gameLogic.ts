export type Operator = "+" | "-" | "*" | "/";
export type Token =
  | { type: "number"; value: number; cardIndex: number; label: string }
  | { type: "operator"; value: Operator }
  | { type: "paren"; value: "(" | ")" };

export interface CardValue {
  value: number;
  label: string;
}

export interface GeneratedRound {
  cards: CardValue[];
  solution: string;
}

export const MIN_CARD_VALUE = 1;
export const MAX_CARD_VALUE = 10;
export const GAME_SECONDS = 60;
export const BASE_POINTS_PER_SOLVED_ROUND = 2;
export const SOLVED_ROUNDS_PER_POINT_INCREASE = 3;

const EPSILON = 1e-6;

function randomInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function getPrecedence(operator: Operator) {
  return operator === "+" || operator === "-" ? 1 : 2;
}

export function getPointsForSolvedRound(solvedCount: number) {
  const safeSolvedCount = Number.isFinite(solvedCount) ? Math.max(0, Math.floor(solvedCount)) : 0;
  return (
    BASE_POINTS_PER_SOLVED_ROUND + Math.floor(safeSolvedCount / SOLVED_ROUNDS_PER_POINT_INCREASE)
  );
}

export function getPointsForAttempt(solvedCount: number, isCorrect: boolean, hintUsed: boolean) {
  return isCorrect && !hintUsed ? getPointsForSolvedRound(solvedCount) : 0;
}

export function solveTwentyFour(values: number[], tier = 3): string | null {
  const search = (items: Array<{ value: number; expression: string }>): string | null => {
    if (items.length === 1) {
      return Math.abs(items[0].value - 24) < EPSILON ? items[0].expression : null;
    }

    for (let leftIndex = 0; leftIndex < items.length; leftIndex += 1) {
      for (let rightIndex = 0; rightIndex < items.length; rightIndex += 1) {
        if (leftIndex === rightIndex) continue;

        const left = items[leftIndex];
        const right = items[rightIndex];
        const rest = items.filter((_, index) => index !== leftIndex && index !== rightIndex);
        const candidates = [
          {
            value: left.value + right.value,
            expression: `(${left.expression}+${right.expression})`,
          },
          {
            value: left.value - right.value,
            expression: `(${left.expression}-${right.expression})`,
          },
          {
            value: left.value * right.value,
            expression: `(${left.expression}×${right.expression})`,
          },
        ];

        if (Math.abs(right.value) > EPSILON) {
          candidates.push({
            value: left.value / right.value,
            expression: `(${left.expression}÷${right.expression})`,
          });
        }

        for (const [index, candidate] of candidates.entries()) {
          // +, −, ×, ÷ in order. Keep practice hints within the selected pack.
          if (tier === 0 && index === 1) continue;
          if (tier < 2 && index === 3) continue;
          if (tier < 3 && (!Number.isInteger(candidate.value) || candidate.value < 0)) continue;
          const result = search([...rest, candidate]);
          if (result) return result;
        }
      }
    }

    return null;
  };

  return search(values.map((value) => ({ value, expression: String(value) })));
}

const recentHands: string[] = [];

function handKey(values: number[]) {
  return [...values].sort((a, b) => a - b).join(",");
}

export function generateTimedRound(): GeneratedRound {
  const round = generateRound(recentHands);
  recentHands.push(handKey(round.cards.map(card => card.value)));
  if (recentHands.length > 4) recentHands.shift();
  return round;
}

export function generateRound(excluded: readonly string[] = []): GeneratedRound {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const values = Array.from({ length: 4 }, () => randomInt(MIN_CARD_VALUE, MAX_CARD_VALUE));
    if (excluded.length && excluded.includes(handKey(values))) continue;
    const solution = solveTwentyFour(values);
    if (solution) {
      return {
        cards: values.map((value) => ({ value, label: String(value) })),
        solution,
      };
    }
  }

  // Five distinct solvable hands guarantee an option outside the four-hand window.
  const values = [[3, 3, 8, 8], [1, 2, 3, 4], [2, 2, 2, 3], [1, 1, 4, 6], [1, 1, 3, 8]]
    .find(hand => !excluded.includes(handKey(hand)))!;
  return {
    cards: values.map(value => ({ value, label: String(value) })),
    solution: solveTwentyFour(values)!,
  };
}

export function canAppend(tokens: Token[], next: Token["type"] | "(" | ")") {
  const last = tokens[tokens.length - 1];
  const afterValue = last?.type === "number" || last?.value === ")";
  if (next === ")") {
    const depth = tokens.reduce((n, t) => n + (t.value === "(" ? 1 : t.value === ")" ? -1 : 0), 0);
    return afterValue && depth > 0;
  }
  return next === "operator" ? afterValue : !afterValue;
}

export function evaluateExpression(tokens: Token[]): number | null {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!canAppend(tokens.slice(0, i), token.type === "paren" ? token.value : token.type))
      return null;
  }
  const values: number[] = [];
  const operators: Array<Operator | "("> = [];

  const applyOperator = () => {
    const operator = operators.pop();
    const right = values.pop();
    const left = values.pop();
    if (!operator || operator === "(" || right === undefined || left === undefined) {
      return false;
    }

    if (operator === "+") values.push(left + right);
    if (operator === "-") values.push(left - right);
    if (operator === "*") values.push(left * right);
    if (operator === "/") {
      if (Math.abs(right) < EPSILON) return false;
      values.push(left / right);
    }

    return true;
  };

  for (const token of tokens) {
    if (token.type === "number") {
      values.push(token.value);
      continue;
    }

    if (token.type === "paren") {
      if (token.value === "(") {
        operators.push("(");
      } else {
        while (operators.length > 0 && operators[operators.length - 1] !== "(") {
          if (!applyOperator()) return null;
        }
        if (operators.pop() !== "(") return null;
      }
      continue;
    }

    while (
      operators.length > 0 &&
      operators[operators.length - 1] !== "(" &&
      getPrecedence(operators[operators.length - 1] as Operator) >= getPrecedence(token.value)
    ) {
      if (!applyOperator()) return null;
    }
    operators.push(token.value);
  }

  while (operators.length > 0) {
    if (operators[operators.length - 1] === "(") return null;
    if (!applyOperator()) return null;
  }

  return values.length === 1 ? values[0] : null;
}
