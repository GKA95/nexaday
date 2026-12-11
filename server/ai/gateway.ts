import {generateId, sha256Hex} from '../security.ts';
import {recordCircuitFailure, recordCircuitSuccess} from './circuit-breaker.ts';
import {
  commitSingleCreditCharge,
  refundReservedCredits,
  reserveLogicalOperationCredits,
} from './credit-manager.ts';
import {executeWithSequentialFallback} from './fallback.ts';
import {
  classifyInputPrivacy,
  sanitizeTextForLogs,
} from './privacy-policy.ts';
import {
  buildSystemPrompt,
  formatWorkspaceSnapshotForPrompt,
  isStructuredOperation,
  trimMessagesForModel,
} from './prompt-manager.ts';
import {cloudflareAdapter} from './providers/cloudflare.ts';
import {geminiAdapter} from './providers/gemini.ts';
import {groqAdapter} from './providers/groq.ts';
import {localAdapter} from './providers/local.ts';
import {openrouterAdapter} from './providers/openrouter.ts';
import {recordProviderQuotaUsage} from './quota-manager.ts';
import {buildProviderRoutePlan} from './router.ts';
import {
  NormalizedAiError,
  type AiGatewayRequest,
  type AiGatewayResponse,
  type AiProviderAdapter,
  type AiProviderId,
  type AiRuntimeEnv,
  type AiStoreAdapter,
  type AiUserContext,
  type AiWorkspaceSnapshot,
} from './types.ts';

export const DEFAULT_ADAPTERS: Record<AiProviderId, AiProviderAdapter> = {
  groq: groqAdapter,
  gemini: geminiAdapter,
  cloudflare: cloudflareAdapter,
  openrouter: openrouterAdapter,
  local: localAdapter,
};

export interface AiGatewayDeps {
  store: AiStoreAdapter;
  env: AiRuntimeEnv;
  adapters?: Record<AiProviderId, AiProviderAdapter>;
}

function coerceBooleanSetting(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['false', '0', 'off', 'no', 'disabled'].includes(normalized)) return false;
    if (['true', '1', 'on', 'yes', 'enabled'].includes(normalized)) return true;
  }
  return fallback;
}

export async function assertGatewayAllowedForUser(params: {
  store: AiStoreAdapter;
  user: AiUserContext;
  isAdmin: boolean;
}): Promise<void> {
  const [aiEnabledRaw, emergencyShutdownRaw, trialAllowedRaw, dailyUserLimit, dailyGlobalCap] =
    await Promise.all([
      params.store.getSystemSetting<unknown>('ai_enabled', true),
      params.store.getSystemSetting<unknown>('ai_emergency_shutdown', false),
      params.store.getSystemSetting<unknown>('ai_trial_allowed', true),
      params.store.getSystemSetting<number>('ai_daily_user_limit', 25),
      params.store.getSystemSetting<number>('ai_daily_global_request_cap', 5000),
    ]);

  const aiEnabled = coerceBooleanSetting(aiEnabledRaw, true);
  const emergencyShutdown = coerceBooleanSetting(emergencyShutdownRaw, false);
  const trialAllowed = coerceBooleanSetting(trialAllowedRaw, true);

  if (!aiEnabled || emergencyShutdown) {
    throw new NormalizedAiError({
      providerId: 'local',
      category: 'unconfigured',
      retryable: false,
      message: 'AI assistant is temporarily disabled by system administration.',
    });
  }

  if (!params.isAdmin && params.user.subscriptionTier === 'trial' && !trialAllowed) {
    throw new NormalizedAiError({
      providerId: 'local',
      category: 'quota_exhausted',
      retryable: false,
      message: 'AI generation is currently restricted for trial accounts. Upgrade to Plus or Pro.',
    });
  }

  if (!params.isAdmin) {
    const dayPrefix = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
    const userDailyCount = await params.store.getUserDailyRequestCount(params.user.userId, dayPrefix);
    if (userDailyCount >= dailyUserLimit) {
      throw new NormalizedAiError({
        providerId: 'local',
        category: 'rate_limit',
        retryable: false,
        message: `Daily AI request limit (${dailyUserLimit}) reached for today.`,
      });
    }

    const dayKey = new Date().toISOString().slice(0, 10);
    const quotas = await params.store.listQuotaUsageForWindow('day', dayKey);
    const totalGlobalToday = quotas.reduce((s, q) => s + q.requestCount, 0);
    if (dailyGlobalCap > 0 && totalGlobalToday >= dailyGlobalCap) {
      throw new NormalizedAiError({
        providerId: 'local',
        category: 'quota_exhausted',
        retryable: false,
        message: 'Daily platform AI request capacity reached. Please try again tomorrow.',
      });
    }
  }
}

export async function executeAiGateway(
  deps: AiGatewayDeps,
  params: {
    user: AiUserContext;
    isAdmin: boolean;
    request: AiGatewayRequest;
    signal?: AbortSignal;
  }
): Promise<AiGatewayResponse> {
  const adapters = deps.adapters ?? DEFAULT_ADAPTERS;
  const req = params.request;
  const startedAt = Date.now();

  await assertGatewayAllowedForUser({
    store: deps.store,
    user: params.user,
    isAdmin: params.isAdmin,
  });

  const privacyEval = classifyInputPrivacy({
    topic: req.genericTopic,
    messages: req.messages,
    requestedClassification: req.privacyClassification,
    allowWorkspaceContext: Boolean(req.allowWorkspaceContext),
  });

  // Safe caching only for generic_public or non_confidential single-turn queries
  const cacheable =
    (privacyEval.classification === 'generic_public' ||
      privacyEval.classification === 'non_confidential') &&
    (!req.messages || req.messages.length <= 1) &&
    !req.conversationId &&
    !req.preferredProvider;

  let cacheKey = '';
  if (cacheable) {
    const hash = await sha256Hex(
      `${params.user.userId}:${req.operationType}:${privacyEval.classification}:${req.genericTopic.trim().toLowerCase()}`
    );
    cacheKey = `aicache_${hash.slice(0, 40)}`;
    const cached = await deps.store.getCachedResponse(cacheKey, params.user.userId);
    if (cached) {
      try {
        const parsed = JSON.parse(cached.responseJson) as AiGatewayResponse;
        return {
          ...parsed,
          operationId: req.operationId,
          cachedHit: true,
          creditsCharged: 0,
          latencyMs: Math.max(1, Date.now() - startedAt),
        };
      } catch {
        // Ignore stale cache entry
      }
    }
  }

  let workspaceSnapshot: AiWorkspaceSnapshot | undefined = req.workspaceSnapshot;
  if (!workspaceSnapshot && req.allowWorkspaceContext && params.user.aiConsentGranted) {
    workspaceSnapshot = await deps.store.getWorkspaceSnapshot(params.user.userId);
  }

  const routePlan = await buildProviderRoutePlan({
    store: deps.store,
    adapters,
    env: deps.env,
    user: params.user,
    operationType: req.operationType,
    classification: privacyEval.classification,
    allowWorkspaceContext: Boolean(req.allowWorkspaceContext),
    preferredProvider: req.preferredProvider,
    requireStreaming: false,
    requireStructured: isStructuredOperation(req.operationType),
  });

  const willRunOnlyLocal =
    routePlan.candidates.length === 1 && routePlan.candidates[0].provider.id === 'local';

  // Atomic single credit reservation (skip if request is immediately Local Intelligence)
  const reservation = await reserveLogicalOperationCredits({
    store: deps.store,
    userId: params.user.userId,
    operationId: req.operationId,
    operationType: req.operationType,
    isAdmin: params.isAdmin,
    skipReservation: willRunOnlyLocal,
  });

  if (!reservation.ok) {
    throw new NormalizedAiError({
      providerId: 'local',
      category: 'quota_exhausted',
      retryable: false,
      message: reservation.reason || 'Insufficient AI credits.',
    });
  }

  const requestId = generateId('aireq');
  await deps.store.createAiRequest({
    id: requestId,
    operationId: req.operationId,
    userId: params.user.userId,
    subscriptionTier: params.user.subscriptionTier,
    feature: req.operationType,
    privacyClassification: privacyEval.classification,
    creditsReserved: reservation.reservedAmount,
  });

  const maxAttempts = deps.env.maxRequestAttempts ?? 5;
  const requestTimeoutMs = deps.env.requestTimeoutMs ?? 28000;

  try {
    const execRes = await executeWithSequentialFallback({
      requestId,
      userId: params.user.userId,
      operationType: req.operationType,
      topic: req.genericTopic,
      messages: req.messages,
      candidates: routePlan.candidates,
      skipped: routePlan.skipped,
      adapters,
      store: deps.store,
      env: deps.env,
      maxOutputTokens: req.maxOutputTokens ?? routePlan.maxOutputTokens,
      allowWorkspaceContext: Boolean(req.allowWorkspaceContext),
      workspaceSnapshot,
      maxRequestAttempts: maxAttempts,
      requestTimeoutMs,
      signal: params.signal,
    });

    // Charge credits ONCE only if an external provider served the response; refund if local fallback served it
    let creditsCharged = 0;
    if (execRes.isLocalFallback) {
      await refundReservedCredits({
        store: deps.store,
        userId: params.user.userId,
        operationId: req.operationId,
        reservedAmount: reservation.reservedAmount,
      });
    } else {
      creditsCharged = await commitSingleCreditCharge({
        store: deps.store,
        userId: params.user.userId,
        operationId: req.operationId,
        reservedAmount: reservation.reservedAmount,
        tokensUsed: execRes.inputTokens + execRes.outputTokens,
        estimatedCostUsd: execRes.estimatedCostUsd,
      });
    }

    await deps.store.completeAiRequest({
      id: requestId,
      selectedProviderId: execRes.providerId,
      selectedModelId: execRes.modelId,
      status: 'succeeded',
      attemptCount: execRes.attempts.filter((a) => a.status !== 'skipped').length,
      fallbackCount: execRes.fallbackUsed ? 1 : 0,
      creditsCharged,
      latencyMs: execRes.totalLatencyMs,
      errorCategory: null,
      cachedHit: false,
    });

    const disclosure = execRes.isLocalFallback
      ? 'Served by NexaDay Local Intelligence (0 AI credits charged; external providers unavailable or bypassed for privacy).'
      : execRes.fallbackUsed
        ? `Powered by ${execRes.providerId} (${execRes.modelId}) via automatic fallback.`
        : `Powered by ${execRes.providerId} (${execRes.modelId}).`;

    let messageId: string | undefined;
    if (req.conversationId) {
      const conv = await deps.store.getConversation(params.user.userId, req.conversationId);
      if (conv) {
        await deps.store.appendConversationMessage({
          id: generateId('aimsg'),
          conversationId: conv.id,
          userId: params.user.userId,
          role: 'user',
          content: req.genericTopic,
          operationType: req.operationType,
          providerId: null,
          modelId: null,
          creditsUsed: 0,
          isLocalFallback: false,
          structured: null,
          privacyClassification: privacyEval.classification,
        });
        const assistantMsg = await deps.store.appendConversationMessage({
          id: generateId('aimsg'),
          conversationId: conv.id,
          userId: params.user.userId,
          role: 'assistant',
          content: execRes.output.text,
          operationType: req.operationType,
          providerId: execRes.providerId,
          modelId: execRes.modelId,
          creditsUsed: creditsCharged,
          isLocalFallback: execRes.isLocalFallback,
          structured: execRes.output.structured,
          privacyClassification: privacyEval.classification,
        });
        messageId = assistantMsg.id;
      }
    }

    const response: AiGatewayResponse = {
      ok: true,
      requestId,
      operationId: req.operationId,
      operationType: req.operationType,
      providerId: execRes.providerId,
      modelId: execRes.modelId,
      isLocalFallback: execRes.isLocalFallback,
      fallbackUsed: execRes.fallbackUsed,
      attemptsCount: execRes.attempts.filter((a) => a.status !== 'skipped').length,
      attempts: execRes.attempts,
      latencyMs: execRes.totalLatencyMs,
      cachedHit: false,
      privacyClassification: privacyEval.classification,
      creditsCharged,
      usage: {
        inputTokens: execRes.inputTokens,
        outputTokens: execRes.outputTokens,
        totalTokens: execRes.inputTokens + execRes.outputTokens,
        neuronsUsed: execRes.neuronsUsed,
        estimatedCostUsd: execRes.estimatedCostUsd,
      },
      text: execRes.output.text,
      structured: execRes.output.structured,
      disclosure,
      conversationId: req.conversationId,
      messageId,
    };

    if (cacheable && cacheKey && !execRes.isLocalFallback) {
      const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
      await deps.store.setCachedResponse({
        cacheKey,
        userId: params.user.userId,
        operationType: req.operationType,
        privacyClassification: privacyEval.classification,
        providerId: execRes.providerId,
        modelId: execRes.modelId,
        responseJson: JSON.stringify(response),
        expiresAt,
      });
    }

    return response;
  } catch (err) {
    await refundReservedCredits({
      store: deps.store,
      userId: params.user.userId,
      operationId: req.operationId,
      reservedAmount: reservation.reservedAmount,
    });
    const norm =
      err instanceof NormalizedAiError
        ? err
        : new NormalizedAiError({
            providerId: 'local',
            category: 'server_error',
            retryable: false,
            message: err instanceof Error ? err.message : 'AI generation failed.',
          });
    await deps.store.completeAiRequest({
      id: requestId,
      selectedProviderId: null,
      selectedModelId: null,
      status: 'failed',
      attemptCount: 1,
      fallbackCount: 0,
      creditsCharged: 0,
      latencyMs: Date.now() - startedAt,
      errorCategory: norm.category,
      cachedHit: false,
    });
    throw norm;
  }
}

export type GatewayStreamEvent =
  | {
      type: 'meta';
      requestId: string;
      operationId: string;
      providerId: AiProviderId;
      modelId: string;
      isLocalFallback: boolean;
      fallbackUsed: boolean;
      disclosure: string;
      privacyClassification: string;
    }
  | {type: 'delta'; delta: string}
  | {
      type: 'done';
      requestId: string;
      providerId: AiProviderId;
      modelId: string;
      isLocalFallback: boolean;
      creditsCharged: number;
      latencyMs: number;
      messageId?: string;
    }
  | {
      type: 'error';
      code: string;
      message: string;
      restartable: boolean;
      refunded: boolean;
    };

export async function* streamAiGateway(
  deps: AiGatewayDeps,
  params: {
    user: AiUserContext;
    isAdmin: boolean;
    request: AiGatewayRequest;
    signal?: AbortSignal;
  }
): AsyncGenerator<GatewayStreamEvent, void, unknown> {
  const adapters = deps.adapters ?? DEFAULT_ADAPTERS;
  const req = params.request;
  const startedAt = Date.now();

  await assertGatewayAllowedForUser({
    store: deps.store,
    user: params.user,
    isAdmin: params.isAdmin,
  });

  const privacyEval = classifyInputPrivacy({
    topic: req.genericTopic,
    messages: req.messages,
    requestedClassification: req.privacyClassification,
    allowWorkspaceContext: Boolean(req.allowWorkspaceContext),
  });

  let workspaceSnapshot: AiWorkspaceSnapshot | undefined = req.workspaceSnapshot;
  if (!workspaceSnapshot && req.allowWorkspaceContext && params.user.aiConsentGranted) {
    workspaceSnapshot = await deps.store.getWorkspaceSnapshot(params.user.userId);
  }

  const routePlan = await buildProviderRoutePlan({
    store: deps.store,
    adapters,
    env: deps.env,
    user: params.user,
    operationType: req.operationType,
    classification: privacyEval.classification,
    allowWorkspaceContext: Boolean(req.allowWorkspaceContext),
    preferredProvider: req.preferredProvider,
    requireStreaming: true,
    requireStructured: false,
  });

  const willRunOnlyLocal =
    routePlan.candidates.length === 1 && routePlan.candidates[0].provider.id === 'local';

  const reservation = await reserveLogicalOperationCredits({
    store: deps.store,
    userId: params.user.userId,
    operationId: req.operationId,
    operationType: req.operationType,
    isAdmin: params.isAdmin,
    skipReservation: willRunOnlyLocal,
  });

  if (!reservation.ok) {
    yield {
      type: 'error',
      code: 'insufficient_credits',
      message: reservation.reason || 'Insufficient AI credits.',
      restartable: false,
      refunded: false,
    };
    return;
  }

  const requestId = generateId('aireq');
  await deps.store.createAiRequest({
    id: requestId,
    operationId: req.operationId,
    userId: params.user.userId,
    subscriptionTier: params.user.subscriptionTier,
    feature: req.operationType,
    privacyClassification: privacyEval.classification,
    creditsReserved: reservation.reservedAmount,
  });

  const workspaceSummary =
    req.allowWorkspaceContext && workspaceSnapshot
      ? formatWorkspaceSnapshotForPrompt(workspaceSnapshot)
      : undefined;
  const systemPrompt = buildSystemPrompt({
    operationType: req.operationType,
    expectJson: false,
    workspaceContextSummary: workspaceSummary,
  });

  let streamStarted = false;
  let attemptNumber = 0;
  let lastProvider: AiProviderId | null = null;
  let lastErrorCategory: NormalizedAiError['category'] | null = null;
  let lastErrorMsg = '';

  const streamCandidates = routePlan.candidates.flatMap((candidate) => [
    candidate,
    ...(candidate.fallbackModels ?? []).map((fm) => ({
      provider: candidate.provider,
      model: fm,
      fallbackModels: [] as typeof candidate.fallbackModels,
    })),
  ]);

  let i = 0;
  while (i < streamCandidates.length) {
    const candidate = streamCandidates[i];
    const {provider, model} = candidate;
    if (params.signal?.aborted) break;

    attemptNumber += 1;
    const t0 = Date.now();
    const attemptStartIso = new Date().toISOString();

    if (lastProvider && lastErrorCategory && lastProvider !== provider.id) {
      await deps.store.recordFallbackEvent({
        id: generateId('aifb'),
        requestId,
        userId: params.user.userId,
        feature: req.operationType,
        fromProviderId: lastProvider,
        toProviderId: provider.id,
        reasonCategory: lastErrorCategory,
        reasonSummary: sanitizeTextForLogs(lastErrorMsg),
      });
    }

    const adapter = adapters[provider.id];
    const trimmed = trimMessagesForModel({
      topic: req.genericTopic,
      messages: req.messages,
      model,
    });

    let fullText = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let neuronsUsed = 0;
    let estimatedCostUsd = 0;

    try {
      const iterator = adapter.generateStream(
        {
          model,
          systemPrompt,
          userPrompt: trimmed.userPrompt,
          messages: trimmed.messages,
          maxOutputTokens: Math.min(req.maxOutputTokens ?? routePlan.maxOutputTokens, model.maxOutputTokens),
          temperature: 0.65,
          expectJson: false,
          timeoutMs: provider.timeoutMs,
          signal: params.signal,
        },
        deps.env
      );

      for await (const chunk of iterator) {
        if (params.signal?.aborted) break;
        if (chunk.type === 'delta' && chunk.delta) {
          if (!streamStarted) {
            streamStarted = true;
            const isLocal = provider.id === 'local';
            yield {
              type: 'meta',
              requestId,
              operationId: req.operationId,
              providerId: provider.id,
              modelId: model.modelId,
              isLocalFallback: isLocal,
              fallbackUsed: attemptNumber > 1 || lastProvider !== null,
              disclosure: isLocal
                ? 'Streaming via NexaDay Local Intelligence (0 credits).'
                : attemptNumber > 1
                  ? `Streaming via ${provider.id} (${model.modelId}) after automatic fallback.`
                  : `Streaming via ${provider.id} (${model.modelId}).`,
              privacyClassification: privacyEval.classification,
            };
          }
          fullText += chunk.delta;
          yield {type: 'delta', delta: chunk.delta};
        } else if (chunk.type === 'done' && chunk.usage) {
          inputTokens = chunk.usage.inputTokens;
          outputTokens = chunk.usage.outputTokens;
          neuronsUsed = chunk.usage.neuronsUsed;
          estimatedCostUsd = chunk.usage.estimatedCostUsd;
        }
      }

      if (params.signal?.aborted) {
        await refundReservedCredits({
          store: deps.store,
          userId: params.user.userId,
          operationId: req.operationId,
          reservedAmount: reservation.reservedAmount,
        });
        await deps.store.completeAiRequest({
          id: requestId,
          selectedProviderId: provider.id,
          selectedModelId: model.modelId,
          status: 'failed',
          attemptCount: attemptNumber,
          fallbackCount: attemptNumber > 1 ? 1 : 0,
          creditsCharged: 0,
          latencyMs: Date.now() - startedAt,
          errorCategory: 'timeout',
          cachedHit: false,
        });
        return;
      }

      if (!streamStarted) {
        throw new NormalizedAiError({
          providerId: provider.id,
          category: 'invalid_output',
          message: `Provider ${provider.id} stream closed without producing text.`,
        });
      }

      const isLocal = provider.id === 'local';
      const creditsCharged = isLocal
        ? 0
        : await commitSingleCreditCharge({
            store: deps.store,
            userId: params.user.userId,
            operationId: req.operationId,
            reservedAmount: reservation.reservedAmount,
            tokensUsed: inputTokens + outputTokens,
            estimatedCostUsd,
          });
      if (isLocal) {
        await refundReservedCredits({
          store: deps.store,
          userId: params.user.userId,
          operationId: req.operationId,
          reservedAmount: reservation.reservedAmount,
        });
      }

      await Promise.all([
        recordCircuitSuccess(deps.store, provider.id),
        recordProviderQuotaUsage({
          store: deps.store,
          providerId: provider.id,
          succeeded: true,
          inputTokens,
          outputTokens,
          neuronsUsed,
          estimatedCostUsd,
          isEstimated: true,
        }),
        deps.store.recordAttempt({
          id: generateId('aiatt'),
          requestId,
          userId: params.user.userId,
          feature: req.operationType,
          providerId: provider.id,
          modelId: model.modelId,
          attemptNumber,
          startedAt: attemptStartIso,
          completedAt: new Date().toISOString(),
          inputTokens,
          outputTokens,
          neuronsUsed,
          status: 'succeeded',
          latencyMs: Math.max(1, Date.now() - t0),
          estimatedCostUsd,
          fallbackReason: lastErrorMsg || undefined,
        }),
        deps.store.completeAiRequest({
          id: requestId,
          selectedProviderId: provider.id,
          selectedModelId: model.modelId,
          status: 'succeeded',
          attemptCount: attemptNumber,
          fallbackCount: attemptNumber > 1 ? 1 : 0,
          creditsCharged,
          latencyMs: Date.now() - startedAt,
          errorCategory: null,
          cachedHit: false,
        }),
      ]);

      let messageId: string | undefined;
      if (req.conversationId) {
        const conv = await deps.store.getConversation(params.user.userId, req.conversationId);
        if (conv) {
          await deps.store.appendConversationMessage({
            id: generateId('aimsg'),
            conversationId: conv.id,
            userId: params.user.userId,
            role: 'user',
            content: req.genericTopic,
            operationType: req.operationType,
            providerId: null,
            modelId: null,
            creditsUsed: 0,
            isLocalFallback: false,
            structured: null,
            privacyClassification: privacyEval.classification,
          });
          const msg = await deps.store.appendConversationMessage({
            id: generateId('aimsg'),
            conversationId: conv.id,
            userId: params.user.userId,
            role: 'assistant',
            content: fullText,
            operationType: req.operationType,
            providerId: provider.id,
            modelId: model.modelId,
            creditsUsed: creditsCharged,
            isLocalFallback: isLocal,
            structured: null,
            privacyClassification: privacyEval.classification,
          });
          messageId = msg.id;
        }
      }

      yield {
        type: 'done',
        requestId,
        providerId: provider.id,
        modelId: model.modelId,
        isLocalFallback: isLocal,
        creditsCharged,
        latencyMs: Date.now() - startedAt,
        messageId,
      };
      return;
    } catch (err) {
      const norm =
        err instanceof NormalizedAiError
          ? err
          : new NormalizedAiError({
              providerId: provider.id,
              category: 'server_error',
              message: err instanceof Error ? err.message : String(err),
            });

      const safeErr = sanitizeTextForLogs(norm.message);
      const nextSameProvider =
        !streamStarted &&
        norm.category === 'unsupported_capability' &&
        streamCandidates[i + 1]?.provider.id === provider.id;

      await Promise.all([
        nextSameProvider
          ? Promise.resolve()
          : recordCircuitFailure({
              store: deps.store,
              providerId: provider.id,
              category: norm.category,
              errorSummary: safeErr,
              retryAfterSeconds: norm.retryAfterSeconds,
            }),
        recordProviderQuotaUsage({
          store: deps.store,
          providerId: provider.id,
          succeeded: false,
          inputTokens: 0,
          outputTokens: 0,
          neuronsUsed: 0,
          estimatedCostUsd: 0,
          isEstimated: true,
        }),
        deps.store.recordAttempt({
          id: generateId('aiatt'),
          requestId,
          userId: params.user.userId,
          feature: req.operationType,
          providerId: provider.id,
          modelId: model.modelId,
          attemptNumber,
          startedAt: attemptStartIso,
          completedAt: new Date().toISOString(),
          inputTokens: 0,
          outputTokens: 0,
          neuronsUsed: 0,
          status: 'failed',
          errorCategory: norm.category,
          errorSummary: safeErr,
          latencyMs: Math.max(1, Date.now() - t0),
          estimatedCostUsd: 0,
        }),
      ]);

      // Never splice streams mid-response from a second provider!
      if (streamStarted) {
        await refundReservedCredits({
          store: deps.store,
          userId: params.user.userId,
          operationId: req.operationId,
          reservedAmount: reservation.reservedAmount,
        });
        await deps.store.completeAiRequest({
          id: requestId,
          selectedProviderId: provider.id,
          selectedModelId: model.modelId,
          status: 'failed',
          attemptCount: attemptNumber,
          fallbackCount: attemptNumber > 1 ? 1 : 0,
          creditsCharged: 0,
          latencyMs: Date.now() - startedAt,
          errorCategory: norm.category,
          cachedHit: false,
        });
        yield {
          type: 'error',
          code: norm.category,
          message:
            'Stream interrupted mid-response; your AI credit was refunded. Click Regenerate to retry.',
          restartable: true,
          refunded: true,
        };
        return;
      }

      lastProvider = provider.id;
      lastErrorCategory = norm.category;
      lastErrorMsg = `${provider.id}: ${norm.category} (${safeErr})`;

      if (norm.category === 'safety_refusal' || norm.category === 'invalid_request') {
        break;
      }

      if (nextSameProvider) {
        i += 1;
        continue;
      }

      // Skip remaining fallbackModels on this provider when failure wasn't unsupported_capability
      while (streamCandidates[i + 1]?.provider.id === provider.id) {
        i += 1;
      }
      i += 1;
    }
  }

  await refundReservedCredits({
    store: deps.store,
    userId: params.user.userId,
    operationId: req.operationId,
    reservedAmount: reservation.reservedAmount,
  });
  await deps.store.completeAiRequest({
    id: requestId,
    selectedProviderId: null,
    selectedModelId: null,
    status: 'failed',
    attemptCount: attemptNumber,
    fallbackCount: 0,
    creditsCharged: 0,
    latencyMs: Date.now() - startedAt,
    errorCategory: lastErrorCategory ?? 'server_error',
    cachedHit: false,
  });
  yield {
    type: 'error',
    code: lastErrorCategory ?? 'server_error',
    message: lastErrorMsg || 'Unable to stream response right now; credits refunded.',
    restartable: true,
    refunded: true,
  };
}
