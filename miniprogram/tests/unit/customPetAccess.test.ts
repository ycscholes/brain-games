import { canStartCustomPetGeneration } from "../../src/domain/pet/customPetAccess";

test("generation requires both availability and a balance strictly above 300", () => {
  expect(canStartCustomPetGeneration(false, 1000)).toBe(false);
  expect(canStartCustomPetGeneration(true, 299)).toBe(false);
  expect(canStartCustomPetGeneration(true, 300)).toBe(false);
  expect(canStartCustomPetGeneration(true, 300.01)).toBe(true);
});
