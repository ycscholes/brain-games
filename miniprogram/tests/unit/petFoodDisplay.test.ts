import { foodDisplay } from "../../src/pages/pet/petFoodDisplay";
import { getFoodItemsForPetSkin } from "../../src/domain/pet/types";

const [fish, , salmon] = getFoodItemsForPetSkin("cat");
test.each([
  [fish, 5, 2, 8, 3],
  [fish, 68, 5, 8, 0],
  [salmon, 95, 20, 5, 0],
  [salmon, 100, 20, 0, 0],
] as const)(
  "estimates %o at hunger %i and balance %i",
  (food, hunger, balance, gain, shortfall) => {
    expect(foodDisplay(food, hunger, balance)).toEqual({ gain, shortfall });
  },
);
