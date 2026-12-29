import { useDidHide, useDidShow } from "@tarojs/taro";
import { useEffect, useRef } from "react";
import { startAmbient, stopAmbient, type MusicScene } from "../services/audio/audioFeedbackService";

export function useAmbientMusic(requested: boolean, scene: MusicScene = "focus") {
  const enabled = requested && process.env.TARO_ENV !== "h5";
  const owner = useRef(Symbol("music-page")).current;
  const visible = useRef(true);

  useEffect(() => {
    if (enabled && visible.current) void startAmbient(scene, owner);
    return () => stopAmbient(owner);
  }, [enabled, owner, scene]);

  useDidShow(() => {
    visible.current = true;
    if (enabled) void startAmbient(scene, owner);
  });

  useDidHide(() => {
    visible.current = false;
    stopAmbient(owner);
  });
}
