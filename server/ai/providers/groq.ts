import {
  NormalizedAiError,
  type AiProviderAdapter,
  type AiProviderGenerateParams,
  type AiProviderGenerateResult,
  type AiProviderStreamChunk,
  type AiRuntimeEnv,
} from '../types.ts';
import {
  createTimeoutSignal,
  estimateTokenCount,
  normalizeHttpFailure,
  normalizeThrownError,
  parseOpenAiSseStream,
} from './http-utils.ts';

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';

export async function fetchAccessibleGroqModels(env: AiRuntimeEnv): Promise<string[]> {
  if (!env.groqApiKey || env.groqApiKey.trim().length <= 8) return [];
  const fetchFn = env.fetchImpl ?? fetch;
  const {signal, cleanup} = createTimeoutSignal(6000);
  try {
    const res = await fetchFn(GROQ_MODELS_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${env.groqApiKey.trim()}`,
      },
      signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{id?: string; active?: boolean}>;
    };
    return (data.data ?? [])
      .filter((m) => m.id && m.active !== false)
      .map((m) => m.id!)
      .filter(
        (id) =>
          !id.includes('whisper') &&
          !id.includes('guard') &&
          !id.includes('orpheus') &&
          !id.includes('tts')
      );
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

export const groqAdapter: AiProviderAdapter = {
  providerId: 'groq',

  isConfigured(env: AiRuntimeEnv): boolean {
    return Boolean(env.groqApiKey && env.groqApiKey.trim().length > 8);
  },

  async generate(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): Promise<AiProviderGenerateResult> {
    if (!this.isConfigured(env)) {
      throw new NormalizedAiError({
        providerId: 'groq',
        category: 'unconfigured',
        retryable: false,
        message: 'GROQ_API_KEY is not configured.',
      });
    }

    const fetchFn = env.fetchImpl ?? fetch;
    const {signal, cleanup} = createTimeoutSignal(params.timeoutMs, params.signal);

    try {
      const messages = [
        {role: 'system' as const, content: params.systemPrompt},
        ...(params.messages.length > 0
          ? params.messages
          : [{role: 'user' as const, content: params.userPrompt}]),
      ];

      const body: Record<string, unknown> = {
        model: params.model.modelId,
        messages,
        max_tokens: Math.min(params.maxOutputTokens, params.model.maxOutputTokens),
        temperature: params.temperature,
      };
      if (params.expectJson && params.model.supportsStructuredOutput) {
        body.response_format = {type: 'json_object'};
      }

      const res = await fetchFn(GROQ_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.groqApiKey!.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) {
        const text = await res.text();
        throw normalizeHttpFailure({
          providerId: 'groq',
          status: res.status,
          bodyText: text,
          headers: res.headers,
        });
      }

      const data = (await res.json()) as {
        choices?: Array<{message?: {content?: string}; finish_reason?: string}>;
        usage?: {prompt_tokens?: number; completion_tokens?: number};
      };

      const text = data.choices?.[0]?.message?.content ?? '';
      const inputTokens =
        data.usage?.prompt_tokens ??
        estimateTokenCount(params.systemPrompt + params.userPrompt);
      const outputTokens = data.usage?.completion_tokens ?? estimateTokenCount(text);

      return {
        text,
        inputTokens,
        outputTokens,
        neuronsUsed: 0,
        estimatedCostUsd: 0,
        isEstimatedUsage: !data.usage,
        rawFinishReason: data.choices?.[0]?.finish_reason,
      };
    } catch (err) {
      throw normalizeThrownError('groq', err, params.signal);
    } finally {
      cleanup();
    }
  },

  async *generateStream(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): AsyncGenerator<AiProviderStreamChunk, void, unknown> {
    if (!this.isConfigured(env)) {
      throw new NormalizedAiError({
        providerId: 'groq',
        category: 'unconfigured',
        retryable: false,
        message: 'GROQ_API_KEY is not configured.',
      });
    }

    const fetchFn = env.fetchImpl ?? fetch;
    const {signal, cleanup} = createTimeoutSignal(params.timeoutMs, params.signal);

    try {
      const messages = [
        {role: 'system' as const, content: params.systemPrompt},
        ...(params.messages.length > 0
          ? params.messages
          : [{role: 'user' as const, content: params.userPrompt}]),
      ];

      const res = await fetchFn(GROQ_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.groqApiKey!.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: params.model.modelId,
          messages,
          max_tokens: Math.min(params.maxOutputTokens, params.model.maxOutputTokens),
          temperature: params.temperature,
          stream: true,
        }),
        signal,
      });

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => 'Stream failed');
        throw normalizeHttpFailure({
          providerId: 'groq',
          status: res.status || 502,
          bodyText: text,
          headers: res.headers,
        });
      }

      let fullText = '';
      let inputTokens = estimateTokenCount(params.systemPrompt + params.userPrompt);
      let outputTokens = 0;

      for await (const chunk of parseOpenAiSseStream(res.body, 'groq')) {
        if (chunk.delta) {
          fullText += chunk.delta;
          yield {type: 'delta', delta: chunk.delta};
        }
        if (typeof chunk.inputTokens === 'number' && chunk.inputTokens > 0) {
          inputTokens = chunk.inputTokens;
        }
        if (typeof chunk.outputTokens === 'number' && chunk.outputTokens > 0) {
          outputTokens = chunk.outputTokens;
        }
      }

      yield {
        type: 'done',
        usage: {
          inputTokens,
          outputTokens: outputTokens || estimateTokenCount(fullText),
          neuronsUsed: 0,
          estimatedCostUsd: 0,
          isEstimatedUsage: outputTokens === 0,
        },
      };
    } catch (err) {
      throw normalizeThrownError('groq', err, params.signal);
    } finally {
      cleanup();
    }
  },

  async checkHealth(model, env) {
    const start = Date.now();
    if (!this.isConfigured(env)) {
      return {
        ok: false,
        latencyMs: 0,
        category: 'unconfigured',
        message: 'GROQ_API_KEY is not configured.',
      };
    }
    try {
      await this.generate(
        {
          model,
          systemPrompt: 'Respond with exactly OK.',
          userPrompt: 'Ping',
          messages: [{role: 'user', content: 'Ping'}],
          maxOutputTokens: 8,
          temperature: 0,
          expectJson: false,
          timeoutMs: 8000,
        },
        env
      );
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `Groq reachable (${model.modelId}).`,
      };
    } catch (err) {
      const norm = normalizeThrownError('groq', err);
      return {
        ok: false,
        latencyMs: Date.now() - start,
        category: norm.category,
        message: norm.message,
      };
    }
  },
};
