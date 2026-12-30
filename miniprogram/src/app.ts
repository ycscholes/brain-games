import { PropsWithChildren, useEffect } from "react";
import Taro, { useDidHide, useDidShow, useLaunch } from "@tarojs/taro";
import { resumeAudio, suspendAudio } from "./services/audio/audioFeedbackService";
import { reconnect } from "./services/syncRecovery";
import "./app.scss";

const CLOUD_SYNC_START_DELAY_MS = 1200;

function App({ children }: PropsWithChildren) {
  useDidHide(suspendAudio);
  useDidShow(resumeAudio);
  useEffect(() => {
    if (process.env.TARO_ENV !== "h5") return;
    const sync = () => (document.hidden ? suspendAudio() : resumeAudio());
    const nav = document.getElementById("tap-nav");
    const updateNav = () => {
      if (!nav) return;
      const route = window.location.hash.split("?")[0];
      nav.hidden = !route.startsWith("#/pages/") || route === "#/pages/index/index";
    };
    const home = () => void Taro.reLaunch({ url: "/pages/index/index" });
    const back = () => {
      if (Taro.getCurrentPages().length > 1) {
        void Taro.navigateBack().catch(home);
      } else {
        home();
      }
    };
    const pages = document.getElementById("app");
    const observer = __TAPTAP__ ? new MutationObserver(updateNav) : null;
    if (observer && pages) {
      document.documentElement.classList.add("tap");
      updateNav();
      // In-app navigation can update history without firing hashchange.
      observer.observe(pages, { childList: true });
      window.addEventListener("popstate", updateNav);
      nav?.querySelector("#tap-back")?.addEventListener("click", back);
      nav?.querySelector("#tap-home")?.addEventListener("click", home);
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      observer?.disconnect();
      window.removeEventListener("popstate", updateNav);
      nav?.querySelector("#tap-back")?.removeEventListener("click", back);
      nav?.querySelector("#tap-home")?.removeEventListener("click", home);
    };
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
