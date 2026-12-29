import { MAX_HUNGER, type FoodItem } from "../../domain/pet/types";

export function foodDisplay(food: FoodItem, hunger: number, balance: number) {
  return {
    gain: Math.max(0, Math.min(food.restoreHunger, MAX_HUNGER - hunger)),
    shortfall: Math.max(0, food.cost - balance),
  };
}
