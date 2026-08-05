import { describe, expect, it } from "vitest";
import {
  buildTeachTaskUrl,
  emptyTeachWorkspaceState,
  initialTeachTopicValue,
  taxonomyPublishValidationMessage,
} from "@/app/teach/client";
import {
  selectRecentKnowledgePointsForDashboard,
  teachWorkspaceKey,
} from "@/app/teach/page";
import type { KnowledgePoint } from "@/lib/kp/types";

const draft = {
  id: "two-stack-queue",
  title: "两个栈实现队列",
} as KnowledgePoint;

describe("TeachWorkspace initial topic", () => {
  it("starts blank for ordinary authoring", () => {
    expect(initialTeachTopicValue()).toBe("");
  });

  it("prefills only from requests or existing drafts", () => {
    expect(initialTeachTopicValue("学生点播")).toBe("学生点播");
    expect(initialTeachTopicValue(undefined, "已有草稿")).toBe("已有草稿");
  });

  it("builds a stable workspace key from the active route context", () => {
    expect(
      teachWorkspaceKey({
        taskId: "task-1",
        editId: "kp-1",
        requestId: "req-1",
      }),
    ).toBe("task:task-1:req:req-1");
    expect(teachWorkspaceKey({ editId: "kp-1", requestId: "req-1" })).toBe(
      "edit:kp-1",
    );
    expect(teachWorkspaceKey({ requestId: "req-1" })).toBe("request:req-1");
    expect(teachWorkspaceKey({})).toBe("new");
  });

  it("filters archived recent content before applying the dashboard limit", () => {
    const rows = [
      { id: "a0", title: "归档 0", status: "archived", updatedAt: 10 },
      { id: "a1", title: "归档 1", status: "archived", updatedAt: 9 },
      { id: "a2", title: "归档 2", status: "archived", updatedAt: 8 },
      { id: "a3", title: "归档 3", status: "archived", updatedAt: 7 },
      { id: "a4", title: "归档 4", status: "archived", updatedAt: 6 },
      { id: "live-1", title: "可编辑", status: "published", updatedAt: 5 },
      { id: "live-2", title: "草稿", status: "draft", updatedAt: 4 },
    ] as const;

    expect(
      selectRecentKnowledgePointsForDashboard(rows, 5).map((row) => row.id),
    ).toEqual(["live-1", "live-2"]);
  });

  it("preserves the point-request id when building a task resume URL", () => {
    expect(buildTeachTaskUrl("task-1")).toBe("/teach?taskId=task-1");
    expect(buildTeachTaskUrl("task-1", "req-1")).toBe(
      "/teach?requestId=req-1&taskId=task-1",
    );
  });

  it("describes the fully blank new-workspace state used by reset actions", () => {
    expect(emptyTeachWorkspaceState()).toEqual({
      phase: "input",
      topic: "",
      module: "",
      error: null,
      note: null,
      draft: null,
      version: undefined,
      genStage: null,
      taskId: null,
    });
  });

  it("does not leak an edited draft into the blank reset state", () => {
    expect(
      emptyTeachWorkspaceState({
        topic: "旧主题",
        draft,
        version: 3,
        taskId: "task-1",
      }),
    ).toEqual(emptyTeachWorkspaceState());
  });

  it("blocks first publish until taxonomy mappings are complete but lets old edits stay gradual", () => {
    const unmapped = {
      ...draft,
      schemaVersion: 1,
      module: "栈与队列",
      difficulty: 2,
      prerequisites: [],
      status: "draft",
      studentLecture: { scenes: [] },
      teacherLecture: { scenes: [] },
      explanation: [{ kind: "prose", id: "b1", markdown: "正文" }],
      conceptCheck: [],
      exercise: {
        type: "code",
        language: "python",
        description: "描述",
        starterCode: "pass",
        testCases: [{ id: "c1", input: "1", expected: "1" }],
        hints: [],
        solution: "pass",
      },
      teacherNotes: { misconceptions: [], suggestions: [] },
    } as KnowledgePoint;

    expect(taxonomyPublishValidationMessage(unmapped)).toMatch(
      /知识体系未完整映射/,
    );
    expect(taxonomyPublishValidationMessage(unmapped, 2)).toBeNull();
  });

  it("warns on re-edit when a teacher has started but not completed taxonomy mapping", () => {
    const partial = {
      ...draft,
      schemaVersion: 1,
      module: "栈与队列",
      difficulty: 2,
      prerequisites: [],
      conceptIds: ["two-stack-queue"],
      status: "draft",
      studentLecture: { scenes: [] },
      teacherLecture: { scenes: [] },
      explanation: [{ kind: "prose", id: "b1", markdown: "正文" }],
      conceptCheck: [],
      exercise: {
        type: "code",
        language: "python",
        description: "描述",
        starterCode: "pass",
        testCases: [{ id: "c1", input: "1", expected: "1" }],
        hints: [],
        solution: "pass",
      },
      teacherNotes: { misconceptions: [], suggestions: [] },
    } as KnowledgePoint;

    expect(taxonomyPublishValidationMessage(partial, 2)).toMatch(
      /知识体系未完整映射/,
    );
  });
});
