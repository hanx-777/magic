/**
 * Settings Store
 *
 * Global settings, persisted through the `@openmaic/storage` KVStore in the
 * `account` scope. The store holds the user's LLM provider/model
 * configuration — the canonical `account`-scoped value in the storage
 * contract, and the thing a second device should not have to be told again.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ProviderId } from '@/lib/ai/providers';
import type {
  ProvidersConfig,
  TTSProviderSettings,
  TTSProvidersConfig,
} from '@/lib/types/settings';
import { PROVIDERS } from '@/lib/ai/providers';
import { findModelById, getCanonicalModelId } from '@/lib/ai/model-aliases';
import type { ThinkingConfig } from '@/lib/types/provider';
import { getThinkingConfigKey, supportsConfigurableThinking } from '@/lib/ai/thinking-config';
import { createLogger } from '@/lib/logger';
import { validateProvider, isLLMProviderConfigured } from '@/lib/store/settings-validation';
import { createKVPersistStorage, purgeLegacyPersistKey } from '@/lib/store/kv-persist';
import { TTS_PROVIDERS } from '@/lib/audio/constants';
import type { TTSProviderId } from '@/lib/audio/types';

const log = createLogger('Settings');

/** Persisted-blob version for zustand's `persist` `migrate` ladder. */
const SETTINGS_PERSIST_VERSION = 6;

/**
 * Bound after the store exists; see `onWriteRefused` for why it is not inlined.
 * The explicit annotation is what breaks the type cycle — inferring this from
 * the store would put the store back in its own definition.
 */
const recovery: { rehydrate?: () => void | Promise<void> } = {};

function pruneThinkingConfigs(
  thinkingConfigs: Record<string, ThinkingConfig> | undefined,
  providersConfig: ProvidersConfig | undefined,
): Record<string, ThinkingConfig> {
  if (!thinkingConfigs || !providersConfig) return {};

  const validKeys = new Set<string>();
  for (const [providerId, providerConfig] of Object.entries(providersConfig)) {
    for (const model of providerConfig.models) {
      if (supportsConfigurableThinking(model.capabilities?.thinking)) {
        validKeys.add(getThinkingConfigKey(providerId, model.id));
      }
    }
  }

  return Object.fromEntries(
    Object.entries(thinkingConfigs).filter(([key]) => validKeys.has(key)),
  ) as Record<string, ThinkingConfig>;
}

export interface SettingsState {
  // Model selection
  providerId: ProviderId;
  modelId: string;
  thinkingConfigs: Record<string, ThinkingConfig>;

  // Provider configurations (unified JSON storage)
  providersConfig: ProvidersConfig;

  // Browser-local TTS selection and per-provider credentials.
  ttsProviderId: TTSProviderId;
  ttsProvidersConfig: TTSProvidersConfig;

  // Layout preferences (persisted via localStorage)
  sidebarCollapsed: boolean;

  // Actions
  setModel: (providerId: ProviderId, modelId: string) => void;
  setThinkingConfig: (
    providerId: ProviderId,
    modelId: string,
    config: ThinkingConfig | undefined,
  ) => void;
  setProviderConfig: (providerId: ProviderId, config: Partial<ProvidersConfig[ProviderId]>) => void;
  setProvidersConfig: (config: ProvidersConfig) => void;
  setTTSProvider: (providerId: TTSProviderId) => void;
  setTTSProviderConfig: (
    providerId: TTSProviderId,
    config: Partial<TTSProviderSettings>,
  ) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;

  // Server provider actions
  fetchServerProviders: () => Promise<void>;
}

// Initialize default providers config
const getDefaultProvidersConfig = (): ProvidersConfig => {
  const config: ProvidersConfig = {} as ProvidersConfig;
  Object.keys(PROVIDERS).forEach((pid) => {
    const provider = PROVIDERS[pid as ProviderId];
    config[pid as ProviderId] = {
      apiKey: '',
      baseUrl: '',
      models: provider.models,
      name: provider.name,
      type: provider.type,
      defaultBaseUrl: provider.defaultBaseUrl,
      icon: provider.icon,
      requiresApiKey: provider.requiresApiKey,
      isBuiltIn: true,
    };
  });
  return config;
};

const getDefaultTTSProvidersConfig = (): TTSProvidersConfig =>
  Object.fromEntries(
    Object.entries(TTS_PROVIDERS).map(([providerId, provider]) => [
      providerId,
      {
        apiKey: '',
        baseUrl: '',
        modelId: provider.defaultModelId,
        voice: provider.voices[0]?.id ?? 'default',
        speed: provider.speedRange.default,
        enabled: true,
      },
    ]),
  );

/**
 * Single shared LLM selection resolver (#580). Given a providers config and
 * the current (providerId, modelId), return the resolved selection that
 * upholds the invariant for ANY config mutation — clearing/adding a key,
 * editing models, deleting a provider, import, reset:
 *
 * - keep the current provider if it is still usable;
 * - else fall back to the first usable provider;
 * - else State A (empty selection).
 *
 * Then resolve a concrete model for the chosen provider. Used by both
 * setProviderConfig (single edit) and setProvidersConfig (bulk) so the two
 * paths can never diverge — the per-call-site asymmetry #580 set out to kill.
 */
function resolveLLMSelection(
  config: ProvidersConfig,
  currentProviderId: ProviderId,
  currentModelId: string,
): { providerId: ProviderId; modelId: string } {
  const isUsable = (id: ProviderId) => !!config[id] && isLLMProviderConfigured(config[id]);
  const providerId = isUsable(currentProviderId)
    ? currentProviderId
    : ((Object.keys(config) as ProviderId[]).find(isUsable) ?? ('' as ProviderId));
  const modelId = providerId
    ? resolveSelectedLLMModel(providerId, currentModelId, config[providerId]?.models ?? [])
    : '';
  return { providerId, modelId };
}

/** Keep the caller's wire model ID when it resolves to a known catalog alias. */
function resolveSelectedLLMModel(
  providerId: ProviderId,
  currentModelId: string,
  availableModels: Array<{ id: string }>,
): string {
  if (availableModels.some((model) => model.id === currentModelId)) return currentModelId;
  const canonicalModelId = getCanonicalModelId(providerId, currentModelId);
  if (
    canonicalModelId !== currentModelId &&
    availableModels.some((model) => model.id === canonicalModelId)
  ) {
    return currentModelId;
  }
  return availableModels[0]?.id ?? '';
}

/**
 * Ensure providersConfig includes all built-in providers and their latest models.
 * Called on every rehydrate (not just version migrations) so new providers
 * added in code are always picked up without clearing cache.
 */
function ensureBuiltInProviders(state: Partial<SettingsState>): void {
  if (!state.providersConfig) return;
  const defaultConfig = getDefaultProvidersConfig();
  Object.keys(PROVIDERS).forEach((pid) => {
    const providerId = pid as ProviderId;
    if (!state.providersConfig![providerId]) {
      // New provider: add with defaults
      state.providersConfig![providerId] = defaultConfig[providerId];
    } else {
      // Existing provider: refresh built-in models from the registry and
      // keep user-added models after the built-in list.
      const provider = PROVIDERS[providerId];
      const existing = state.providersConfig![providerId];

      const builtInModelIds = new Set(provider.models.map((m) => m.id));
      const customModels = (existing.models || []).filter((m) => !builtInModelIds.has(m.id));
      const mergedModels = [...provider.models, ...customModels];

      state.providersConfig![providerId] = {
        ...existing,
        models: mergedModels,
        name: existing.name || provider.name,
        type: existing.type || provider.type,
        defaultBaseUrl: existing.defaultBaseUrl || provider.defaultBaseUrl,
        icon: provider.icon || existing.icon,
        requiresApiKey: existing.requiresApiKey ?? provider.requiresApiKey,
        isBuiltIn: existing.isBuiltIn ?? true,
      };
    }
  });
}

/**
 * Custom providers created before #414 stored their actual endpoint in
 * defaultBaseUrl while leaving baseUrl empty. Promote that persisted value
 * during rehydrate so downstream request builders keep using baseUrl only.
 */
export function promoteLegacyCustomProviderBaseUrls(state: Partial<SettingsState>): void {
  if (!state.providersConfig) return;

  Object.values(state.providersConfig).forEach((config) => {
    if (!config.isBuiltIn && !config.baseUrl && config.defaultBaseUrl) {
      config.baseUrl = config.defaultBaseUrl;
    }
  });
}

/**
 * Strip the removed `serverBaseUrl` field from any persisted provider config.
 *
 * Managed providers no longer expose their base URL to the client (#620). Old
 * localStorage may still carry a `serverBaseUrl` on provider entries; this
 * clears it on every rehydrate so a stale server URL can't linger in client
 * state. Called from both migrate and merge to cover all rehydration paths.
 */
function stripLegacyServerBaseUrl(state: Partial<SettingsState>): void {
  const map = state.providersConfig;
  if (!map) return;
  for (const cfg of Object.values(map as unknown as Record<string, Record<string, unknown>>)) {
    if (cfg && 'serverBaseUrl' in cfg) delete cfg.serverBaseUrl;
  }
}

function ensureBuiltInTTSProviders(state: Partial<SettingsState>): void {
  const current = state.ttsProvidersConfig ?? {};
  for (const [providerId, provider] of Object.entries(TTS_PROVIDERS)) {
    const existing = current[providerId];
    current[providerId] = {
      apiKey: existing?.apiKey ?? '',
      baseUrl: existing?.baseUrl ?? '',
      modelId: existing?.modelId || provider.defaultModelId,
      voice: existing?.voice || provider.voices[0]?.id || 'default',
      speed: existing?.speed ?? provider.speedRange.default,
      enabled: existing?.enabled ?? true,
    };
  }
  state.ttsProvidersConfig = current;
  if (!state.ttsProviderId || !TTS_PROVIDERS[state.ttsProviderId as keyof typeof TTS_PROVIDERS]) {
    state.ttsProviderId = 'openai-tts';
  }
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => {
      return {
        // Initial state is plain defaults. This store does not migrate any
        // pre-cutover localStorage data — everything persisted arrives through
        // the KVStore on rehydration; an upgrading user reconfigures once.
        providerId: 'deepseek' as ProviderId,
        modelId: '',
        thinkingConfigs: {},
        providersConfig: getDefaultProvidersConfig(),
        ttsProviderId: 'openai-tts',
        ttsProvidersConfig: getDefaultTTSProvidersConfig(),

        // Layout preferences
        sidebarCollapsed: true,

        // Actions
        setModel: (providerId, modelId) => set({ providerId, modelId }),

        setThinkingConfig: (providerId, modelId, config) =>
          set((state) => {
            const key = getThinkingConfigKey(providerId, modelId);
            const next = { ...state.thinkingConfigs };
            if (config) {
              next[key] = config;
            } else {
              delete next[key];
            }
            return { thinkingConfigs: next };
          }),

        setProviderConfig: (providerId, config) =>
          set((state) => {
            const providersConfig = {
              ...state.providersConfig,
              [providerId]: {
                ...state.providersConfig[providerId],
                ...config,
              },
            };
            // Re-resolve through the shared resolver (#580): a single config
            // edit can make the active provider usable (adopt + pick a model),
            // make it INVALID — e.g. the user clears its API key — (fall back
            // to another usable provider or State A), or change its model list
            // (re-pick the model). All handled atomically here, never leaving
            // an invalid/stale (provider, model) selected.
            const { providerId: nextProvider, modelId: nextModel } = resolveLLMSelection(
              providersConfig,
              state.providerId,
              state.modelId,
            );
            return {
              providersConfig,
              thinkingConfigs: pruneThinkingConfigs(state.thinkingConfigs, providersConfig),
              ...(nextProvider !== state.providerId && { providerId: nextProvider }),
              ...(nextModel !== state.modelId && { modelId: nextModel }),
            };
          }),

        setProvidersConfig: (config) =>
          set((state) => {
            // Bulk config replace (delete provider/model, import, reset): same
            // shared resolver as setProviderConfig so the two paths can never
            // diverge — never leave the deleted/invalid provider selected.
            const { providerId: nextProvider, modelId: nextModel } = resolveLLMSelection(
              config,
              state.providerId,
              state.modelId,
            );
            return {
              providersConfig: config,
              thinkingConfigs: pruneThinkingConfigs(state.thinkingConfigs, config),
              ...(nextProvider !== state.providerId && { providerId: nextProvider }),
              ...(nextModel !== state.modelId && { modelId: nextModel }),
            };
          }),

        setTTSProvider: (providerId) => set({ ttsProviderId: providerId }),

        setTTSProviderConfig: (providerId, config) =>
          set((state) => ({
            ttsProvidersConfig: {
              ...state.ttsProvidersConfig,
              [providerId]: {
                ...state.ttsProvidersConfig[providerId],
                ...config,
              } as TTSProviderSettings,
            },
          })),

        setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),

        // Fetch server-configured providers and merge into local state
        fetchServerProviders: async () => {
          try {
            const res = await fetch('/api/server-providers');
            if (!res.ok) return;
            // Managed providers expose only their allowed model list, never a
            // base URL.
            const data = (await res.json()) as {
              providers: Record<string, { models?: string[] }>;
            };

            set((state) => {
              // Merge LLM providers
              const newProvidersConfig = { ...state.providersConfig };
              // First reset all server flags
              for (const pid of Object.keys(newProvidersConfig)) {
                const key = pid as ProviderId;
                if (newProvidersConfig[key]) {
                  newProvidersConfig[key] = {
                    ...newProvidersConfig[key],
                    isServerConfigured: false,
                    serverModels: undefined,
                  };
                }
              }
              // Set flags for server-configured providers
              for (const [pid, info] of Object.entries(data.providers)) {
                const key = pid as ProviderId;
                if (newProvidersConfig[key]) {
                  const currentModels = newProvidersConfig[key].models;
                  // When server specifies allowed models, filter the models list
                  // while preserving custom IDs from env/YAML in server order.
                  const filteredModels = info.models?.length
                    ? info.models.map((id) => {
                        const currentModel = findModelById(key, currentModels, id);
                        const builtInModel = findModelById(key, PROVIDERS[key]?.models, id);
                        const model =
                          currentModel && builtInModel
                            ? {
                                ...builtInModel,
                                ...currentModel,
                                name:
                                  currentModel.name === currentModel.id
                                    ? builtInModel.name
                                    : currentModel.name,
                                capabilities: {
                                  ...builtInModel.capabilities,
                                  ...currentModel.capabilities,
                                },
                              }
                            : (currentModel ?? builtInModel);
                        return model ? { ...model, id, name: model.name || id } : { id, name: id };
                      })
                    : currentModels;
                  newProvidersConfig[key] = {
                    ...newProvidersConfig[key],
                    isServerConfigured: true,
                    serverModels: info.models,
                    models: filteredModels,
                  };
                }
              }

              // === Validate current selection against updated config ===
              const llmFallback: ProviderId[] = [
                ...Object.entries(newProvidersConfig)
                  .filter(([, c]) => c.isServerConfigured)
                  .map(([id]) => id as ProviderId),
                ...Object.entries(newProvidersConfig)
                  .filter(([, c]) => !c.isServerConfigured && !!c.apiKey)
                  .map(([id]) => id as ProviderId),
              ];

              let validLLMProvider = validateProvider(state.providerId, newProvidersConfig, llmFallback);
              // Auto-recover: when the selected provider is empty/unusable but a
              // usable one exists, adopt the first usable fallback (#580).
              if (!validLLMProvider && llmFallback.length > 0) {
                validLLMProvider = llmFallback[0];
              }

              // Resolve the model in the same place the provider is resolved.
              const llmModels = validLLMProvider
                ? (newProvidersConfig[validLLMProvider as ProviderId]?.models ?? [])
                : [];
              const validLLMModel = validLLMProvider
                ? resolveSelectedLLMModel(validLLMProvider as ProviderId, state.modelId, llmModels)
                : '';

              return {
                providersConfig: newProvidersConfig,
                ...(validLLMProvider !== state.providerId && {
                  providerId: validLLMProvider as ProviderId,
                }),
                ...(validLLMModel !== state.modelId && { modelId: validLLMModel }),
              };
            });
          } catch (e) {
            // Silently fail — server providers are optional
            log.warn('Failed to fetch server providers:', e);
          }
        },
      };
    },
    {
      name: 'settings-storage',
      // `Partial<SettingsState>` because `migrate` below returns a partial —
      // that is what zustand infers as the persisted shape here.
      storage: createKVPersistStorage<Partial<SettingsState>>('account', {
        // One recovery attempt when a write is refused because hydration never
        // succeeded — the backend may have come back since. Routed through a
        // variable assigned below rather than naming the store directly: a
        // self-reference here would make the store's own type circular, and
        // every `useSettingsStore(s => ...)` selector would silently widen to
        // `any`.
        onWriteRefused: () => recovery.rehydrate?.(),
      }),
      version: SETTINGS_PERSIST_VERSION,
      // Migrate persisted state
      migrate: (persistedState: unknown, version: number) => {
        const state = persistedState as Partial<SettingsState>;

        // v0 → v1: clear hardcoded default model so user must actively select
        if (version === 0) {
          if (state.providerId === 'openai' && state.modelId === 'gpt-4o-mini') {
            state.modelId = '';
          }
        }

        // Ensure providersConfig has all built-in providers (also in merge below)
        ensureBuiltInProviders(state);
        ensureBuiltInTTSProviders(state);
        promoteLegacyCustomProviderBaseUrls(state);

        // v2 → v3: managed providers no longer expose a base URL to the client;
        // drop any persisted serverBaseUrl left over from older versions (#620).
        stripLegacyServerBaseUrl(state);

        if ((state as Record<string, unknown>).thinkingConfigs === undefined) {
          (state as Record<string, unknown>).thinkingConfigs = {};
        }

        // v5 dropped the old classroom settings. TTS is now reintroduced as a
        // browser-local configuration in v6; missing values are filled by the
        // built-in defaults above.
        const stateRecord = state as Record<string, unknown>;
        for (const key of [
          'asrProviderId',
          'asrLanguage',
          'asrProvidersConfig',
          'pdfProviderId',
          'pdfProvidersConfig',
          'baiduSubSources',
          'imageProviderId',
          'imageModelId',
          'imageProvidersConfig',
          'videoProviderId',
          'videoModelId',
          'videoProvidersConfig',
          'imageGenerationEnabled',
          'videoGenerationEnabled',
          'reviewOutlineEnabled',
          'webSearchProviderId',
          'webSearchProvidersConfig',
          'asrEnabled',
          'parallelSceneConcurrency',
          'autoConfigApplied',
          'ttsMuted',
          'ttsVolume',
          'autoPlayLecture',
          'playbackSpeed',
          'selectedAgentIds',
          'agentMode',
          'autoAgentCount',
          'agentVoiceOverrides',
          'agentSelectionIsUserSet',
          'chatAreaCollapsed',
          'chatAreaWidth',
          'editRailCollapsed',
          'editRailWidth',
        ]) {
          delete stateRecord[key];
        }

        state.thinkingConfigs = pruneThinkingConfigs(state.thinkingConfigs, state.providersConfig);

        return state;
      },
      // Custom merge: always sync built-in providers on every rehydrate,
      // so newly added providers/models appear without clearing cache.
      merge: (persistedState, currentState) => {
        const merged = { ...currentState, ...(persistedState as object) } as Partial<SettingsState>;
        ensureBuiltInProviders(merged);
        ensureBuiltInTTSProviders(merged);
        promoteLegacyCustomProviderBaseUrls(merged);
        stripLegacyServerBaseUrl(merged);
        merged.thinkingConfigs = pruneThinkingConfigs(merged.thinkingConfigs, merged.providersConfig);
        return merged as SettingsState;
      },
    },
  ),
);

// Bound after the store exists so the `onWriteRefused` hook above stays free of
// a self-reference (see the comment there).
recovery.rehydrate = () => useSettingsStore.persist.rehydrate();

// Best-effort, fire-and-forget: drop the pre-cutover raw `localStorage` blob.
// It is never read (this store does not migrate legacy data), and the old blob
// holds plaintext provider API keys, so clearing it is a small security win. No
// correctness depends on it.
purgeLegacyPersistKey('settings-storage');
