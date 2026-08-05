import { afterEach, describe, expect, it, vi } from "vitest";
import { generateTTS } from "@/lib/audio/tts-providers";

describe("TTS provider adapters", () => {
  afterEach(() => vi.restoreAllMocks());

  it("converts the OpenAI TTS response into an audio buffer", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      }),
    );

    const result = await generateTTS(
      {
        providerId: "openai-tts",
        apiKey: "server-key",
        baseUrl: "https://api.example.test/v1",
        modelId: "gpt-4o-mini-tts",
        voice: "alloy",
        speed: 1.1,
        format: "mp3",
      },
      "讲解二分查找的循环不变量",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.test/v1/audio/speech",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer server-key",
        }),
        body: expect.stringContaining("gpt-4o-mini-tts"),
      }),
    );
    expect(result.format).toBe("mp3");
    expect([...result.audio]).toEqual([1, 2, 3]);
  });

  it("fails with a useful error for a non-2xx provider response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("upstream unavailable", { status: 503 }),
    );

    await expect(
      generateTTS(
        {
          providerId: "glm-tts",
          apiKey: "server-key",
          voice: "tongtong",
        },
        "测试",
      ),
    ).rejects.toThrow(/503/);
  });

  it("allows keyless local providers when only a base URL is configured", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/wav" },
      }),
    );

    await expect(
      generateTTS(
        {
          providerId: "voxcpm-tts",
          modelId: "VoxCPM2",
          baseUrl: "http://localhost:8000/v1",
          voice: "default",
          speed: 1,
          format: "wav",
        },
        "你好",
      ),
    ).resolves.toMatchObject({ format: "wav" });
  });

  it("uses Xiaomi's chat-completions TTS contract and decodes returned audio", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { audio: { data: "AQID" } } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const result = await generateTTS(
      {
        providerId: "xiaomi-tts",
        apiKey: "mimo-key",
        modelId: "mimo-v2.5-tts",
        voice: "冰糖",
        speed: 1.1,
        format: "wav",
      },
      "请解释二分查找。",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.xiaomimimo.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "api-key": "mimo-key" }),
        body: expect.stringContaining('"model":"mimo-v2.5-tts"'),
      }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body as string) as {
      messages: Array<{ role: string; content: string }>;
      audio: { format: string; voice: string };
    };
    expect(body.messages.at(-1)).toEqual({
      role: "assistant",
      content: "请解释二分查找。",
    });
    expect(body.audio).toEqual({ format: "wav", voice: "冰糖" });
    expect(result.format).toBe("wav");
    expect([...result.audio]).toEqual([1, 2, 3]);
  });
});
