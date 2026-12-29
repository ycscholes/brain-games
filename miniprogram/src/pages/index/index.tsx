import { Input, View, Text } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useCallback, useEffect, useRef, useState } from "react";
import { useGameClock } from "../../hooks/useGameClock";
import { readPetData, syncPetData } from "../../utils/petStorage";
import { useUserDataChange } from "../../services/user-data/hooks/useUserDataChange";
import { initializeCloudSync } from "../../services/user-data/sync/userDataSyncService";
import {
  readDashboardStats,
  readTrainingRecords,
  type TrainingRecord,
  type TrainingGameId,
} from "../../utils/trainingStorage";
import {
  ALL_GAME_ITEMS,
  GAME_GAUNTLET_ID,
  GAME_TITLE_MAP,
  HOME_GAME_ITEMS,
  getGameById,
} from "../../config/gameCatalog";
import { dailyPlan } from "../../domain/training/plan";
import { readPlanCards } from "../../utils/notebook";
import { readRecommendedGame } from "../../utils/nextRecommendation";
import { preloadGameAssets, type AssetPreloadProgress } from "../../utils/resourcePreloader";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { playTap } from "../../services/audio/audioFeedbackService";
import { MAX_HUNGER, PetData, PetStorageData } from "../../domain/pet/types";
import PetSprite from "../pet/components/PetSprite";
import type { PetSpriteMood } from "../../domain/pet/sprite";
import OfficialAccountPublishFeed from "../../components/stickers/OfficialAccountPublishFeed";
import { GameList } from "../../components/GameList";
import "./textures.scss";
import "./index.scss";

interface DashboardView {
  todaySessions: number;
  totalSessions: number;
  streakDays: number;
  activeDaysLast7: number;
  totalAwardedPoints: number;
}

const HOME_ASSET_LOADING_TIMEOUT_MS = 3500;
const HOME_ASSET_LOADING_MIN_MS = 520;
const DEFAULT_HOME_ASSET_PROGRESS: AssetPreloadProgress = {
  loaded: 0,
  total: 0,
  failed: 0,
};

let isHomeAssetPreloadComplete = false;
let homeAssetPreloadPromise: Promise<AssetPreloadProgress> | null = null;
let lastHomeAssetProgress: AssetPreloadProgress = DEFAULT_HOME_ASSET_PROGRESS;
const homeAssetProgressListeners = new Set<(progress: AssetPreloadProgress) => void>();

function waitForMs(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function formatHomeAssetProgressPercent(progress: AssetPreloadProgress) {
  if (progress.total <= 0) {
    return "0%";
  }

  const percent = Math.round((Math.min(progress.loaded, progress.total) / progress.total) * 100);
  return `${Math.max(0, Math.min(100, percent))}%`;
}

function publishHomeAssetProgress(progress: AssetPreloadProgress) {
  lastHomeAssetProgress = progress;
  homeAssetProgressListeners.forEach((listener) => listener(progress));
}

function ensureHomeAssetsPreloaded() {
  if (isHomeAssetPreloadComplete) {
    return Promise.resolve(lastHomeAssetProgress);
  }

  if (homeAssetPreloadPromise) {
    return homeAssetPreloadPromise;
  }

  homeAssetPreloadPromise = Promise.all([
    preloadGameAssets({
      timeoutMs: HOME_ASSET_LOADING_TIMEOUT_MS,
      onProgress: publishHomeAssetProgress,
    }),
    waitForMs(HOME_ASSET_LOADING_MIN_MS),
  ])
    .then(([progress]) => {
      publishHomeAssetProgress(progress);
      isHomeAssetPreloadComplete = true;
      return progress;
    })
    .finally(() => {
      homeAssetPreloadPromise = null;
    });

  return homeAssetPreloadPromise;
}

export default function Index() {
  const clock = useGameClock();
  usePageShare("pages/index/index");
  useAmbientMusic(true, "home");

  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [dashboard, setDashboard] = useState<DashboardView>({
    todaySessions: 0,
    totalSessions: 0,
    streakDays: 0,
    activeDaysLast7: 0,
    totalAwardedPoints: 0,
  });
  const [plan, setPlan] = useState(() => dailyPlan([], []));
  const [recommendedGameId, setRecommendedGameId] = useState<TrainingGameId>("mental-math");
  const [petData, setPetData] = useState<PetStorageData>(() => readPetData());
  const [isFloatingPetReady, setIsFloatingPetReady] = useState(false);
  const [isHomeAssetsReady, setIsHomeAssetsReady] = useState(isHomeAssetPreloadComplete);
  const [homeAssetProgress, setHomeAssetProgress] =
    useState<AssetPreloadProgress>(lastHomeAssetProgress);
  const [homePetMotion, setHomePetMotion] = useState<PetSpriteMood>("idle");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const homePetMotionTimerRef = useRef<number | null>(null);

  const navigateTo = (url: string) => {
    playTap();
    Taro.navigateTo({ url });
  };

  const navigateToPet = () => {
    navigateTo("/pages/pet/index");
  };

  const navigateToSettings = () => {
    navigateTo("/pages/settings/index");
  };

  const refreshDashboard = useCallback((options?: { syncPets?: boolean }) => {
    const nextPetData = options?.syncPets ? syncPetData({ markChanged: false }) : readPetData();
    setPetData(nextPetData);

    const snapshot = readTrainingRecords();
    setRecords(snapshot);
    setDashboard(readDashboardStats(snapshot));
    setPlan(dailyPlan(snapshot, readPlanCards()));
    setRecommendedGameId(readRecommendedGame(snapshot));
  }, []);

  useDidShow(() => {
    refreshDashboard({ syncPets: true });
  });

  useEffect(() => {
    let isCurrent = true;
    const handleAssetProgress = (progress: AssetPreloadProgress) => {
      if (isCurrent) {
        setHomeAssetProgress(progress);
      }
    };

    homeAssetProgressListeners.add(handleAssetProgress);
    void ensureHomeAssetsPreloaded().then((progress) => {
      if (!isCurrent) {
        return;
      }

      setHomeAssetProgress(progress);
      setIsHomeAssetsReady(true);
    });

    void initializeCloudSync()
      .then(() => {
        if (!isCurrent) {
          return;
        }

        refreshDashboard({ syncPets: true });
        setIsFloatingPetReady(true);
      })
      .catch(() => {
        if (!isCurrent) {
          return;
        }

        refreshDashboard({ syncPets: true });
        setIsFloatingPetReady(true);
      });

    return () => {
      isCurrent = false;
      homeAssetProgressListeners.delete(handleAssetProgress);
    };
  }, [refreshDashboard]);

  useUserDataChange(refreshDashboard);

  const activePet: PetData | null =
    petData.pets.find((pet) => pet.id === petData.activePetId) ?? null;
  const activePetId = activePet?.id;
  const activePetStatus = activePet?.status;
  const aliveCount = petData.pets.filter((pet) => pet.status !== "dead").length;

  useEffect(() => {
    if (homePetMotionTimerRef.current) {
      clock.cancel(homePetMotionTimerRef.current);
      homePetMotionTimerRef.current = null;
    }

    setHomePetMotion("idle");

    if (!activePetId || activePetStatus === "dead") {
      return undefined;
    }

    const intervalId = clock.repeat(() => {
      setHomePetMotion("cuddle");
      homePetMotionTimerRef.current = clock.schedule(() => {
        setHomePetMotion("idle");
        homePetMotionTimerRef.current = null;
      }, 900);
    }, 8000);

    return () => {
      clock.cancel(intervalId);
      if (homePetMotionTimerRef.current) {
        clock.cancel(homePetMotionTimerRef.current);
        homePetMotionTimerRef.current = null;
      }
    };
  }, [activePetId, activePetStatus, clock]);

  const petHungerPercent = activePet
    ? Math.max(0, Math.min(100, Math.round((activePet.hunger / MAX_HUNGER) * 100)))
    : 0;
  const petHungerColor =
    petHungerPercent <= 20 ? "#dc2626" : petHungerPercent <= 40 ? "#f59e0b" : "#1f9d72";
  const recommendedGame = getGameById(recommendedGameId);
  const gauntletGame = getGameById(GAME_GAUNTLET_ID);

  return (
    <View className="game-hub story-home">
      {!isHomeAssetsReady ? (
        <View className="home-resource-loading">
          <View className="home-resource-loading-mark" />
          <Text className="home-resource-loading-title">资源准备中</Text>
          <Text className="home-resource-loading-copy">
            {formatHomeAssetProgressPercent(homeAssetProgress)}
          </Text>
        </View>
      ) : null}
      <View className={`hub-shell ${isHomeAssetsReady ? "" : "hub-shell-loading"}`}>
        <View className="top-bar art-meadow">
          <View>
            <Text className="page-eyebrow">Cici</Text>
            <Text className="page-title">今日训练</Text>
            <Text className="story-streak">🔥 连续 {dashboard.streakDays} 天</Text>
          </View>
          {!searchOpen && isHomeAssetsReady && isFloatingPetReady ? (
            <View
              className={`floating-pet ${activePet ? "" : "floating-pet-empty"}`}
              onClick={navigateToPet}
              aria-label={activePet ? "宠物饱食度，点击进入宠物页面" : "点击进入宠物页面领养宠物"}
            >
              <View className="floating-pet-avatar">
                <PetSprite
                  skin={activePet?.skin ?? "rabbit"}
                  assetRef={activePet?.assetRef}
                  size="sm"
                  mood={activePet ? homePetMotion : "idle"}
                  status={activePet?.status}
                />
              </View>
              <View className="floating-pet-info">
                {activePet ? (
                  <View className="floating-pet-hunger-track">
                    <View
                      className="floating-pet-hunger-fill"
                      style={{ width: `${petHungerPercent}%`, backgroundColor: petHungerColor }}
                    />
                  </View>
                ) : (
                  <Text className="floating-pet-empty-text">领养</Text>
                )}
              </View>
            </View>
          ) : null}
          <View className="top-actions">
            <View
              className={`search-button ${searchOpen ? "search-button-active" : ""}`}
              aria-label={searchOpen ? "关闭搜索" : "搜索全部游戏"}
              onClick={() => {
                setSearchQuery("");
                setSearchOpen((open) => !open);
              }}
            >
              <Text className="search-icon">{searchOpen ? "×" : "⌕"}</Text>
            </View>
            <View className="profile-button" onClick={navigateToSettings}>
              <Text className="profile-icon">≡</Text>
            </View>
          </View>
        </View>

        {searchOpen && (
          <View className="game-search-panel">
            <Input
              className="game-search-input"
              value={searchQuery}
              placeholder="搜索全部游戏、能力或时长"
              confirmType="search"
              onInput={(event) => setSearchQuery(String(event.detail.value ?? ""))}
            />
            {searchQuery ? (
              <View className="game-search-clear" onClick={() => setSearchQuery("")}>
                <Text className="game-search-clear-text">清除</Text>
              </View>
            ) : null}
          </View>
        )}

        {!searchOpen && (
          <>
            <View className="story-data">
              <View onClick={() => navigateTo("/pages/training-records/index")}>
                <View className="stat-art art-book" />
                <View>
                  <Text>{dashboard.totalSessions}</Text>训练次数
                </View>
              </View>
              <View onClick={navigateToPet}>
                <View className="stat-art art-coin" />
                <View>
                  <Text>{petData.balance}</Text>当前积分
                </View>
              </View>
              <View onClick={navigateToPet}>
                <View className="stat-art art-heart" />
                <View>
                  <Text>{aliveCount}</Text>陪伴宠物
                </View>
              </View>
            </View>
            <View className="focus-card">
              <View className="section-header">
                <View>
                  <Text className="section-title">
                    每日精选 · {plan.completed}/{plan.total}
                  </Text>
                  <Text className="section-subtitle">
                    {plan.picks.length ? "计算、记忆、推理各一局，同类任选" : plan.growth}
                  </Text>
                </View>
                <View
                  className="all-games-button"
                  onClick={() => navigateTo("/pages/all-games/index")}
                >
                  <Text className="all-games-button-text">全部游戏</Text>
                </View>
              </View>

              {plan.ready > 0 && (
                <View
                  className="daily-review"
                  onClick={() => navigateTo("/pages/training-records/index?book=all")}
                >
                  <Text>今日待复习 · {plan.ready} 道</Text>
                  <Text>去复习 ›</Text>
                </View>
              )}
              {plan.picks.map(({ game, reason }) => (
                <View
                  key={game.id}
                  className={`daily-pick pick-${game.id}`}
                  onClick={() => navigateTo(game.url)}
                >
                  <View>
                    <View
                      className={
                        game.id === "mental-math"
                          ? "pick-icon art-math"
                          : game.id === "memory-challenge"
                            ? "pick-icon art-cards"
                            : `pick-icon art-icons toy-${game.id}`
                      }
                    />
                    <View className="pick-info">
                      <Text className="focus-name">{game.title}</Text>
                      <Text className="focus-copy">
                        {game.skill} · {reason}
                      </Text>
                    </View>
                  </View>
                  <Text className="daily-duration">开始</Text>
                </View>
              ))}
              <View className="daily-footer">
                <Text onClick={() => navigateTo("/pages/training-records/index")}>能力分析 ›</Text>
                {(recommendedGameId === GAME_GAUNTLET_ID || !plan.picks.length) &&
                  recommendedGame && (
                    <Text onClick={() => navigateTo(recommendedGame.url)}>
                      加练 · {GAME_TITLE_MAP[recommendedGameId]} ›
                    </Text>
                  )}
              </View>
            </View>

            {gauntletGame ? (
              <View className="gauntlet-entry" onClick={() => navigateTo(gauntletGame.url)}>
                <View className="pick-icon art-cup" />
                <View className="gauntlet-entry-copy">
                  <Text className="gauntlet-entry-title">游戏大闯关</Text>
                  <Text className="gauntlet-entry-meta">
                    随机 3 局 · 本轮难度预览 · 退出重新开始
                  </Text>
                </View>
                <View className="gauntlet-entry-action">
                  <Text className="gauntlet-entry-action-text">进入</Text>
                </View>
              </View>
            ) : null}

            <OfficialAccountPublishFeed />
            <Text className="overview-subtitle">
              今天训练 {dashboard.todaySessions} 次 · 近 7 天活跃 {dashboard.activeDaysLast7} 天 ·
              累计奖励 {dashboard.totalAwardedPoints}
            </Text>
          </>
        )}
        <GameList
          items={searchOpen ? ALL_GAME_ITEMS : HOME_GAME_ITEMS}
          records={records}
          query={searchQuery}
        />
      </View>
    </View>
  );
}
