// Inline grid tracks are not processed by the stylesheet compiler.
// The H5 template uses 40 design units per rem on a 750-unit canvas.
export function boardLength(units: number) {
  return process.env.TARO_ENV === "h5" ? `${units / 40}rem` : `${units}rpx`;
}
