import { useCallback, useEffect, useMemo, useState } from "react";
import { Image, Input, Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import {
  adoptCustomPet,
  cancelCustomPet,
  chooseAndSubmitCustomPet,
  CUSTOM_PET_UPLOAD_CANCELLED_MESSAGE,
  getCustomPetStatus,
  rerollCustomPet,
  resolveCustomPetSpriteUrls,
} from "../../../../services/custom-pet/customPetService";
import type {
  CustomPetMoodUrls,
  CustomPetTask,
  CustomPetUploadStage,
} from "../../../../services/custom-pet/types";
import type { PetSpriteMood } from "../../../../domain/pet/sprite";
import {
  CUSTOM_PET_FLOW_STEPS,
  getActiveFlowStage,
  getActiveStatusText,
  getGenerationUnavailableCopy,
  getFlowProgress,
  canGenerateCustomPet,
  getStepState,
  getTerminalStatusCopy,
} from "./customPetFlowSteps";
import "./index.scss";

const POLL_MS = 4000;
const REFUND_NOTICE_SEEN_KEY = "custom_pet_refund_notice_seen_v1";
const MOODS: Array<{ id: PetSpriteMood; label: string }> = [
  { id: "idle", label: "日常" },
  { id: "feed", label: "进食" },
  { id: "cuddle", label: "互动" },
  { id: "hungry", label: "饥饿" },
];

interface CustomPetFlowProps {
  onClose: () => void;
  onAdopted: () => void;
}

export default function CustomPetFlow({ onClose, onAdopted }: CustomPetFlowProps) {
  const [task, setTask] = useState<CustomPetTask | null>(null);
  const [urls, setUrls] = useState<CustomPetMoodUrls>({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [localStage, setLocalStage] = useState<CustomPetUploadStage | null>(null);
  const [generationCount, setGenerationCount] = useState(0);
  const [maxGenerations, setMaxGenerations] = useState(10);
  const [generationAvailable, setGenerationAvailable] = useState(true);
  const [generationUnavailableCopy, setGenerationUnavailableCopy] = useState("");
  const [showRefundNotice, setShowRefundNotice] = useState(false);
  const isPreview = task?.status === "preview_ready";
  const isQuotaWaiting = task?.errorCategory === "quota" && task.status !== "failed";

  const readSeenRefundNotices = useCallback((): Record<string, boolean> => {
    try {
      const raw = Taro.getStorageSync(REFUND_NOTICE_SEEN_KEY);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  }, []);

  const writeSeenRefundNotices = useCallback((value: Record<string, boolean>) => {
    try {
      Taro.setStorageSync(REFUND_NOTICE_SEEN_KEY, JSON.stringify(value));
    } catch {
      // A storage failure should not block retrying custom pet generation.
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const status = await getCustomPetStatus();
      setTask(status.task);
      setGenerationCount(Number(status.generationCount || 0));
      setMaxGenerations(Number(status.maxGenerations || 10));
      setGenerationAvailable(canGenerateCustomPet(status.generationAvailable));
      setGenerationUnavailableCopy(
        getGenerationUnavailableCopy(status.generationAvailable, status.unavailableReason),
      );
      if (status.task?.status === "preview_ready") {
        setUrls(await resolveCustomPetSpriteUrls(status.task.jobId));
      }
    } catch {
      // A temporary status refresh error is retried by the poller.
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (
      !task ||
      ["preview_ready", "adopted", "cancelled", "failed", "deleted"].includes(task.status)
    ) {
      return undefined;
    }
    const timer = setInterval(() => {
      void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh, task]);

  useEffect(() => {
    if (!task || (task.status !== "failed" && task.status !== "cancelled")) {
      setShowRefundNotice(false);
      return;
    }
    const seen = readSeenRefundNotices();
    if (seen[task.jobId]) {
      setShowRefundNotice(false);
      return;
    }
    setShowRefundNotice(true);
    writeSeenRefundNotices({
      ...seen,
      [task.jobId]: true,
    });
  }, [readSeenRefundNotices, task, writeSeenRefundNotices]);

  const activeStage = useMemo(
    () =>
      getActiveFlowStage({
        localStage,
        taskStatus: task?.status || null,
      }),
    [localStage, task?.status],
  );
  const progress = useMemo(() => getFlowProgress(activeStage), [activeStage]);

  const activeStatusText = getActiveStatusText({
    localStage,
    taskStatus: task?.status || null,
    isQuotaWaiting,
  });
  const activeStatusCopy = localStage
    ? "请保持本页打开，提交完成后云端会继续生成。"
    : isQuotaWaiting
      ? "可以离开本页，额度恢复后云端会继续生成。"
      : "可以离开本页，生成会在云端继续。";
  const terminalStatusCopy =
    task?.status === "failed" || task?.status === "cancelled"
      ? getTerminalStatusCopy({
          status: task.status,
          showRefundNotice,
        })
      : "";

  const handleSubmit = useCallback(async () => {
    if (!canGenerateCustomPet(generationAvailable)) return;
    setBusy(true);
    setLocalStage("syncing");
    try {
      setTask(
        await chooseAndSubmitCustomPet({
          onStage: setLocalStage,
        }),
      );
    } catch (error) {
      if (error instanceof Error && error.message === CUSTOM_PET_UPLOAD_CANCELLED_MESSAGE) {
        return;
      }
      Taro.showToast({
        title: error instanceof Error ? error.message : "提交失败",
        icon: "none",
      });
    } finally {
      setLocalStage(null);
      setBusy(false);
    }
  }, [generationAvailable]);

  const handleReroll = useCallback(async () => {
    if (!task || !canGenerateCustomPet(generationAvailable)) return;
    setBusy(true);
    try {
      setUrls({});
      setTask(await rerollCustomPet(task.jobId));
    } catch (error) {
      Taro.showToast({
        title: error instanceof Error ? error.message : "重做失败",
        icon: "none",
      });
    } finally {
      setBusy(false);
    }
  }, [generationAvailable, task]);

  const handleAdopt = useCallback(async () => {
    if (!task || !name.trim()) {
      Taro.showToast({ title: "请给宠物起个名字", icon: "none" });
      return;
    }
    setBusy(true);
    try {
      await adoptCustomPet(task.jobId, name.trim());
      Taro.showToast({ title: "自定义宠物已加入小院", icon: "success" });
      onAdopted();
    } catch (error) {
      Taro.showToast({
        title: error instanceof Error ? error.message : "领养失败",
        icon: "none",
      });
    } finally {
      setBusy(false);
    }
  }, [name, onAdopted, task]);

  const handleCancel = useCallback(async () => {
    if (!task) {
      onClose();
      return;
    }
    const confirmed = await Taro.showModal({
      title: "放弃本次生成？",
      content: "300 积分会退回；之后仍可重新上传图片生成。",
      confirmText: "确认放弃",
    });
    if (!confirmed.confirm) return;
    setBusy(true);
    try {
      await cancelCustomPet(task.jobId);
      onClose();
    } catch (error) {
      Taro.showToast({
        title: error instanceof Error ? error.message : "操作失败",
        icon: "none",
      });
    } finally {
      setBusy(false);
    }
  }, [onClose, task]);

  return (
    <View className="dialog-layer custom-pet-layer">
      <View className="dialog-backdrop" onClick={onClose} />
      <View className="game-dialog custom-pet-dialog">
        <View className="dialog-header">
          <View>
            <Text className="dialog-title">AI 自定义宠物</Text>
            <Text className="dialog-subtitle">上传一张单只宠物图片 · 300 积分</Text>
          </View>
          <View className="dialog-close" onClick={onClose}>
            <Text className="dialog-close-text">×</Text>
          </View>
        </View>

        {!task && busy ? (
          <View className="custom-pet-progress">
            <Text className="custom-pet-status">{activeStatusText}</Text>
            <View className="custom-pet-progress-track">
              <View className="custom-pet-progress-fill" style={{ width: `${progress}%` }} />
            </View>
            <View className="custom-pet-steps">
              {CUSTOM_PET_FLOW_STEPS.map((step) => (
                <View
                  className={`custom-pet-step custom-pet-step-${getStepState(step.id, activeStage)}`}
                  key={step.id}
                >
                  <Text className="custom-pet-step-dot" />
                  <Text className="custom-pet-step-label">{step.label}</Text>
                </View>
              ))}
            </View>
            <Text className="custom-pet-copy">{activeStatusCopy}</Text>
          </View>
        ) : !task ? (
          <View className="custom-pet-intro">
            {generationUnavailableCopy ? (
              <Text className="custom-pet-copy">{generationUnavailableCopy}</Text>
            ) : null}
            <Text className="custom-pet-copy">
              最多可成功生成 {maxGenerations} 次，已用 {generationCount}{" "}
              次。原图与结果仅本人可在应用内访问。
            </Text>
            <View
              className={`stage-button confirm-button ${busy || !generationAvailable ? "button-disabled" : ""}`}
              onClick={busy || !generationAvailable ? undefined : handleSubmit}
            >
              <Text className="stage-button-text">
                {busy ? "正在上传" : generationAvailable ? "选择图片并生成" : "暂不可生成"}
              </Text>
            </View>
          </View>
        ) : isPreview ? (
          <View className="custom-pet-preview">
            <View className="custom-pet-grid">
              {MOODS.map((mood) => (
                <View className="custom-pet-tile" key={mood.id}>
                  {(() => {
                    const imageUrl = urls[mood.id];
                    return imageUrl ? (
                      <Image className="custom-pet-image" src={imageUrl} mode="aspectFit" />
                    ) : (
                      <View className="custom-pet-image-placeholder" />
                    );
                  })()}
                  <Text className="custom-pet-tile-label">{mood.label}</Text>
                  <Text className="custom-pet-ai-label">AI 生成</Text>
                </View>
              ))}
            </View>
            <Input
              className="name-input"
              placeholder="给新伙伴起个名字"
              value={name}
              maxlength={10}
              onInput={(event) => setName(event.detail.value)}
            />
            {generationUnavailableCopy ? (
              <Text className="custom-pet-copy">{generationUnavailableCopy}</Text>
            ) : null}
            <View className="custom-pet-actions">
              <View
                className={`stage-button custom-pet-secondary ${busy || !generationAvailable ? "button-disabled" : ""}`}
                onClick={busy || !generationAvailable ? undefined : handleReroll}
              >
                <Text className="stage-button-text">
                  {generationAvailable ? "重新生成" : "暂不可重新生成"}
                </Text>
              </View>
              <View
                className={`stage-button confirm-button ${busy ? "button-disabled" : ""}`}
                onClick={handleAdopt}
              >
                <Text className="stage-button-text">确认领养</Text>
              </View>
            </View>
            <View className="custom-pet-cancel" onClick={handleCancel}>
              <Text>放弃结果并退回积分</Text>
            </View>
          </View>
        ) : task.status === "adopted" ? (
          <View className="custom-pet-progress">
            <Text className="custom-pet-status">你的 AI 宠物已经加入小院</Text>
            <View className="stage-button custom-pet-secondary" onClick={onClose}>
              <Text className="stage-button-text">关闭</Text>
            </View>
          </View>
        ) : task.status === "failed" || task.status === "cancelled" ? (
          <View className="custom-pet-progress">
            <Text className="custom-pet-status">{terminalStatusCopy}</Text>
            {generationUnavailableCopy ? (
              <Text className="custom-pet-copy">{generationUnavailableCopy}</Text>
            ) : null}
            <View
              className={`stage-button custom-pet-secondary ${!generationAvailable ? "button-disabled" : ""}`}
              onClick={generationAvailable ? handleSubmit : undefined}
            >
              <Text className="stage-button-text">
                {generationAvailable ? "重新选择图片" : "暂不可重新生成"}
              </Text>
            </View>
          </View>
        ) : (
          <View className="custom-pet-progress">
            <Text className="custom-pet-status">{activeStatusText}</Text>
            <View className="custom-pet-progress-track">
              <View className="custom-pet-progress-fill" style={{ width: `${progress}%` }} />
            </View>
            <View className="custom-pet-steps">
              {CUSTOM_PET_FLOW_STEPS.map((step) => (
                <View
                  className={`custom-pet-step custom-pet-step-${getStepState(step.id, activeStage)}`}
                  key={step.id}
                >
                  <Text className="custom-pet-step-dot" />
                  <Text className="custom-pet-step-label">{step.label}</Text>
                </View>
              ))}
            </View>
            <Text className="custom-pet-copy">{activeStatusCopy}</Text>
            <View className="custom-pet-cancel" onClick={handleCancel}>
              <Text>取消并退回积分</Text>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}
