export function canStartCustomPetGeneration(enabled: boolean, balance: number): boolean {
  return enabled && balance > 300;
}
