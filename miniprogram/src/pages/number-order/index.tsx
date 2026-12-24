import { useEffect } from "react";
import Taro from "@tarojs/taro";

// Preserve old shares and result-page fallbacks without a second start screen.
export default function NumberOrderRedirect() {
  useEffect(() => {
    void Taro.redirectTo({ url: "/pages/digit-span/index?mode=stars" });
  }, []);
  return null;
}
