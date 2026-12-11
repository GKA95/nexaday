import {GoogleGenAI, Type} from '@google/genai';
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
  normalizeThrownError,
} from './http-utils.ts';

const GEMINI_MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export async function fetchAccessibleGeminiModels(env: AiRuntimeEnv): Promise<string[]> {
  if (!env.geminiApiKey || env.geminiApiKey.trim().length <= 8) return [];
  const fetchFn = env.fetchImpl ?? fetch;
  const {signal, cleanup} = createTimeoutSignal(6000);
  try {
    const url = `${GEMINI_MODELS_ENDPOINT}?key=${encodeURIComponent(env.geminiApiKey.trim())}`;
    const res = await fetchFn(url, {method: 'GET', signal});
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const candidates = (data.models ?? [])
      .filter(
        (m) =>
          m.name &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m) => m.name!.replace(/^models\//, ''))
      .filter(
        (id) =>
          id.startsWith('gemini-') &&
          !id.includes('embedding') &&
          !id.includes('tts') &&
          !id.includes('image') &&
          !id.includes('vision') &&
          !id.includes('robotics') &&
          !id.includes('computer-use')
      );

    const priority = [
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ];
    return [
      ...priority.filter((id) => candidates.includes(id)),
      ...candidates.filter((id) => !priority.includes(id) && id.includes('flash')),
    ];
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

function buildClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildGeminiContents(params: AiProviderGenerateParams) {
  if (params.messages.length <= 1) {
    return params.userPrompt;
  }
  return params.messages
    .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
    .join('\n\n');
}

export const geminiAdapter: AiProviderAdapter = {
  providerId: 'gemini',

  isConfigured(env: AiRuntimeEnv): boolean {
    return Boolean(env.geminiApiKey && env.geminiApiKey.trim().length > 8);
  },

  async generate(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): Promise<AiProviderGenerateResult> {
    if (!this.isConfigured(env)) {
      throw new NormalizedAiError({
        providerId: 'gemini',
        category: 'unconfigured',
        retryable: false,
        message: 'GEMINI_API_KEY is not configured.',
      });
    }

    const ai = buildClient(env.geminiApiKey!);
    const config: Record<string, unknown> = {
      systemInstruction: params.systemPrompt,
      maxOutputTokens: Math.min(params.maxOutputTokens, params.model.maxOutputTokens),
      temperature: params.temperature,
      abortSignal: params.signal,
    };

    if (params.expectJson && params.model.supportsStructuredOutput) {
      config.responseMimeType = 'application/json';
      config.responseSchema = {
        type: Type.OBJECT,
        properties: {
          suggestedTitle: {type: Type.STRING},
          summary: {type: Type.STRING},
          problemIdentified: {type: Type.STRING},
          proposedSolution: {type: Type.STRING},
          targetAudience: {type: Type.STRING},
          challenges: {type: Type.ARRAY, items: {type: Type.STRING}},
          actionSteps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: {type: Type.STRING},
                estimatedMinutes: {type: Type.INTEGER},
                priority: {type: Type.STRING},
              },
            },
          },
          validationQuestions: {type: Type.ARRAY, items: {type: Type.STRING}},
          disclaimer: {type: Type.STRING},
        },
      };
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(
            new NormalizedAiError({
              providerId: 'gemini',
              category: 'timeout',
              message: `Gemini request timed out after ${params.timeoutMs}ms.`,
            })
          );
        }, Math.max(1000, params.timeoutMs));
      });

      const response = await Promise.race([
        ai.models.generateContent({
          model: params.model.modelId,
          contents: buildGeminiContents(params),
          config,
        }),
        timeoutPromise,
      ]);

      const text = response.text ?? '';
      const inputTokens =
        response.usageMetadata?.promptTokenCount ??
        estimateTokenCount(params.systemPrompt + params.userPrompt);
      const outputTokens =
        response.usageMetadata?.candidatesTokenCount ?? estimateTokenCount(text);

      return {
        text,
        inputTokens,
        outputTokens,
        neuronsUsed: 0,
        estimatedCostUsd: 0,
        isEstimatedUsage: !response.usageMetadata,
      };
    } catch (err) {
      throw normalizeThrownError('gemini', err, params.signal);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  },

  async *generateStream(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): AsyncGenerator<AiProviderStreamChunk, void, unknown> {
    if (!this.isConfigured(env)) {
      throw new NormalizedAiError({
        providerId: 'gemini',
        category: 'unconfigured',
        retryable: false,
        message: 'GEMINI_API_KEY is not configured.',
      });
    }

    const ai = buildClient(env.geminiApiKey!);
    try {
      const stream = await ai.models.generateContentStream({
        model: params.model.modelId,
        contents: buildGeminiContents(params),
        config: {
          systemInstruction: params.systemPrompt,
          maxOutputTokens: Math.min(params.maxOutputTokens, params.model.maxOutputTokens),
          temperature: params.temperature,
          abortSignal: params.signal,
        },
      });

      let fullText = '';
      let inputTokens = estimateTokenCount(params.systemPrompt + params.userPrompt);
      let outputTokens = 0;

      for await (const chunk of stream) {
        if (params.signal?.aborted) break;
        const delta = chunk.text ?? '';
        if (delta) {
          fullText += delta;
          yield {type: 'delta', delta};
        }
        if (chunk.usageMetadata?.promptTokenCount) {
          inputTokens = chunk.usageMetadata.promptTokenCount;
        }
        if (chunk.usageMetadata?.candidatesTokenCount) {
          outputTokens = chunk.usageMetadata.candidatesTokenCount;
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
      throw normalizeThrownError('gemini', err, params.signal);
    }
  },

  async checkHealth(model, env) {
    const start = Date.now();
    if (!this.isConfigured(env)) {
      return {
        ok: false,
        latencyMs: 0,
        category: 'unconfigured',
        message: 'GEMINI_API_KEY is not configured.',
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
        message: `Gemini reachable (${model.modelId}).`,
      };
    } catch (err) {
      const norm = normalizeThrownError('gemini', err);
      return {
        ok: false,
        latencyMs: Date.now() - start,
        category: norm.category,
        message: norm.message,
      };
    }
  },
};
