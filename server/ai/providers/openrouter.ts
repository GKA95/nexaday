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

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODELS_ENDPOINT = 'https://openrouter.ai/api/v1/models';

const APPROVED_FREE_MODEL_ALLOWLIST = new Set([
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'meta/muse-ember-1.1:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'google/gemma-3-27b-it:free',
  'mistralai/mistral-small-3.1-24b-instruct:free',
]);

const PREFERRED_FREE_PREFIXES = [
  'google/gemma',
  'meta-llama/',
  'meta/',
  'nvidia/nemotron',
  'mistralai/',
  'qwen/',
  'deepseek/',
];

export async function fetchAccessibleOpenRouterFreeModels(env: AiRuntimeEnv): Promise<string[]> {
  const fetchFn = env.fetchImpl ?? fetch;
  const {signal, cleanup} = createTimeoutSignal(7000);
  try {
    const headers: Record<string, string> = {};
    if (env.openrouterApiKey && env.openrouterApiKey.trim().length > 8) {
      headers.Authorization = `Bearer ${env.openrouterApiKey.trim()}`;
    }
    const res = await fetchFn(OPENROUTER_MODELS_ENDPOINT, {
      method: 'GET',
      headers,
      signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{
        id?: string;
        pricing?: {prompt?: string | number; completion?: string | number};
      }>;
    };

    const freeIds = (data.data ?? [])
      .filter((m) => {
        if (!m.id || !m.id.endsWith(':free') || m.id.startsWith('~')) return false;
        const promptCost = String(m.pricing?.prompt ?? '');
        const completionCost = String(m.pricing?.completion ?? '');
        return promptCost === '0' && completionCost === '0';
      })
      .map((m) => m.id!);

    return freeIds.sort((a, b) => {
      const idxA = PREFERRED_FREE_PREFIXES.findIndex((p) => a.startsWith(p));
      const idxB = PREFERRED_FREE_PREFIXES.findIndex((p) => b.startsWith(p));
      const rankA = idxA === -1 ? 99 : idxA;
      const rankB = idxB === -1 ? 99 : idxB;
      if (rankA !== rankB) return rankA - rankB;
      return a.localeCompare(b);
    });
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

function assertSafeFreeOpenRouterModel(modelId: string, freeTierOnly: boolean) {
  if (modelId === 'openrouter/auto') {
    throw new NormalizedAiError({
      providerId: 'openrouter',
      category: 'paid_blocked',
      retryable: false,
      message: 'Unrestricted openrouter/auto routing is disabled for privacy and cost control.',
    });
  }
  if (freeTierOnly && (!modelId.endsWith(':free') && !APPROVED_FREE_MODEL_ALLOWLIST.has(modelId))) {
    throw new NormalizedAiError({
      providerId: 'openrouter',
      category: 'paid_blocked',
      retryable: false,
      message: `OpenRouter model ${modelId} is not on the approved free allowlist.`,
    });
  }
}

export const openrouterAdapter: AiProviderAdapter = {
  providerId: 'openrouter',

  isConfigured(env: AiRuntimeEnv): boolean {
    return Boolean(env.openrouterApiKey && env.openrouterApiKey.trim().length > 8);
  },

  async generate(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): Promise<AiProviderGenerateResult> {
    if (!this.isConfigured(env)) {
      throw new NormalizedAiError({
        providerId: 'openrouter',
        category: 'unconfigured',
        retryable: false,
        message: 'OPENROUTER_API_KEY is not configured.',
      });
    }

    assertSafeFreeOpenRouterModel(params.model.modelId, env.freeOnly ?? true);

    const fetchFn = env.fetchImpl ?? fetch;
    const {signal, cleanup} = createTimeoutSignal(params.timeoutMs, params.signal);
    try {
      const messages = [
        {role: 'system' as const, content: params.systemPrompt},
        ...(params.messages.length > 0
          ? params.messages
          : [{role: 'user' as const, content: params.userPrompt}]),
      ];

      const res = await fetchFn(OPENROUTER_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.openrouterApiKey!.trim()}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://nexaday.app',
          'X-Title': 'NexaDay Productivity Workspace',
        },
        body: JSON.stringify({
          model: params.model.modelId,
          messages,
          max_tokens: Math.min(params.maxOutputTokens, params.model.maxOutputTokens),
          temperature: params.temperature,
          provider: {
            allow_fallbacks: false,
          },
        }),
        signal,
      });

      if (!res.ok) {
        const text = await res.text();
        throw normalizeHttpFailure({
          providerId: 'openrouter',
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
      throw normalizeThrownError('openrouter', err, params.signal);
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
        providerId: 'openrouter',
        category: 'unconfigured',
        retryable: false,
        message: 'OPENROUTER_API_KEY is not configured.',
      });
    }

    assertSafeFreeOpenRouterModel(params.model.modelId, env.freeOnly ?? true);

    const fetchFn = env.fetchImpl ?? fetch;
    const {signal, cleanup} = createTimeoutSignal(params.timeoutMs, params.signal);
    try {
      const messages = [
        {role: 'system' as const, content: params.systemPrompt},
        ...(params.messages.length > 0
          ? params.messages
          : [{role: 'user' as const, content: params.userPrompt}]),
      ];

      const res = await fetchFn(OPENROUTER_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.openrouterApiKey!.trim()}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://nexaday.app',
          'X-Title': 'NexaDay Productivity Workspace',
        },
        body: JSON.stringify({
          model: params.model.modelId,
          messages,
          max_tokens: Math.min(params.maxOutputTokens, params.model.maxOutputTokens),
          temperature: params.temperature,
          stream: true,
          provider: {
            allow_fallbacks: false,
          },
        }),
        signal,
      });

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => 'Stream failed');
        throw normalizeHttpFailure({
          providerId: 'openrouter',
          status: res.status || 502,
          bodyText: text,
          headers: res.headers,
        });
      }

      let fullText = '';
      let inputTokens = estimateTokenCount(params.systemPrompt + params.userPrompt);
      let outputTokens = 0;

      for await (const chunk of parseOpenAiSseStream(res.body, 'openrouter')) {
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
      throw normalizeThrownError('openrouter', err, params.signal);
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
        message: 'OPENROUTER_API_KEY is not configured.',
      };
    }
    try {
      await this.generate(
        {
          model,
          systemPrompt: 'Respond with OK.',
          userPrompt: 'Ping',
          messages: [{role: 'user', content: 'Ping'}],
          maxOutputTokens: 8,
          temperature: 0,
          expectJson: false,
          timeoutMs: 10000,
        },
        env
      );
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `OpenRouter reachable (${model.modelId}).`,
      };
    } catch (err) {
      const norm = normalizeThrownError('openrouter', err);
      return {
        ok: false,
        latencyMs: Date.now() - start,
        category: norm.category,
        message: norm.message,
      };
    }
  },
};
