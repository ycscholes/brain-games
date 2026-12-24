import { useEffect, useState } from "react";
import { loadImagePath } from "../utils/publicImage";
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
          const image = await loadImagePath(src);
          if (active) setUrl(image);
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
