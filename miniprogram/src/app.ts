import { PropsWithChildren } from "react";
import Taro, { useLaunch } from "@tarojs/taro";
import { reconnect } from "./services/syncRecovery";
import "./app.scss";

if (process.env.TARO_ENV === "h5") {
  require("./styles/desktop.scss");
}

const CLOUD_SYNC_START_DELAY_MS = 1200;

function App({ children }: PropsWithChildren) {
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
