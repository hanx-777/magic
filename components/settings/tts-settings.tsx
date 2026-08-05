"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TTS_PROVIDERS } from "@/lib/audio/constants";
import type { TTSProviderId } from "@/lib/audio/types";
import { useSettingsStore } from "@/lib/store/settings";

function dataUriFormat(format: string): string {
  if (format === "wav") return "audio/wav";
  if (format === "mp3") return "audio/mpeg";
  return `audio/${format}`;
}

export function TTSSettings() {
  const providerId = useSettingsStore((state) => state.ttsProviderId);
  const providersConfig = useSettingsStore((state) => state.ttsProvidersConfig);
  const setProvider = useSettingsStore((state) => state.setTTSProvider);
  const setProviderConfig = useSettingsStore(
    (state) => state.setTTSProviderConfig,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [backfilling, setBackfilling] = useState(false);

  const provider =
    TTS_PROVIDERS[providerId as keyof typeof TTS_PROVIDERS] ||
    TTS_PROVIDERS["openai-tts"];
  const config = useMemo(
    () =>
      providersConfig[providerId] || {
        apiKey: "",
        baseUrl: "",
        modelId: provider.defaultModelId,
        voice: provider.voices[0]?.id || "default",
        speed: provider.speedRange.default,
        enabled: true,
      },
    [provider, providerId, providersConfig],
  );

  const update = (patch: Partial<typeof config>) => {
    setProviderConfig(providerId, patch);
    setMessage("配置已自动保存到当前浏览器。");
  };

  const runtimeConfig = {
    providerId,
    modelId: config.modelId,
    voice: config.voice,
    speed: config.speed,
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
  };

  const testVoice = async () => {
    setTesting(true);
    setMessage(null);
    try {
      const response = await fetch("/api/settings/tts/test", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "这是一段 MAGIC 讲解语音测试。",
          config: runtimeConfig,
        }),
      });
      const body = (await response.json()) as {
        base64?: string;
        format?: string;
        error?: string;
      };
      if (!response.ok || !body.base64)
        throw new Error(body.error || "语音测试失败");
      const audio = new Audio(
        `data:${dataUriFormat(body.format || "mp3")};base64,${body.base64}`,
      );
      await audio.play();
      setMessage("测试语音已开始播放。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "语音测试失败");
    } finally {
      setTesting(false);
    }
  };

  const backfillPublishedLectures = async () => {
    setBackfilling(true);
    setMessage(null);
    try {
      const response = await fetch("/api/lecture/audio/backfill", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: runtimeConfig }),
      });
      const body = (await response.json()) as {
        total?: number;
        ready?: number;
        failed?: number;
        knowledgePoints?: Array<{ title: string; error?: string }>;
        error?: string;
      };
      if (!response.ok || body.total === undefined)
        throw new Error(body.error || "已发布知识点语音生成失败");
      const failedTitles = (body.knowledgePoints || [])
        .filter((item) => item.error)
        .map((item) => `${item.title}: ${item.error}`);
      setMessage(
        failedTitles.length > 0
          ? `已处理 ${body.knowledgePoints?.length || 0} 个知识点，成功 ${body.ready || 0}/${body.total} 段；${failedTitles.join("；")}`
          : `已处理 ${body.knowledgePoints?.length || 0} 个知识点，成功生成 ${body.ready || 0}/${body.total} 段讲解语音。`,
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "已发布知识点语音生成失败",
      );
    } finally {
      setBackfilling(false);
    }
  };

  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h3 className="text-base font-semibold">讲解语音</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          独立于语言模型配置。凭证只保存在当前浏览器，发布或补生成时临时发送给服务端生成音频，服务端不会保存凭证。已发布内容不会自动回补语音。
        </p>
      </div>

      <div className="space-y-2">
        <Label>语音厂商</Label>
        <Select
          value={providerId}
          onValueChange={(value) => {
            setProvider(value as TTSProviderId);
            setMessage(null);
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.values(TTS_PROVIDERS).map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>模型</Label>
          <Select
            value={config.modelId}
            onValueChange={(modelId) => update({ modelId })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {provider.models.map((model) => (
                <SelectItem key={model.id} value={model.id}>
                  {model.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label>音色</Label>
          <Select
            value={config.voice}
            onValueChange={(voice) => update({ voice })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {provider.voices.map((voice) => (
                <SelectItem key={voice.id} value={voice.id}>
                  {voice.name} · {voice.language}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="lecture-tts-api-key">API Key</Label>
          <Input
            id="lecture-tts-api-key"
            type="password"
            autoComplete="new-password"
            value={config.apiKey}
            onChange={(event) => update({ apiKey: event.target.value })}
            placeholder={
              provider.requiresApiKey
                ? "输入 TTS API Key"
                : "本地服务无需 API Key"
            }
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="lecture-tts-base-url">Base URL</Label>
          <Input
            id="lecture-tts-base-url"
            autoComplete="off"
            value={config.baseUrl}
            onChange={(event) => update({ baseUrl: event.target.value })}
            placeholder={provider.defaultBaseUrl || "可选"}
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="lecture-tts-speed">语速</Label>
          <span className="text-sm text-muted-foreground">
            {config.speed.toFixed(2)}x
          </span>
        </div>
        <Input
          id="lecture-tts-speed"
          type="range"
          min={provider.speedRange.min}
          max={provider.speedRange.max}
          step="0.05"
          value={config.speed}
          onChange={(event) => update({ speed: Number(event.target.value) })}
        />
      </div>

      {message && (
        <p className="text-sm text-muted-foreground" role="status">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() => void testVoice()}
          disabled={testing}
        >
          {testing ? "测试中…" : "试听语音"}
        </Button>
        <Button
          variant="outline"
          onClick={() => void backfillPublishedLectures()}
          disabled={
            backfilling || (provider.requiresApiKey && !config.apiKey.trim())
          }
        >
          {backfilling ? "生成中…" : "为已发布知识点补生成语音"}
        </Button>
      </div>
    </div>
  );
}
