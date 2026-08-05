import type DatabaseType from "better-sqlite3";
import type { Action, SpeechAction } from "@openmaic/dsl";
import type { LectureDeck } from "@/lib/kp/types";
import type { LectureScene } from "@/lib/lecture/types";
import {
  resolveTTSApiKey,
  resolveTTSBaseUrl,
} from "@/lib/server/provider-config";
import { generateTTS } from "./tts-providers";
import {
  createPendingLectureAudioAsset,
  getLectureAudioAssetId,
  getLectureAudioAsset,
  markLectureAudioAssetFailed,
  saveLectureAudioAsset,
  type LectureAudioAssetInput,
  type LectureDeckType,
} from "./store";
import type { LectureTTSRuntimeConfig } from "./runtime-config";

export interface LectureAudioSummary {
  total: number;
  ready: number;
  failed: number;
  pending: number;
  assetIds: string[];
}

export function stampLectureAudioIds(
  deck: LectureDeck,
  deckType: LectureDeckType,
  kpId: string,
  kpVersion: number,
  config: LectureTTSRuntimeConfig | null,
): LectureDeck {
  return {
    scenes: deck.scenes.map((scene) => ({
      ...scene,
      actions: (scene.actions ?? []).map((action) =>
        stampActionAudioId(action, scene, deckType, kpId, kpVersion, config),
      ),
    })),
  };
}

export function createLectureAudioInputs(
  deck: LectureDeck,
  deckType: LectureDeckType,
  kpId: string,
  kpVersion: number,
  config: LectureTTSRuntimeConfig,
): LectureAudioAssetInput[] {
  const inputs: LectureAudioAssetInput[] = [];
  for (const scene of deck.scenes) {
    for (const action of scene.actions ?? []) {
      if (action.type !== "speech") continue;
      inputs.push({
        kpId,
        kpVersion,
        deckType,
        sceneId: scene.id,
        actionId: action.id,
        text: action.text,
        providerId: config.providerId,
        modelId: config.modelId,
        voice: config.voice,
        speed: config.speed,
      });
    }
  }
  return inputs;
}

export async function generateLectureAudioAssets(
  db: DatabaseType.Database,
  decks: Array<{ deck: LectureDeck; deckType: LectureDeckType }>,
  kpId: string,
  kpVersion: number,
  config: LectureTTSRuntimeConfig | null,
): Promise<LectureAudioSummary> {
  if (!config)
    return { total: 0, ready: 0, failed: 0, pending: 0, assetIds: [] };
  const inputs = decks.flatMap(({ deck, deckType }) =>
    createLectureAudioInputs(deck, deckType, kpId, kpVersion, config),
  );
  const jobs = inputs.map((input) => ({
    input,
    asset: createPendingLectureAudioAsset(db, input),
  }));
  await Promise.allSettled(
    jobs
      .filter(({ asset }) => asset.status !== "ready")
      .map(async ({ asset, input }) => {
        try {
          const generated = await withTimeout(
            generateTTS(
              {
                providerId: input.providerId,
                modelId: input.modelId,
                apiKey: config.apiKey || resolveTTSApiKey(input.providerId),
                baseUrl: config.baseUrl || resolveTTSBaseUrl(input.providerId),
                voice: input.voice,
                speed: input.speed,
                format: "mp3",
              },
              input.text,
            ),
            60_000,
          );
          if (generated.audio.length === 0)
            throw new Error("TTS provider returned empty audio");
          saveLectureAudioAsset(db, asset.id, generated);
        } catch (error) {
          markLectureAudioAssetFailed(
            db,
            asset.id,
            error instanceof Error ? error.message : "TTS generation failed",
          );
        }
      }),
  );

  const latest = jobs
    .map(({ asset }) => getLectureAudioAsset(db, asset.id))
    .filter(Boolean);
  return {
    total: latest.length,
    ready: latest.filter((asset) => asset?.status === "ready").length,
    failed: latest.filter((asset) => asset?.status === "failed").length,
    pending: latest.filter((asset) => asset?.status === "pending").length,
    assetIds: jobs.map(({ asset }) => asset.id),
  };
}

function stampActionAudioId(
  action: Action,
  scene: LectureScene,
  deckType: LectureDeckType,
  kpId: string,
  kpVersion: number,
  config: LectureTTSRuntimeConfig | null,
): Action {
  if (action.type !== "speech") return action;
  const { audioId: _audioId, audioUrl: _audioUrl, ...withoutAudio } = action;
  if (!config) return withoutAudio as SpeechAction;
  const input: LectureAudioAssetInput = {
    kpId,
    kpVersion,
    deckType,
    sceneId: scene.id,
    actionId: action.id,
    text: action.text,
    providerId: config.providerId,
    modelId: config.modelId,
    voice: config.voice,
    speed: config.speed,
  };
  return {
    ...withoutAudio,
    audioId: getLectureAudioAssetId(input),
  } as SpeechAction;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("TTS generation timed out")),
      timeoutMs,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
