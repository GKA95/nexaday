import {
  NormalizedAiError,
  type AiProviderId,
  type NormalizedAiErrorCategory,
} from '../types.ts';

export function parseRetryAfterSeconds(headers: Headers): number | undefined {
  const raw = headers.get('retry-after') || headers.get('x-ratelimit-reset-requests');
  if (!raw) return undefined;
  const asNum = Number(raw);
  if (Number.isFinite(asNum) && asNum > 0) return Math.ceil(asNum);
  const asDate = Date.parse(raw);
  if (Number.isFinite(asDate)) {
    const diff = Math.ceil((asDate - Date.now()) / 1000);
    return diff > 0 ? diff : undefined;
  }
  return undefined;
}

export function createTimeoutSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('Provider request timed out'));
  }, Math.max(500, timeoutMs));

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason || new Error('Request cancelled'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export function normalizeHttpFailure(params: {
  providerId: AiProviderId;
  status: number;
  bodyText: string;
  headers?: Headers;
}): NormalizedAiError {
  const lower = params.bodyText.toLowerCase();
  const retryAfterSeconds = params.headers ? parseRetryAfterSeconds(params.headers) : undefined;

  let category: NormalizedAiErrorCategory = 'server_error';
  let retryableOverride: boolean | undefined;

  if (params.status === 401 || params.status === 403) {
    category = 'auth_failure';
    retryableOverride = false;
  } else if (
    params.status === 404 ||
    lower.includes('model_not_found') ||
    lower.includes('model_decommissioned') ||
    lower.includes('does not exist')
  ) {
    category = 'unsupported_capability';
    retryableOverride = true;
  } else if (params.status === 429) {
    category =
      lower.includes('quota') || lower.includes('insufficient_quota') || lower.includes('daily limit')
        ? 'quota_exhausted'
        : 'rate_limit';
  } else if (params.status === 402 || lower.includes('credit') || lower.includes('billing')) {
    category = 'quota_exhausted';
  } else if (params.status === 400 || params.status === 422) {
    if (lower.includes('safety') || lower.includes('policy') || lower.includes('refus')) {
      category = 'safety_refusal';
    } else {
      category = 'invalid_request';
    }
  } else if (params.status === 408 || params.status === 504) {
    category = 'timeout';
  }

  return new NormalizedAiError({
    providerId: params.providerId,
    category,
    retryable: retryableOverride,
    statusCode: params.status,
    retryAfterSeconds,
    message: `${params.providerId} HTTP ${params.status}: ${params.bodyText.slice(0, 180)}`,
  });
}

export function normalizeThrownError(
  providerId: AiProviderId,
  err: unknown,
  externalSignal?: AbortSignal
): NormalizedAiError {
  if (err instanceof NormalizedAiError) return err;
  if (externalSignal?.aborted) {
    return new NormalizedAiError({
      providerId,
      category: 'timeout',
      retryable: false,
      message: 'Request cancelled by client.',
    });
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (
    (err instanceof Error && err.name === 'AbortError') ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  ) {
    return new NormalizedAiError({
      providerId,
      category: 'timeout',
      message: `${providerId} request timed out.`,
    });
  }
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('api key') ||
    lower.includes('unauthorized') ||
    lower.includes('permission denied')
  ) {
    return new NormalizedAiError({
      providerId,
      category: 'auth_failure',
      retryable: false,
      message: `${providerId} authentication error.`,
    });
  }
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('too many requests')) {
    return new NormalizedAiError({
      providerId,
      category: 'rate_limit',
      message: `${providerId} rate limited.`,
    });
  }
  if (lower.includes('quota') || lower.includes('neuron') || lower.includes('resource_exhausted')) {
    return new NormalizedAiError({
      providerId,
      category: 'quota_exhausted',
      message: `${providerId} quota exhausted.`,
    });
  }
  if (
    lower.includes('404') ||
    lower.includes('not_found') ||
    lower.includes('is not found') ||
    lower.includes('model_not_found') ||
    lower.includes('model_decommissioned') ||
    lower.includes('not supported for generatecontent') ||
    lower.includes('does not exist')
  ) {
    return new NormalizedAiError({
      providerId,
      category: 'unsupported_capability',
      retryable: true,
      message: `${providerId} model unavailable: ${msg.slice(0, 140)}`,
    });
  }
  if (lower.includes('safety') || lower.includes('blocked')) {
    return new NormalizedAiError({
      providerId,
      category: 'safety_refusal',
      retryable: false,
      message: `${providerId} refused output due to safety policy.`,
    });
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('network') ||
    lower.includes('econn') ||
    lower.includes('enotfound')
  ) {
    return new NormalizedAiError({
      providerId,
      category: 'network_error',
      message: `${providerId} network failure: ${msg.slice(0, 140)}`,
    });
  }
  return new NormalizedAiError({
    providerId,
    category: 'server_error',
    message: `${providerId} error: ${msg.slice(0, 140)}`,
  });
}

export async function* parseOpenAiSseStream(
  body: ReadableStream<Uint8Array>,
  providerId: AiProviderId
): AsyncGenerator<{
  delta?: string;
  inputTokens?: number;
  outputTokens?: number;
}> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream: true});
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{delta?: {content?: string}; finish_reason?: string | null}>;
            usage?: {prompt_tokens?: number; completion_tokens?: number};
            x_groq?: {usage?: {prompt_tokens?: number; completion_tokens?: number}};
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) yield {delta};
          const usage = parsed.usage || parsed.x_groq?.usage;
          if (usage) {
            yield {
              inputTokens: usage.prompt_tokens ?? 0,
              outputTokens: usage.completion_tokens ?? 0,
            };
          }
        } catch {
          // Ignore malformed keepalive chunk
        }
      }
    }
  } catch (err) {
    throw normalizeThrownError(providerId, err);
  } finally {
    reader.releaseLock();
  }
}

export function estimateTokenCount(text: string): number {
  return Math.max(1, Math.ceil((text || '').length / 4));
}
