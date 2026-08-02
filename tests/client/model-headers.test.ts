/**
 * getModelRequestHeaders is the missing half of DELIVERY.md known gap 10:
 * the settings dialog's model choice used to have zero effect on generation
 * because no client request ever sent the x-model/x-api-key/x-base-url/
 * x-provider-type headers lib/server/resolve-model.ts already reads. These
 * pin the header-building logic in isolation from any real fetch call.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { BrowserKVStore } from '@openmaic/storage';

const backing = new Map<string, string>();
const localStorageStub: Storage = {
  get length() {
    return backing.size;
  },
  clear: () => backing.clear(),
  getItem: (k: string) => backing.get(k) ?? null,
  key: (i: number) => [...backing.keys()][i] ?? null,
  removeItem: (k: string) => void backing.delete(k),
  setItem: (k: string, v: string) => void backing.set(k, v),
};
void new BrowserKVStore({ storage: localStorageStub }); // exercised elsewhere; only need the global stubs here
import { vi } from 'vitest';
vi.stubGlobal('localStorage', localStorageStub);
vi.stubGlobal('window', { localStorage: localStorageStub });

beforeEach(() => {
  backing.clear();
  vi.resetModules();
});

describe('getModelRequestHeaders', () => {
  it('returns no headers when no provider is usable (falls back to DEFAULT_MODEL server-side, same as today)', async () => {
    const { useSettingsStore } = await import('@/lib/store/settings');
    const { getModelRequestHeaders } = await import('@/lib/client/model-headers');

    useSettingsStore.setState({
      providerId: 'kimi',
      modelId: '',
      providersConfig: {
        ...useSettingsStore.getState().providersConfig,
        kimi: {
          ...useSettingsStore.getState().providersConfig.kimi,
          apiKey: '',
          isServerConfigured: false,
        },
      },
    });

    expect(getModelRequestHeaders()).toEqual({});
  });

  it('sends only x-model for a server-configured provider (client credentials would be ignored anyway)', async () => {
    const { useSettingsStore } = await import('@/lib/store/settings');
    const { getModelRequestHeaders } = await import('@/lib/client/model-headers');

    useSettingsStore.setState({
      providerId: 'kimi',
      modelId: 'kimi-k3',
      providersConfig: {
        ...useSettingsStore.getState().providersConfig,
        kimi: {
          ...useSettingsStore.getState().providersConfig.kimi,
          isServerConfigured: true,
          models: [{ id: 'kimi-k3', name: 'Kimi K3' }],
        },
      },
    });

    expect(getModelRequestHeaders()).toEqual({ 'x-model': 'kimi:kimi-k3' });
  });

  it('sends all four headers for a client-configured (non-server) provider', async () => {
    const { useSettingsStore } = await import('@/lib/store/settings');
    const { getModelRequestHeaders } = await import('@/lib/client/model-headers');

    useSettingsStore.setState({
      providerId: 'deepseek',
      modelId: 'deepseek-v4-pro',
      providersConfig: {
        ...useSettingsStore.getState().providersConfig,
        deepseek: {
          ...useSettingsStore.getState().providersConfig.deepseek,
          isServerConfigured: false,
          apiKey: 'sk-test-key',
          baseUrl: 'https://api.deepseek.com/v1',
          type: 'openai',
          models: [{ id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' }],
        },
      },
    });

    expect(getModelRequestHeaders()).toEqual({
      'x-model': 'deepseek:deepseek-v4-pro',
      'x-api-key': 'sk-test-key',
      'x-base-url': 'https://api.deepseek.com/v1',
      'x-provider-type': 'openai',
    });
  });

  it('omits x-api-key/x-base-url when a client-configured provider has no key or baseUrl set yet', async () => {
    const { useSettingsStore } = await import('@/lib/store/settings');
    const { getModelRequestHeaders } = await import('@/lib/client/model-headers');

    useSettingsStore.setState({
      providerId: 'ollama',
      modelId: 'llama3',
      providersConfig: {
        ...useSettingsStore.getState().providersConfig,
        ollama: {
          ...useSettingsStore.getState().providersConfig.ollama,
          isServerConfigured: false,
          requiresApiKey: false,
          apiKey: '',
          baseUrl: 'http://localhost:11434/v1',
          type: 'openai',
          models: [{ id: 'llama3', name: 'Llama 3' }],
        },
      },
    });

    const headers = getModelRequestHeaders();
    expect(headers['x-model']).toBe('ollama:llama3');
    expect(headers['x-api-key']).toBeUndefined();
    expect(headers['x-base-url']).toBe('http://localhost:11434/v1');
    expect(headers['x-provider-type']).toBe('openai');
  });
});
