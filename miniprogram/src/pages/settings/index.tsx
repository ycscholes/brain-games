import { View, Text, Switch } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useCallback, useState } from "react";
import { readCloudSyncMeta } from "../../services/user-data/local/cloudSyncMetaStore";
import { useCloudSyncStatusChange } from "../../services/user-data/hooks/useCloudSyncStatusChange";
import { useUserDataChange } from "../../services/user-data/hooks/useUserDataChange";
import { getCloudSyncStatusText } from "../../services/user-data/sync/userDataSyncService";
import type { CloudSyncMeta } from "../../services/user-data/types";
import { readPetData } from "../../utils/petStorage";
import {
  clearProductData,
  readAppSettings,
  readDashboardStats,
  saveAppSettings,
} from "../../utils/trainingStorage";
import { usePageShare } from "../../utils/share";
import { applyAudioSettings, playTap } from "../../services/audio/audioFeedbackService";
import { reconnect } from "../../services/syncRecovery";
import { observationStatus } from "../../services/playObservations";
import { checks, runDiagnostics, target, type Results } from "../../services/connectionDiagnostics";
import "./index.scss";

interface DashboardSnapshot {
  todaySessions: number;
  totalSessions: number;
  streakDays: number;
  activeDaysLast7: number;
  totalAwardedPoints: number;
}

export default function SettingsPage() {
  usePageShare("pages/settings/index");

  const [settings, setSettings] = useState(() => readAppSettings());
  const [dashboard, setDashboard] = useState<DashboardSnapshot>(() => readDashboardStats());
  const [petCount, setPetCount] = useState(0);
  const [cloudMeta, setCloudMeta] = useState<CloudSyncMeta>(() => readCloudSyncMeta());

  const [connecting, setConnecting] = useState(false);
  const [results, setResults] = useState<Results>({});
  const stats = observationStatus();
  const refresh = useCallback(() => {
    setSettings(readAppSettings());
    setDashboard(readDashboardStats());
    setPetCount(readPetData().pets.length);
    setCloudMeta(readCloudSyncMeta());
  }, []);

  const handleReconnect = async (diagnose = false) => {
    if (connecting) return;
    setConnecting(true);
    try {
      if (diagnose) await runDiagnostics(setResults);
      else await reconnect();
    } catch {
      void Taro.showToast({ title: "同步未完成，请稍后重试", icon: "none" });
    } finally {
      setConnecting(false);
      refresh();
    }
  };

  useDidShow(() => {
    refresh();
  });

  useUserDataChange(refresh);
  useCloudSyncStatusChange(refresh);

  const handleToggle = (field: "soundEnabled" | "musicEnabled" | "vibrationEnabled" | "reducedMotion") => {
    const nextSettings = saveAppSettings({
      [field]: !settings[field],
      privacyAccepted: true,
    });
    applyAudioSettings(nextSettings);
    if (field !== "soundEnabled") {
      playTap();
    }
    setSettings(nextSettings);
  };

  const handleAcceptPrivacy = () => {
    const nextSettings = saveAppSettings({ privacyAccepted: true });
    setSettings(nextSettings);
    Taro.showToast({ title: "已记录隐私确认", icon: "success" });
  };

  const handleResetData = async () => {
    try {
      const result = await Taro.showModal({
        title: "清除本地数据",
        content: "将删除本机对局统计、训练记录、错题本、宠物存档、历史最高分和设置，且无法恢复。确认继续吗？",
        confirmColor: "#dc2626",
      });

      if (!result.confirm) {
        return;
      }

      clearProductData();
      Taro.showToast({ title: "本地数据已清除", icon: "success" });
      Taro.reLaunch({ url: "/pages/index/index" });
    } catch {
      Taro.showToast({ title: "清除失败，请稍后重试", icon: "none" });
    }
  };

  return (
    <View className="settings-page">
      <View className="settings-hero">
        <Text className="settings-eyebrow">Settings & Help</Text>
        <Text className="settings-title">交付就绪面板</Text>
        <Text className="settings-copy">
          集中查看本地数据边界、体验开关、帮助说明和重置入口。
        </Text>
      </View>

      <View className="settings-card">
        <Text className="card-title">当前概览</Text>
        <View className="stat-grid">
          <View className="stat-item">
            <Text className="stat-value">{dashboard.totalSessions}</Text>
            <Text className="stat-label">训练记录</Text>
          </View>
          <View className="stat-item">
            <Text className="stat-value">{dashboard.todaySessions}</Text>
            <Text className="stat-label">今日训练</Text>
          </View>
          <View className="stat-item">
            <Text className="stat-value">{dashboard.streakDays}</Text>
            <Text className="stat-label">连续天数</Text>
          </View>
          <View className="stat-item">
            <Text className="stat-value">{petCount}</Text>
            <Text className="stat-label">宠物存档</Text>
          </View>
        </View>
      </View>

      <View className="settings-card">
        <Text className="card-title">体验设置</Text>
        <View className="setting-row">
          <View>
            <Text className="setting-title">音效反馈</Text>
            <Text className="setting-desc">控制点击、答题结果和训练完成提示音。</Text>
          </View>
          <Switch checked={settings.soundEnabled} onChange={() => handleToggle("soundEnabled")} color="#4f46e5" />
        </View>
        <View className="setting-row">
          <View>
            <Text className="setting-title">背景音乐</Text>
            <Text className="setting-desc">首页、训练准备和闯关入口各有配乐，答题时自动停止。</Text>
          </View>
          <Switch checked={settings.musicEnabled} onChange={() => handleToggle("musicEnabled")} color="#4f46e5" />
        </View>
        <View className="setting-row">
          <View>
            <Text className="setting-title">震动反馈</Text>
            <Text className="setting-desc">用于答题正确、错误和关键结算时的轻触反馈。</Text>
          </View>
          <Switch
            checked={settings.vibrationEnabled}
            onChange={() => handleToggle("vibrationEnabled")}
            color="#4f46e5"
          />
        </View>
        <View className="setting-row">
          <View>
            <Text className="setting-title">减少动效</Text>
            <Text className="setting-desc">在低性能设备或长时间训练时降低动画负担。</Text>
          </View>
          <Switch checked={settings.reducedMotion} onChange={() => handleToggle("reducedMotion")} color="#4f46e5" />
        </View>
      </View>

      <View className="settings-card">
        <Text className="card-title">数据与隐私</Text>
        <Text className="paragraph">
          {process.env.TARO_ENV === "h5"
            ? "网页训练记录与对局统计仅保存在本浏览器。"
            : "训练记录、宠物数据和设置先保存在本机。小程序启用后端备份后，还会按账号同步正式单项游戏的对局编号、游戏、开始及结束时间和结果，用于统计完成与复玩情况。统计不含答案和宠物图片。"}
        </Text>
        <Text className="paragraph">
          清除本地数据不会自动删除后端备份；如果后端已有快照，后续进入应用时可能恢复已备份的进度。
        </Text>
        <View className={`privacy-badge ${cloudMeta.cloudEnabled ? "privacy-badge-accepted" : ""}`}>
          <Text className="privacy-badge-text">{getCloudSyncStatusText(cloudMeta)}</Text>
        </View>
        {process.env.TARO_ENV === "weapp" ? (
          <View>
            <Text className="paragraph">微信账号 · {cloudMeta.openid ? "已关联" : "尚未关联"}</Text>
            <Text className="paragraph">对局统计 · 待上报 {stats.pending} 局</Text>
            <Text className="paragraph">最近上报 · {stats.result}</Text>
            <View className="primary-action" onClick={() => handleReconnect()}>
              <Text className="primary-action-text">{connecting ? "正在同步…" : "重新连接并同步"}</Text>
            </View>
            <View className="diagnostics">
              <Text className="paragraph">连接诊断 · 1.0.4</Text>
              <Text className="paragraph">{target}</Text>
              <Text className="paragraph">重新登录并同步。仅在有更新时写入备份，仅上报真实待传对局。</Text>
              {(Object.keys(checks) as (keyof typeof checks)[]).map((key) => (
                <View key={key} className="diagnostic-row">
                  <Text>{checks[key]}</Text>
                  <Text className="diagnostic-result">{results[key] || "待检测"}</Text>
                </View>
              ))}
              <View className="primary-action" onClick={() => handleReconnect(true)}>
                <Text className="primary-action-text">{connecting ? "请稍候…" : "逐项检测并同步"}</Text>
              </View>
            </View>
          </View>
        ) : null}
        <View className={`privacy-badge ${settings.privacyAccepted ? "privacy-badge-accepted" : ""}`}>
          <Text className="privacy-badge-text">
            {settings.privacyAccepted ? "已确认本地数据说明" : "尚未确认本地数据说明"}
          </Text>
        </View>
        {!settings.privacyAccepted ? (
          <View className="primary-action" onClick={handleAcceptPrivacy}>
            <Text className="primary-action-text">确认并继续使用</Text>
          </View>
        ) : null}
      </View>

      <View className="settings-card">
        <Text className="card-title">帮助与提审提醒</Text>
        <Text className="bullet-line">1. 首次上线前，补齐隐私政策、用户协议、反馈入口和版本号展示。</Text>
        <Text className="bullet-line">2. 真机验收至少覆盖切后台恢复、倒计时稳定性和低性能设备动画。</Text>
        <Text className="bullet-line">3. 训练记录与宠物积分都依赖本地存储，清理小程序缓存会导致数据丢失。</Text>
      </View>

      <View className="settings-card danger-card">
        <Text className="card-title">危险操作</Text>
        <Text className="paragraph">
          清除后会删除训练记录、宠物数据、历史成绩和设置。这是当前版本唯一的数据删除入口。
        </Text>
        <View className="danger-action" onClick={handleResetData}>
          <Text className="danger-action-text">清除全部本地数据</Text>
        </View>
      </View>
    </View>
  );
}
