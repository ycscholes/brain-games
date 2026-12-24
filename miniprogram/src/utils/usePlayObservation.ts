import { useEffect } from "react";
import { getCurrentInstance } from "@tarojs/taro";
import { observeStart, observeEnd } from "../services/playObservations";
import type { GameRun } from "./gameFlowSession";

export function usePlayObservation(run: GameRun<object, object> | null) {
  const active = run?.status === "active" ? run.runId : undefined;
  const gauntlet = Boolean(getCurrentInstance().router?.params?.gauntletSessionId);
  useEffect(() => {
    if (!run || !active || gauntlet) return;
    observeStart(run, gauntlet);
    // The H5 lobby link is a document navigation, not a Taro unload.
    if (process.env.TARO_ENV === "h5") {
      const link = document.getElementById("return-home");
      const leave = (e: MouseEvent) => {
        if (
          !e.defaultPrevented &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey &&
          !e.altKey &&
          window.location.href.includes(active)
        )
          observeEnd(run);
      };
      link?.addEventListener("click", leave);
      return () => link?.removeEventListener("click", leave);
    }
    // Gameplay updates replace the payload many times per round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, gauntlet]);
}
