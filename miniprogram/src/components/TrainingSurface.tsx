import { Button, Image, Text, View } from "@tarojs/components";
import Taro, { getCurrentInstance } from "@tarojs/taro";
import { useEffect, useState, type ReactNode } from "react";
import { collect } from "../domain/training/notebook";
import { readBook, saveBook, reportBookError } from "../utils/notebook";
import { getGameById, GAME_TITLE_MAP } from "../config/gameCatalog";
import type { TrainingGameId } from "../domain/training/types";
import type { ReviewEntry } from "../domain/training/review";
import { goBackToGameStart } from "../utils/gameRoute";
import "./TrainingSurface.scss";

interface StartProps {
  gameId: TrainingGameId;
  subtitle: string;
  best?: number | string;
  onStart: () => void;
  disabled?: boolean;
  action?: string;
  actionDetail?: string;
  children: ReactNode;
}

export function TrainingStart({
  gameId,
  subtitle,
  best,
  onStart,
  disabled,
  action,
  actionDetail,
  children,
}: StartProps) {
  const game = getGameById(gameId);
  const label = disabled ? "正在加载宠物图片…" : (action ?? "开始训练");
  const detail = disabled ? undefined : actionDetail;
  return (
    <View className={`training-sheet training-start story-${gameId}`}>
      <View className="training-cover">
        <View className="start-heading">
          <View>
            <View className="start-meta">
              <Text className="training-tag">{game?.skill}</Text>
              <Text className="training-time">{game?.duration}</Text>
            </View>
            <Text className="training-title">{game?.title ?? GAME_TITLE_MAP[gameId]}</Text>
          </View>
          <View
            className={
              gameId === "game-gauntlet" ? "art-cup story-trophy" : `art-icons toy-${gameId}`
            }
          />
        </View>
        <Text className="training-lead">{subtitle}</Text>
        {best != null && <Text className="training-best">当前设置最高分　{best}</Text>}
      </View>
      {process.env.TARO_ENV === "h5" ? (
        <View className="training-options">{children}</View>
      ) : (
        children
      )}
      <View className="training-dock">
        <Button
          className="training-primary start-action"
          hoverClass="start-pressed"
          disabled={disabled}
          ariaLabel={detail ? `${label}，${detail}` : label}
          onClick={disabled ? undefined : onStart}
        >
          {!disabled && <View className="start-play-icon" />}
          <Text className="start-label">{label}</Text>
          {detail && <Text className="start-detail">{detail}</Text>}
        </Button>
      </View>
    </View>
  );
}

function Mistakes({ entries }: { entries: ReviewEntry[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View className="training-box">
      <View className="training-line training-toggle" onClick={() => setOpen(!open)}>
        <Text className="training-heading">
          错题复盘 · {entries.length === 20 ? "最近 " : ""}
          {entries.length} 条
        </Text>
        <Text className="training-link">{open ? "收起 −" : "展开 ＋"}</Text>
      </View>
      {open &&
        entries.map((entry, i) => (
          <View className="training-error" key={i}>
            <Text className="training-heading">{entry.prompt}</Text>
            <ReviewShapes entry={entry} />
            <Text className="training-wrong">你的答案　{entry.given}</Text>
            {entry.givenImage && (
              <Image className="training-review-image" src={entry.givenImage} mode="aspectFit" />
            )}
            <Text className="training-right">正确答案　{entry.expected}</Text>
            {entry.expectedImage && (
              <Image className="training-review-image" src={entry.expectedImage} mode="aspectFit" />
            )}
            {entry.note && <Text className="training-note">{entry.note}</Text>}
          </View>
        ))}
    </View>
  );
}

interface ResultProps {
  gameId: TrainingGameId;
  score: number;
  points: number;
  record?: boolean;
  details: string[];
  mistakes?: ReviewEntry[];
  restartLabel?: string;
  onReplay?: () => void;
  onRestart: () => void;
  onBack?: () => void;
  onHome?: () => void;
  children?: ReactNode;
}

export function TrainingResult({
  gameId,
  score,
  points,
  record,
  details,
  mistakes,
  restartLabel,
  onReplay,
  onRestart,
  onBack,
  onHome,
  children,
}: ResultProps) {
  const [runId] = useState(() => getCurrentInstance().router?.params?.runId);
  useEffect(() => {
    if (!runId || !mistakes?.length) return;
    try {
      const old = readBook();
      const next = collect(old, gameId, runId, mistakes);
      if (old !== next) saveBook(next);
    } catch {
      reportBookError();
    }
  }, [gameId, runId, mistakes]);
  const gauntlet = gameId === "game-gauntlet";
  return (
    <View className={`training-sheet training-result story-${gameId}`}>
      <View className="training-cover">
        <View className="training-line">
          <Text className="training-tag">{record ? "刷新最高分" : "训练完成"}</Text>
          <Text className="training-time">{GAME_TITLE_MAP[gameId]}</Text>
        </View>
        <View className="training-line training-totals">
          <View>
            <Text className="training-score">{score}</Text>
            <Text className="training-unit">{gauntlet ? "完成关数" : "本局得分"}</Text>
          </View>
          <View>
            <Text className="training-score training-points">+{points}</Text>
            <Text className="training-unit">宠物积分</Text>
          </View>
        </View>
      </View>
      <View className="training-box">
        {details.map((line, i) => (
          <Text key={i} className="training-detail">
            {line}
          </Text>
        ))}
      </View>
      {!!mistakes?.length && <Mistakes entries={mistakes} />}
      {!!mistakes?.length && (
        <View
          className="training-box training-line"
          onClick={() =>
            void Taro.navigateTo({ url: "/pages/training-records/index?book=" + gameId })
          }
        >
          <Text className="training-heading">错题本</Text>
          <Text className="training-link">针对性重练 ›</Text>
        </View>
      )}
      <View className="training-primary" onClick={onRestart}>
        <Text>{restartLabel ?? (gauntlet ? "再闯一次" : "再来一局")}</Text>
      </View>
      <View className="training-line training-links">
        {onReplay && (
          <Text className="training-link" onClick={onReplay}>
            重玩本关
          </Text>
        )}
        {!gauntlet && (
          <Text
            className="training-link"
            onClick={onBack ?? (() => void goBackToGameStart(gameId))}
          >
            返回设置
          </Text>
        )}
        <Text
          className="training-link"
          onClick={onHome ?? (() => void Taro.reLaunch({ url: "/pages/index/index" }))}
        >
          返回首页
        </Text>
      </View>
      {children}
    </View>
  );
}

export function ReviewShapes({ entry }: { entry: ReviewEntry }) {
  return (
    <>
      {" "}
      {entry.shapes && (
        <View className="training-shapes">
          {entry.shapes.map((cells, index) => (
            <View key={index}>
              <View className="training-mini">
                {Array.from({ length: 16 }, (_, n) => (
                  <View
                    key={n}
                    className={
                      cells.some(([r, c]) => r * 4 + c === n) ? "training-filled" : "training-empty"
                    }
                  />
                ))}
              </View>
              <Text>{index ? String.fromCharCode(64 + index) : "目标"}</Text>
            </View>
          ))}
        </View>
      )}
    </>
  );
}
