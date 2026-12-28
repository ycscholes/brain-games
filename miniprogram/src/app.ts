import { PropsWithChildren, useEffect } from "react";
import Taro, { useDidHide, useDidShow, useLaunch } from "@tarojs/taro";
import { resumeAudio, suspendAudio } from "./services/audio/audioFeedbackService";
import { reconnect } from "./services/syncRecovery";
import "./app.scss";

if (process.env.TARO_ENV === "h5") {
  require("./styles/desktop.scss");
}

const CLOUD_SYNC_START_DELAY_MS = 1200;

function App({ children }: PropsWithChildren) {
  useDidHide(suspendAudio);
  useDidShow(resumeAudio);
  useEffect(() => {
    if (process.env.TARO_ENV !== "h5") return;
    const sync = () => (document.hidden ? suspendAudio() : resumeAudio());
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  useLaunch(() => {
    const sync = () => void reconnect().catch(() => {});
    setTimeout(sync, CLOUD_SYNC_START_DELAY_MS);
    if (process.env.TARO_ENV === "weapp") {
      Taro.onNetworkStatusChange(({ isConnected }) => {
        if (isConnected) sync();
      });
    }
    console.log("App launched.");
  });

  // children 是将要会渲染的页面
  return children;
}

export default App;
