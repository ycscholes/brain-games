import { useEffect, useState } from "react";
import Taro from "@tarojs/taro";
import { getGameAtlasUrls, type GameAtlas } from "../config/remoteAssets";

// Keep the compact CSS sprite visible until a complete atlas has decoded.
export function useGameAtlas(atlas: GameAtlas | null) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!atlas) return;
    let active = true;
    async function load(key: GameAtlas) {
      for (const src of getGameAtlasUrls(key)) {
        if (!active) return;
        try {
          const image = await Taro.getImageInfo({ src });
          if (active) setUrl(image.path || src);
          return;
        } catch {
          // Try the configured mirror on transport or decode failure.
        }
      }
    }
    void load(atlas);
    return () => {
      active = false;
    };
  }, [atlas]);
  return url;
}
