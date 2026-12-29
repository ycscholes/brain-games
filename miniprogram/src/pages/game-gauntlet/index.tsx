import { View, Text } from "@tarojs/components";
import Taro, { getCurrentInstance, useDidHide, useDidShow } from "@tarojs/taro";
import { useRef, useState } from "react";
import { TrainingStart, TrainingResult } from "../../components/TrainingSurface";
import { GAME_TITLE_MAP, getGameById } from "../../config/gameCatalog";
import {
  clearGameGauntletSession,
  createGameGauntletSession,
  finalizeGameGauntletSession,
  getGauntletGameUrl,
  readGameGauntletSession,
  startGameGauntletSession,
  type GameGauntletSession,
} from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { playTap } from "../../services/audio/audioFeedbackService";
import "./index.scss";

type PageStatus = "ready" | "active" | "complete";

function getDifficultyLabel(difficulty: GameGauntletSession["difficulty"]) {
  return difficulty === "hard" ? "进阶难度" : "标准难度";
}

function getCurrentLegIndex(session: GameGauntletSession) {
  return session.results.filter(Boolean).length;
}

function getLegEntryKey(session: GameGauntletSession) {
  return `${session.id}:${getCurrentLegIndex(session)}`;
}

export default function GameGauntlet() {
  usePageShare("pages/game-gauntlet/index");

  const [session, setSession] = useState<GameGauntletSession | null>(null);
  const [completedSession, setCompletedSession] = useState<GameGauntletSession | null>(null);
  const [awardedPoints, setAwardedPoints] = useState(0);
  const [status, setStatus] = useState<PageStatus>("ready");
  useAmbientMusic(status === "ready" && session !== null, "gauntlet");
  const pendingNavigationRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoEnteredLegKeyRef = useRef("");

  const clearPendingNavigation = () => {
    if (pendingNavigationRef.current) {
      clearTimeout(pendingNavigationRef.current);
      pendingNavigationRef.current = null;
    }
  };

  const enterLeg = (nextSession: GameGauntletSession) => {
    playTap();
    clearPendingNavigation();
    const legIndex = getCurrentLegIndex(nextSession);
    const gameId = nextSession.gameIds[legIndex];
    if (!gameId) {
      return;
    }
    lastAutoEnteredLegKeyRef.current = getLegEntryKey(nextSession);
    Taro.navigateTo({
      url: getGauntletGameUrl(gameId, nextSession.id, legIndex),
    }).catch(() => {
      void Taro.redirectTo({
        url: getGauntletGameUrl(gameId, nextSession.id, legIndex),
      });
    });
  };

  const scheduleEnterLeg = (nextSession: GameGauntletSession) => {
    clearPendingNavigation();
    if (lastAutoEnteredLegKeyRef.current === getLegEntryKey(nextSession)) {
      return;
    }
    pendingNavigationRef.current = setTimeout(() => {
      pendingNavigationRef.current = null;
      enterLeg(nextSession);
    }, 120);
  };

  const prepareNewPreview = () => {
    clearGameGauntletSession();
    setSession(createGameGauntletSession());
    setCompletedSession(null);
    setAwardedPoints(0);
    setStatus("ready");
  };

  const refreshSession = () => {
    const params = getCurrentInstance().router?.params ?? {};
    const routeSessionId = typeof params.sessionId === "string" ? params.sessionId : "";

    if (!routeSessionId) {
      prepareNewPreview();
      return;
    }

    const nextSession = readGameGauntletSession(routeSessionId);
    if (!nextSession) {
      prepareNewPreview();
      return;
    }

    if (nextSession.status === "completed") {
      const totalPoints = nextSession.results.reduce(
        (sum, result) => sum + result.awardedPoints,
        0,
      );
      finalizeGameGauntletSession(nextSession.id);
      setCompletedSession(nextSession);
      setAwardedPoints(totalPoints);
      setSession(null);
      setStatus("complete");
      return;
    }

    if (getCurrentLegIndex(nextSession) > 0) {
      setSession(nextSession);
      setStatus("active");
      scheduleEnterLeg(nextSession);
      return;
    }

    setSession(nextSession);
    setStatus("active");
  };

  useDidShow(() => {
    refreshSession();
  });

  useDidHide(() => {
    clearPendingNavigation();
  });

  const startGauntlet = () => {
    playTap();
    if (status === "complete") {
      const nextSession = startGameGauntletSession(createGameGauntletSession());
      lastAutoEnteredLegKeyRef.current = "";
      setCompletedSession(null);
      setAwardedPoints(0);
      setSession(nextSession);
      setStatus("active");
      enterLeg(nextSession);
      return;
    }

    const nextSession = startGameGauntletSession(session ?? undefined);
    setCompletedSession(null);
    setAwardedPoints(0);
    setSession(nextSession);
    setStatus("active");
    enterLeg(nextSession);
  };

  const displayedSession = completedSession ?? session;
  const completedCount = displayedSession?.results.filter(Boolean).length ?? 0;

  if (status === "complete" && completedSession) {
    return (
      <TrainingResult
        gameId="game-gauntlet"
        score={completedCount}
        points={awardedPoints}
        details={completedSession.gameIds.map((id, index) => {
          const result = completedSession.results[index];
          return `${index + 1}. ${GAME_TITLE_MAP[id]} · ${result?.score ?? 0} 分 · +${result?.awardedPoints ?? 0} 积分`;
        })}
        onRestart={startGauntlet}
      />
    );
  }

  return (
    <TrainingStart
      gameId="game-gauntlet"
      subtitle="连续完成三项训练，最后一起领取积分。退出后会重新抽取。"
      action={status === "active" ? `继续第 ${completedCount + 1} 关` : "开始闯关"}
      onStart={status === "active" ? () => session && enterLeg(session) : startGauntlet}
    >
      {displayedSession && (
        <View className="training-box">
          <Text className="training-heading">
            本轮路线 · {getDifficultyLabel(displayedSession.difficulty)}
          </Text>
          {displayedSession.gameIds.map((gameId, index) => {
            const game = getGameById(gameId);
            const result = displayedSession.results[index];
            return (
              <View key={gameId} className={`route-step ${result ? "route-step-done" : ""}`}>
                <View className="route-index">
                  <Text className="route-index-text">{index + 1}</Text>
                </View>
                <View>
                  <Text className="training-heading">{GAME_TITLE_MAP[gameId]}</Text>
                  <Text className="training-note">
                    {result
                      ? `得分 ${result.score} · 计入 ${result.awardedPoints} 积分`
                      : `${game?.duration} · ${game?.skill}`}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </TrainingStart>
  );
}
