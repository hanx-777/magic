import { describe, expect, it } from "vitest";
import { stampLectureAudioIds } from "@/lib/audio/lecture";
import type { LectureDeck } from "@/lib/kp/types";

const deck: LectureDeck = {
  scenes: [
    {
      id: "scene-1",
      stageId: "stage-1",
      title: "第一步",
      order: 0,
      type: "slide",
      content: {
        type: "slide",
        canvas: {
          id: "slide-1",
          viewportSize: 100,
          viewportRatio: 1,
          theme: {
            backgroundColor: "#fff",
            themeColors: [],
            fontColor: "#000",
            fontName: "Arial",
          },
          elements: [],
        },
      },
      actions: [
        {
          id: "speech-1",
          type: "speech",
          text: "先确认数组有序。",
          audioUrl: "https://untrusted.example/audio.mp3",
        },
      ],
    },
  ],
};

describe("lecture audio references", () => {
  it("stamps deterministic audio IDs and removes client-supplied audio URLs", () => {
    const config = {
      providerId: "openai-tts" as const,
      modelId: "gpt-4o-mini-tts",
      voice: "alloy",
      speed: 1,
      updatedBy: null,
      updatedAt: 1,
    };
    const first = stampLectureAudioIds(
      deck,
      "student",
      "binary-search",
      2,
      config,
    );
    const second = stampLectureAudioIds(
      deck,
      "student",
      "binary-search",
      2,
      config,
    );
    const firstAction = first.scenes[0].actions?.[0];
    const secondAction = second.scenes[0].actions?.[0];
    expect(firstAction).toMatchObject({
      type: "speech",
      audioId:
        secondAction && "audioId" in secondAction
          ? secondAction.audioId
          : undefined,
    });
    expect(firstAction).not.toHaveProperty("audioUrl");
  });

  it("removes stale audio references when no server TTS configuration exists", () => {
    const stamped = stampLectureAudioIds(
      deck,
      "student",
      "binary-search",
      2,
      null,
    );
    expect(stamped.scenes[0].actions?.[0]).not.toHaveProperty("audioId");
    expect(stamped.scenes[0].actions?.[0]).not.toHaveProperty("audioUrl");
  });
});
