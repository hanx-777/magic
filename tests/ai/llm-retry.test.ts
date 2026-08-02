import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * P3: callLLM's retry-on-validation-failure previously only accepted a
 * boolean validate() and never changed anything about the retry — the model
 * got called again with the identical prompt, betting purely on stochastic
 * variation. All six structured-generation call sites (kp-author,
 * student-lecture, teacher-lecture, widget-content, exercise-explain,
 * exercise-solution) passed retryOptions: undefined, so a single zod-
 * validation failure failed the whole run (DELIVERY.md known gap 4). This
 * pins the new behavior: validate() can return a string, which callLLM
 * appends to the prompt of the NEXT attempt.
 */

const aiMock = vi.hoisted(() => ({
  generateText: vi.fn(),
  streamText: vi.fn(),
}));

vi.mock('ai', () => ({
  generateText: aiMock.generateText,
  streamText: aiMock.streamText,
}));

vi.mock('@/lib/usage/normalize', () => ({ normalizeUsage: (u: unknown) => u }));
vi.mock('@/lib/server/usage-storage', () => ({ recordUsage: async () => undefined }));

import { callLLM } from '@/lib/ai/llm';

const model = { provider: 'openai.chat', modelId: 'gpt-test' };
type CallLLMParams = Parameters<typeof callLLM>[0];

describe('callLLM retry-with-feedback', () => {
  beforeEach(() => {
    aiMock.generateText.mockReset();
  });

  it('appends string feedback to the prompt on the next attempt and returns the eventual success', async () => {
    aiMock.generateText
      .mockResolvedValueOnce({ text: '{"bad": true}' })
      .mockResolvedValueOnce({ text: '{"good": true}' });

    const validate = vi.fn((text: string) =>
      text.includes('good') ? true : 'Missing required field "good". Return strict JSON only.',
    );

    const result = await callLLM(
      { model, system: 'sys', prompt: 'original prompt' } as CallLLMParams,
      'test-stage',
      { retries: 1, validate },
    );

    expect(result.text).toBe('{"good": true}');
    expect(aiMock.generateText).toHaveBeenCalledTimes(2);
    const secondCallParams = aiMock.generateText.mock.calls[1][0] as { prompt: string };
    expect(secondCallParams.prompt).toContain('original prompt');
    expect(secondCallParams.prompt).toContain('Missing required field "good"');
  });

  it('retries with the unchanged prompt when validate returns false', async () => {
    aiMock.generateText
      .mockResolvedValueOnce({ text: '' })
      .mockResolvedValueOnce({ text: 'ok' });

    const result = await callLLM(
      { model, system: 'sys', prompt: 'same every time' } as CallLLMParams,
      'test-stage',
      { retries: 1 },
    );

    expect(result.text).toBe('ok');
    const secondCallParams = aiMock.generateText.mock.calls[1][0] as { prompt: string };
    expect(secondCallParams.prompt).toBe('same every time');
  });

  it('gives back the last result instead of throwing once retries are exhausted', async () => {
    aiMock.generateText.mockResolvedValue({ text: '{"bad": true}' });
    const validate = () => 'still wrong';

    const result = await callLLM(
      { model, system: 'sys', prompt: 'p' } as CallLLMParams,
      'test-stage',
      { retries: 2, validate },
    );

    expect(result.text).toBe('{"bad": true}');
    expect(aiMock.generateText).toHaveBeenCalledTimes(3);
  });

  it('never mutates the caller-supplied params object', async () => {
    aiMock.generateText
      .mockResolvedValueOnce({ text: 'bad' })
      .mockResolvedValueOnce({ text: 'good' });
    const original = { model, system: 'sys', prompt: 'original' } as CallLLMParams;

    await callLLM(original, 'test-stage', {
      retries: 1,
      validate: (t) => (t === 'good' ? true : 'try again'),
    });

    expect(original.prompt).toBe('original');
  });
});
