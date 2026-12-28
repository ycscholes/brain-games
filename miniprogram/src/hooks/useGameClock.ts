import { useEffect, useRef, useState } from "react";
import { useDidHide, useDidShow, useUnload } from "@tarojs/taro";
import { createGameClock } from "../utils/gameClock";

export function useGameClock(onPaused?: (paused: boolean) => void) {
  const [clock] = useState(() => createGameClock(onPaused));
  const visible = useRef(true);
  useDidHide(() => {
    visible.current = false;
    clock.pause();
  });
  useDidShow(() => {
    visible.current = true;
    if (process.env.TARO_ENV !== "h5" || !document.hidden) clock.resume();
  });
  useUnload(clock.dispose);
  useEffect(() => {
    if (process.env.TARO_ENV !== "h5") return clock.dispose;
    const sync = () => {
      if (document.hidden || !visible.current) clock.pause();
      else clock.resume();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      clock.dispose();
    };
  }, [clock]);
  return clock;
}
