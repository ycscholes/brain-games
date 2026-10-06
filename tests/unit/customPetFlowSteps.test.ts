import {
  getActiveFlowStage,
  getActiveStatusText,
  getFlowProgress,
  getGenerationUnavailableCopy,
  canGenerateCustomPet,
  getStepState,
  getTerminalStatusCopy,
} from "../../src/pages/pet/components/CustomPetFlow/customPetFlowSteps";

describe("customPetFlowSteps", () => {
  test("keeps generation enabled for older status responses and blocks explicit unavailability", () => {
    expect(canGenerateCustomPet(undefined)).toBe(true);
    expect(canGenerateCustomPet(true)).toBe(true);
    expect(canGenerateCustomPet(false)).toBe(false);
  });

  test("maps known unavailability codes and hides unknown machine codes", () => {
    expect(getGenerationUnavailableCopy(false, "  暂无可用模型  ")).toBe("暂无可用模型");
    expect(getGenerationUnavailableCopy(false, "ai_not_configured")).toBe(
      "AI 图片生成服务尚未配置，暂时无法生成新宠物。已有宠物仍可使用。",
    );
    expect(getGenerationUnavailableCopy(false, "generation_limit_reached")).toBe(
      "自定义宠物生成次数已用完。",
    );
    expect(getGenerationUnavailableCopy(false, "unknown_internal_code")).toBe(
      "AI 图片生成暂不可用，请稍后再试。",
    );
    expect(getGenerationUnavailableCopy(false, "  ")).toBe("AI 图片生成暂不可用，请稍后再试。");
    expect(getGenerationUnavailableCopy(undefined, undefined)).toBe("");
  });

  test("maps local upload stages into visible flow steps", () => {
    const activeStage = getActiveFlowStage({ localStage: "processing" });

    expect(activeStage).toBe("uploading");
    expect(getActiveStatusText({ localStage: "processing" })).toBe("正在裁剪并压缩图片");
    expect(getStepState("choosing", activeStage)).toBe("done");
    expect(getStepState("uploading", activeStage)).toBe("active");
    expect(getStepState("analyzing", activeStage)).toBe("pending");
  });

  test("maps cloud task stages into progress and quota copy", () => {
    const activeStage = getActiveFlowStage({ taskStatus: "generating_variants" });

    expect(activeStage).toBe("generating_variants");
    expect(getFlowProgress(activeStage)).toBeGreaterThan(getFlowProgress("analyzing"));
    expect(
      getActiveStatusText({
        taskStatus: "generating_variants",
        isQuotaWaiting: true,
      }),
    ).toBe("图片生成额度繁忙，已排队自动重试");
  });

  test("keeps refund wording one-time while retaining terminal context", () => {
    expect(
      getTerminalStatusCopy({
        status: "failed",
        showRefundNotice: true,
      }),
    ).toBe("本次生成未完成，积分已退回");
    expect(
      getTerminalStatusCopy({
        status: "failed",
        showRefundNotice: false,
      }),
    ).toBe("本次生成已结束，可重新选择图片。");
    expect(
      getTerminalStatusCopy({
        status: "cancelled",
        showRefundNotice: false,
      }),
    ).toBe("本次生成已取消，可重新选择图片。");
  });
});
