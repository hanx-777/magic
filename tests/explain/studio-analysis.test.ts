import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

const callLLM = vi.hoisted(() => vi.fn());
const resolveModel = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/llm", () => ({ callLLM }));
vi.mock("@/lib/server/resolve-model", () => ({
  resolveModel,
}));

let tmpDir: string;

beforeEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "magic-studio-analysis-"));
  process.env.MAGIC_DB_PATH = path.join(tmpDir, "test.db");
  process.env.MAGIC_CONTENT_DIR = path.join(tmpDir, "content");
  fs.mkdirSync(process.env.MAGIC_CONTENT_DIR);
  callLLM.mockReset();
  resolveModel.mockReset();
  resolveModel.mockResolvedValue({
    model: {},
    modelString: "stub:stub",
    modelInfo: { capabilities: { vision: true } },
  });
});

afterEach(async () => {
  const { closeDb } = await import("@/lib/db");
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.MAGIC_DB_PATH;
  delete process.env.MAGIC_CONTENT_DIR;
});

async function seedSession() {
  const students = await import("@/lib/students/store");
  students.upsertRoster([{ studentNo: "001", displayName: "张三" }]);
  const student = students.findStudentByNumber("001")!;
  const store = await import("@/lib/explain/studio-store");
  return {
    student,
    session: store.createStudioSession({
      studentId: student.id,
      question: "为什么 IPv4 子网 /26 可以容纳 62 台主机？",
    }),
  };
}

function calculationPlan() {
  return {
    schemaVersion: 1,
    problemKind: "calculation",
    title: "IPv4 子网主机数",
    normalizedQuestion: "解释 /26 子网可用主机数量。",
    missingInformation: [],
    concepts: ["CIDR", "网络地址", "广播地址"],
    hints: ["先求主机位数", "计算地址总数", "排除两个保留地址"],
    relatedKpIds: ["subnetting", "invented"],
    confidence: "high",
    offTopic: false,
    steps: [
      {
        id: "explain",
        type: "explanation",
        title: "主机位",
        markdown: "/26 表示前 26 位是网络位。",
      },
      {
        id: "check",
        type: "checkpoint",
        title: "自己算一下",
        prompt: "主机位有多少位？",
      },
      {
        id: "review",
        type: "review",
        title: "回顾",
        prompts: ["为什么要排除两个地址？"],
      },
    ],
  };
}

describe("runStudioAnalysis", () => {
  it("stores a validated dynamic workflow and filters invented knowledge-point ids", async () => {
    const { session } = await seedSession();
    const kp = await import("@/lib/kp/store");
    const { makeKp } = await import("../helpers/make-kp");
    await kp.createKnowledgePoint(makeKp("subnetting"), "published");
    callLLM.mockResolvedValue({ text: JSON.stringify(calculationPlan()) });

    const { runStudioAnalysis } = await import("@/lib/explain/studio-analysis");
    await runStudioAnalysis({ requestId: session.id, modelParams: {} });

    const store = await import("@/lib/explain/studio-store");
    const restored = store.getStudioSession(session.id)!;
    expect(restored.studioStatus).toBe("ready");
    expect(restored.problemKind).toBe("calculation");
    expect(restored.artifacts.plan).toMatchObject({
      relatedKpIds: ["subnetting"],
    });
    const legacyStore = await import("@/lib/explain/store");
    expect(legacyStore.getExplainRequest(session.id)).toMatchObject({
      topics: ["CIDR", "网络地址", "广播地址"],
      relatedKpIds: ["subnetting"],
      offTopic: false,
    });
  });

  it("falls back to a safe minimal workflow when the agent returns unsafe content", async () => {
    const { session } = await seedSession();
    const plan = calculationPlan();
    plan.steps.push({
      id: "unsafe",
      type: "generatedHtml",
      title: "网页",
    } as never);
    callLLM.mockResolvedValueOnce({ text: JSON.stringify(plan) });

    const { runStudioAnalysis } = await import("@/lib/explain/studio-analysis");
    const result = await runStudioAnalysis({
      requestId: session.id,
      modelParams: {},
    });

    const store = await import("@/lib/explain/studio-store");
    expect(store.getStudioSession(session.id)?.studioStatus).toBe("ready");
    expect(result.steps.map((step) => step.type)).toEqual([
      "explanation",
      "checkpoint",
      "review",
    ]);
    expect(JSON.stringify(result)).not.toContain("generatedHtml");
  });

  it("falls back instead of exposing final answers in the initial plan", async () => {
    const { session } = await seedSession();
    const plan = calculationPlan();
    plan.steps[0] = {
      id: "explain",
      type: "explanation",
      title: "结论",
      markdown: "最终答案为 62 台主机。",
    };
    callLLM.mockResolvedValueOnce({ text: JSON.stringify(plan) });

    const { runStudioAnalysis } = await import("@/lib/explain/studio-analysis");
    const result = await runStudioAnalysis({
      requestId: session.id,
      modelParams: {},
    });

    expect(JSON.stringify(result)).not.toContain("最终答案为 62 台主机");
    expect(result.confidence).toBe("low");
  });

  it("uses a multimodal message for an attachment and fails clearly without vision capability", async () => {
    const students = await import("@/lib/students/store");
    students.upsertRoster([{ studentNo: "002", displayName: "李四" }]);
    const student = students.findStudentByNumber("002")!;
    const attachments = await import("@/lib/explain/attachments");
    const attachment = await attachments.saveExplainAttachment({
      studentId: student.id,
      mimeType: "image/png",
      bytes: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    const store = await import("@/lib/explain/studio-store");
    const session = store.createStudioSession({
      studentId: student.id,
      question: "请分析截图里的题目",
      attachmentId: attachment.id,
    });
    callLLM.mockResolvedValue({ text: JSON.stringify(calculationPlan()) });

    const { runStudioAnalysis } = await import("@/lib/explain/studio-analysis");
    await runStudioAnalysis({ requestId: session.id, modelParams: {} });
    expect(callLLM.mock.calls[0][0]).toMatchObject({
      messages: [
        {
          role: "user",
          content: expect.arrayContaining([
            expect.objectContaining({ type: "image" }),
          ]),
        },
      ],
    });

    const noVision = store.createStudioSession({
      studentId: student.id,
      question: "另一道截图题",
      attachmentId: attachment.id,
    });
    store.saveStudioArtifact(noVision.id, "intake", {
      supplements: ["图中节点 A 到 B 的带宽是 100Mbps"],
    });
    resolveModel.mockResolvedValueOnce({
      model: {},
      modelString: "text:text",
      modelInfo: { capabilities: { vision: false } },
    });
    await expect(
      runStudioAnalysis({ requestId: noVision.id, modelParams: {} }),
    ).rejects.toThrow(/视觉/);
    expect(store.getStudioSession(noVision.id)?.artifacts.intake).toMatchObject(
      {
        errorCode: "VISION_MODEL_REQUIRED",
        supplements: ["图中节点 A 到 B 的带宽是 100Mbps"],
      },
    );
  });

  it("does not let an older analysis generation overwrite a newer request", async () => {
    const { session } = await seedSession();
    const store = await import("@/lib/explain/studio-store");
    const firstGeneration = store.beginStudioAnalysis(session.id);
    let releaseFirst!: (value: { text: string }) => void;
    callLLM.mockImplementationOnce(
      () =>
        new Promise<{ text: string }>((resolve) => (releaseFirst = resolve)),
    );
    const { runStudioAnalysis } = await import("@/lib/explain/studio-analysis");
    const first = runStudioAnalysis({
      requestId: session.id,
      generation: firstGeneration,
      modelParams: {},
    });
    await vi.waitFor(() => expect(callLLM).toHaveBeenCalledTimes(1));

    const secondGeneration = store.beginStudioAnalysis(session.id);
    releaseFirst({ text: JSON.stringify(calculationPlan()) });
    await first;

    expect(store.getStudioSession(session.id)).toMatchObject({
      studioStatus: "pending",
      analysisGeneration: secondGeneration,
      artifacts: {},
    });

    callLLM.mockResolvedValueOnce({ text: JSON.stringify(calculationPlan()) });
    await runStudioAnalysis({
      requestId: session.id,
      generation: secondGeneration,
      modelParams: {},
    });
    expect(store.getStudioSession(session.id)?.studioStatus).toBe("ready");
  });
});
