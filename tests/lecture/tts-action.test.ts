import { describe, expect, it, vi } from "vitest";
import {
  LectureActionEngine,
  type LectureActionHost,
} from "@/lib/lecture/action-engine";

function makeHost(): LectureActionHost & {
  playSpeech: ReturnType<typeof vi.fn>;
} {
  return {
    setSpotlight: vi.fn(),
    setLaser: vi.fn(),
    setCaption: vi.fn(),
    updateWhiteboardElements: vi.fn(),
    setWhiteboardOpen: vi.fn(),
    playSpeech: vi.fn().mockResolvedValue(undefined),
  };
}

describe("LectureActionEngine speech playback", () => {
  it("shows the caption and waits for generated audio", async () => {
    const host = makeHost();
    const engine = new LectureActionEngine(host);

    await engine.execute({
      id: "speech-1",
      type: "speech",
      text: "先确认数组已经有序。",
      audioId: "audio-1",
    });

    expect(host.setCaption).toHaveBeenCalledWith("先确认数组已经有序。");
    expect(host.playSpeech).toHaveBeenCalledWith("audio-1", undefined);
  });

  it("falls back to the deterministic caption duration when audio is absent", async () => {
    const host = makeHost();
    host.playSpeech.mockRejectedValue(new Error("audio unavailable"));
    const engine = new LectureActionEngine(host);

    await expect(
      engine.execute({
        id: "speech-1",
        type: "speech",
        text: "没有音频时仍然继续。",
      }),
    ).resolves.toBeUndefined();
  });
});
