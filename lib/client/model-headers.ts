import { useSettingsStore } from '@/lib/store/settings';
import { isLLMProviderConfigured } from '@/lib/store/settings-validation';

/**
 * Builds the `x-model`/`x-api-key`/`x-base-url`/`x-provider-type` headers
 * `lib/server/resolve-model.ts` already knows how to read — the missing half
 * of DELIVERY.md known gap 10 (the settings dialog's model choice previously
 * had zero effect on generation because no client request ever sent these).
 *
 * A plain function, not a hook: `lib/code-judge/diagnose.ts` calls this from
 * outside any component, so `useSettingsStore.getState()` (zustand's
 * non-reactive accessor) is the only way to reach the current selection
 * there. Safe to call from a React component too — it just won't
 * subscribe to updates, which none of these one-shot fetch call sites need.
 *
 * Returns `{}` when nothing usable is configured, so the server falls back to
 * `DEFAULT_MODEL` exactly as it did before this existed — this can only ever
 * add a header, never break a request that worked without one.
 */
export function getModelRequestHeaders(): Record<string, string> {
  const { providerId, modelId, providersConfig } = useSettingsStore.getState();
  const config = providersConfig[providerId];
  if (!config || !isLLMProviderConfigured(config) || !modelId) return {};

  const headers: Record<string, string> = { 'x-model': `${providerId}:${modelId}` };

  // Server-managed providers are admin-owned — resolveModel already ignores
  // a client-sent baseUrl/apiKey for them, so sending the client's (probably
  // empty) copies would be noise at best and confusing at worst.
  if (!config.isServerConfigured) {
    if (config.apiKey) headers['x-api-key'] = config.apiKey;
    if (config.baseUrl) headers['x-base-url'] = config.baseUrl;
    headers['x-provider-type'] = config.type;
  }

  return headers;
}
