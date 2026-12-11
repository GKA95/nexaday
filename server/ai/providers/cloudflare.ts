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
} from './http-utils.ts';

function estimateCloudflareNeurons(inputTokens: number, outputTokens: number): number {
  // Approximate neuron estimation for Llama 3.x free-tier monitoring (10,000 free neurons/day)
  return Math.max(5, Math.ceil(inputTokens * 0.04 + outputTokens * 0.08));
}

function extractWorkersAiText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object') {
    const obj = result as Record<string, unknown>;
    if (typeof obj.response === 'string') return obj.response;
    if (obj.result && typeof obj.result === 'object') {
      const inner = obj.result as Record<string, unknown>;
      if (typeof inner.response === 'string') return inner.response;
    }
    if (Array.isArray(obj.choices)) {
      const first = obj.choices[0] as {message?: {content?: string}} | undefined;
      if (first?.message?.content) return first.message.content;
    }
  }
  return '';
}

export const cloudflareAdapter: AiProviderAdapter = {
  providerId: 'cloudflare',

  isConfigured(env: AiRuntimeEnv): boolean {
    if (env.cloudflareAiBinding && typeof env.cloudflareAiBinding.run === 'function') {
      return true;
    }
    return Boolean(
      env.cloudflareAccountId &&
        env.cloudflareAccountId.trim().length > 8 &&
        env.cloudflareApiToken &&
        env.cloudflareApiToken.trim().length > 8
    );
  },

  async generate(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): Promise<AiProviderGenerateResult> {
    if (!this.isConfigured(env)) {
      throw new NormalizedAiError({
        providerId: 'cloudflare',
        category: 'unconfigured',
        retryable: false,
        message: 'Cloudflare Workers AI binding or credentials not configured.',
      });
    }

    const messages = [
      {role: 'system', content: params.systemPrompt},
      ...(params.messages.length > 0
        ? params.messages
        : [{role: 'user', content: params.userPrompt}]),
    ];

    const payload: Record<string, unknown> = {
      messages,
      max_tokens: Math.min(params.maxOutputTokens, params.model.maxOutputTokens),
      temperature: params.temperature,
    };

    if (env.cloudflareAiBinding && typeof env.cloudflareAiBinding.run === 'function') {
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            reject(
              new NormalizedAiError({
                providerId: 'cloudflare',
                category: 'timeout',
                message: `Cloudflare Workers AI timed out after ${params.timeoutMs}ms.`,
              })
            );
          }, Math.max(1000, params.timeoutMs));
        });

        const raw = await Promise.race([
          env.cloudflareAiBinding.run(params.model.modelId, payload),
          timeoutPromise,
        ]);

        const text = extractWorkersAiText(raw);
        const inputTokens = estimateTokenCount(params.systemPrompt + params.userPrompt);
        const outputTokens = estimateTokenCount(text);
        return {
          text,
          inputTokens,
          outputTokens,
          neuronsUsed: estimateCloudflareNeurons(inputTokens, outputTokens),
          estimatedCostUsd: 0,
          isEstimatedUsage: true,
        };
      } catch (err) {
        throw normalizeThrownError('cloudflare', err, params.signal);
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
    }

    // Node/dev REST API fallback when CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN are provided
    const fetchFn = env.fetchImpl ?? fetch;
    const {signal, cleanup} = createTimeoutSignal(params.timeoutMs, params.signal);
    try {
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${env.cloudflareAccountId!.trim()}/ai/run/${params.model.modelId}`;
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.cloudflareApiToken!.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal,
      });

      if (!res.ok) {
        const body = await res.text();
        throw normalizeHttpFailure({
          providerId: 'cloudflare',
          status: res.status,
          bodyText: body,
          headers: res.headers,
        });
      }

      const json = (await res.json()) as Record<string, unknown>;
      const text = extractWorkersAiText(json);
      const inputTokens = estimateTokenCount(params.systemPrompt + params.userPrompt);
      const outputTokens = estimateTokenCount(text);
      return {
        text,
        inputTokens,
        outputTokens,
        neuronsUsed: estimateCloudflareNeurons(inputTokens, outputTokens),
        estimatedCostUsd: 0,
        isEstimatedUsage: true,
      };
    } catch (err) {
      throw normalizeThrownError('cloudflare', err, params.signal);
    } finally {
      cleanup();
    }
  },

  async *generateStream(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): AsyncGenerator<AiProviderStreamChunk, void, unknown> {
    const result = await this.generate(params, env);
    const words = result.text.split(/(\s+)/);
    for (let i = 0; i < words.length; i += 6) {
      if (params.signal?.aborted) break;
      const chunk = words.slice(i, i + 6).join('');
      if (chunk) yield {type: 'delta', delta: chunk};
    }
    yield {
      type: 'done',
      usage: {
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        neuronsUsed: result.neuronsUsed,
        estimatedCostUsd: 0,
        isEstimatedUsage: true,
      },
    };
  },

  async checkHealth(model, env) {
    const start = Date.now();
    if (!this.isConfigured(env)) {
      return {
        ok: false,
        latencyMs: 0,
        category: 'unconfigured',
        message: 'Workers AI binding [ai] or Cloudflare REST credentials are not configured.',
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
          timeoutMs: 8000,
        },
        env
      );
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `Cloudflare Workers AI reachable (${model.modelId}).`,
      };
    } catch (err) {
      const norm = normalizeThrownError('cloudflare', err);
      return {
        ok: false,
        latencyMs: Date.now() - start,
        category: norm.category,
        message: norm.message,
      };
    }
  },
};
