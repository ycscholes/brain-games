import type { MemoryChallengeItem } from "./gameLogic";
import shape01 from "../../assets/shapes/shape_01.svg";
import shape02 from "../../assets/shapes/shape_02.svg";
import shape03 from "../../assets/shapes/shape_03.svg";
import shape04 from "../../assets/shapes/shape_04.svg";
import shape05 from "../../assets/shapes/shape_05.svg";
import shape06 from "../../assets/shapes/shape_06.svg";
import shape07 from "../../assets/shapes/shape_07.svg";
import shape08 from "../../assets/shapes/shape_08.svg";
import shape09 from "../../assets/shapes/shape_09.svg";
import shape10 from "../../assets/shapes/shape_10.svg";

export const SHAPE_ITEMS: MemoryChallengeItem[] = [
  shape01,
  shape02,
  shape03,
  shape04,
  shape05,
  shape06,
  shape07,
  shape08,
  shape09,
  shape10,
].map((imageSrc, index) => {
  const id = `shape_${`${index + 1}`.padStart(2, "0")}`;
  return {
    id,
    prompt: id,
    answerId: id,
    answerLabel: `图形${index + 1}`,
    imageSrc,
  };
});
