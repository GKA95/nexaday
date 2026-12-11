import {generateId} from '../security.ts';
import {recordCircuitFailure, recordCircuitSuccess} from './circuit-breaker.ts';
import {sanitizeTextForLogs} from './privacy-policy.ts';
import {
  buildSystemPrompt,
  formatWorkspaceSnapshotForPrompt,
  isStructuredOperation,
  trimMessagesForModel,
} from './prompt-manager.ts';
import {generateDeterministicLocalResponse} from './providers/local.ts';
import {recordProviderQuotaUsage} from './quota-manager.ts';
import {validateStructuredOrChatOutput, type ValidatedGatewayOutput} from './response-validator.ts';
import type {RouteCandidate, SkippedCandidate} from './router.ts';
import {
  NormalizedAiError,
  type AiAttemptSummary,
  type AiChatMessage,
  type AiOperationType,
  type AiProviderAdapter,
  type AiProviderId,
  type AiRuntimeEnv,
  type AiStoreAdapter,
  type AiWorkspaceSnapshot,
} from './types.ts';

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface FallbackExecutionResult {
  providerId: AiProviderId;
  modelId: string;
  isLocalFallback: boolean;
  fallbackUsed: boolean;
  attempts: AiAttemptSummary[];
  output: ValidatedGatewayOutput;
  inputTokens: number;
  outputTokens: number;
  neuronsUsed: number;
  estimatedCostUsd: number;
  totalLatencyMs: number;
}

export async function executeWithSequentialFallback(params: {
  requestId: string;
  userId: string;
  operationType: AiOperationType;
  topic: string;
  messages?: AiChatMessage[];
  candidates: RouteCandidate[];
  skipped: SkippedCandidate[];
  adapters: Record<AiProviderId, AiProviderAdapter>;
  store: AiStoreAdapter;
  env: AiRuntimeEnv;
  maxOutputTokens: number;
  allowWorkspaceContext: boolean;
  workspaceSnapshot?: AiWorkspaceSnapshot;
  maxRequestAttempts: number;
  requestTimeoutMs: number;
  signal?: AbortSignal;
}): Promise<FallbackExecutionResult> {
  const expectJson = isStructuredOperation(params.operationType);
  const startedAtMs = Date.now();
  const attempts: AiAttemptSummary[] = [];

  for (const skip of params.skipped) {
    attempts.push({
      providerId: skip.providerId,
      modelId: 'n/a',
      attemptNumber: 0,
      status: 'skipped',
      errorCategory: skip.reasonCategory,
      errorSummary: sanitizeTextForLogs(skip.reasonSummary),
      latencyMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      neuronsUsed: 0,
      estimatedCostUsd: 0,
    });
  }

  let attemptCounter = 0;
  let lastProviderId: AiProviderId | null = null;
  let lastErrorCategory: NormalizedAiError['category'] | null = null;
  let lastErrorSummary = '';

  const workspaceSummary =
    params.allowWorkspaceContext && params.workspaceSnapshot
      ? formatWorkspaceSnapshotForPrompt(params.workspaceSnapshot)
      : undefined;

  for (const candidate of params.candidates) {
    const {provider, model} = candidate;

    // Special-case Local Intelligence so it can use full workspaceSnapshot + operationType directly
    if (provider.id === 'local') {
      attemptCounter += 1;
      const attemptStartIso = new Date().toISOString();
      const t0 = Date.now();
      const rawLocal = generateDeterministicLocalResponse({
        operationType: params.operationType,
        topic: params.topic,
        expectJson,
        snapshot: params.workspaceSnapshot,
      });
      const validated = validateStructuredOrChatOutput({
        rawText: rawLocal,
        expectJson,
        providerId: 'local',
        operationType: params.operationType,
        isLocalFallback: true,
      });
      const latencyMs = Math.max(1, Date.now() - t0);

      if (lastProviderId && lastErrorCategory) {
        await params.store.recordFallbackEvent({
          id: generateId('aifb'),
          requestId: params.requestId,
          userId: params.userId,
          feature: params.operationType,
          fromProviderId: lastProviderId,
          toProviderId: 'local',
          reasonCategory: lastErrorCategory,
          reasonSummary: sanitizeTextForLogs(lastErrorSummary),
        });
      }

      await params.store.recordAttempt({
        id: generateId('aiatt'),
        requestId: params.requestId,
        userId: params.userId,
        feature: params.operationType,
        providerId: 'local',
        modelId: model.modelId,
        attemptNumber: attemptCounter,
        startedAt: attemptStartIso,
        completedAt: new Date().toISOString(),
        inputTokens: Math.ceil(params.topic.length / 4),
        outputTokens: Math.ceil(rawLocal.length / 4),
        neuronsUsed: 0,
        status: 'succeeded',
        latencyMs,
        estimatedCostUsd: 0,
        fallbackReason: lastErrorSummary || undefined,
      });

      attempts.push({
        providerId: 'local',
        modelId: model.modelId,
        attemptNumber: attemptCounter,
        status: 'succeeded',
        latencyMs,
        inputTokens: Math.ceil(params.topic.length / 4),
        outputTokens: Math.ceil(rawLocal.length / 4),
        neuronsUsed: 0,
        estimatedCostUsd: 0,
        fallbackReason: lastErrorSummary || undefined,
      });

      return {
        providerId: 'local',
        modelId: model.modelId,
        isLocalFallback: true,
        fallbackUsed: attemptCounter > 1 || lastProviderId !== null || params.skipped.length > 0,
        attempts,
        output: validated,
        inputTokens: Math.ceil(params.topic.length / 4),
        outputTokens: Math.ceil(rawLocal.length / 4),
        neuronsUsed: 0,
        estimatedCostUsd: 0,
        totalLatencyMs: Date.now() - startedAtMs,
      };
    }

    const adapter = params.adapters[provider.id];
    const providerModels = [model, ...(candidate.fallbackModels ?? [])];
    let modelIdx = 0;
    const maxRetriesForProvider = Math.max(
      Math.min(2, Math.max(1, provider.maxAttempts)),
      providerModels.length
    );

    for (let retry = 1; retry <= maxRetriesForProvider; retry++) {
      const activeModel = providerModels[modelIdx] ?? model;
      if (attemptCounter >= params.maxRequestAttempts) {
        break;
      }
      const elapsed = Date.now() - startedAtMs;
      const remainingBudgetMs = params.requestTimeoutMs - elapsed;
      if (remainingBudgetMs <= 600) {
        break;
      }
      if (params.signal?.aborted) {
        throw new NormalizedAiError({
          providerId: provider.id,
          category: 'timeout',
          retryable: false,
          message: 'Request aborted by caller.',
        });
      }

      attemptCounter += 1;
      const attemptStartIso = new Date().toISOString();
      const t0 = Date.now();

      if (lastProviderId && lastErrorCategory && retry === 1) {
        await params.store.recordFallbackEvent({
          id: generateId('aifb'),
          requestId: params.requestId,
          userId: params.userId,
          feature: params.operationType,
          fromProviderId: lastProviderId,
          toProviderId: provider.id,
          reasonCategory: lastErrorCategory,
          reasonSummary: sanitizeTextForLogs(lastErrorSummary),
        });
      }

      const systemPrompt =
        retry > 1 && lastErrorCategory === 'invalid_output'
          ? buildSystemPrompt({
              operationType: params.operationType,
              expectJson,
              workspaceContextSummary: workspaceSummary,
            }) + '\nCRITICAL CORRECTION: Previous output was malformed. Return strictly valid JSON only.'
          : buildSystemPrompt({
              operationType: params.operationType,
              expectJson,
              workspaceContextSummary: workspaceSummary,
            });

      const trimmed = trimMessagesForModel({
        topic: params.topic,
        messages: params.messages,
        model: activeModel,
      });

      const timeoutMs = Math.min(provider.timeoutMs, remainingBudgetMs);

      try {
        const rawRes = await adapter.generate(
          {
            model: activeModel,
            systemPrompt,
            userPrompt: trimmed.userPrompt,
            messages: trimmed.messages,
            maxOutputTokens: Math.min(params.maxOutputTokens, activeModel.maxOutputTokens),
            temperature: expectJson ? 0.35 : 0.65,
            expectJson,
            timeoutMs,
            signal: params.signal,
          },
          params.env
        );

        const validated = validateStructuredOrChatOutput({
          rawText: rawRes.text,
          expectJson,
          providerId: provider.id,
          operationType: params.operationType,
          isLocalFallback: false,
        });

        const latencyMs = Math.max(1, Date.now() - t0);
        await Promise.all([
          recordCircuitSuccess(params.store, provider.id),
          recordProviderQuotaUsage({
            store: params.store,
            providerId: provider.id,
            succeeded: true,
            inputTokens: rawRes.inputTokens,
            outputTokens: rawRes.outputTokens,
            neuronsUsed: rawRes.neuronsUsed,
            estimatedCostUsd: rawRes.estimatedCostUsd,
            isEstimated: rawRes.isEstimatedUsage,
          }),
          params.store.recordAttempt({
            id: generateId('aiatt'),
            requestId: params.requestId,
            userId: params.userId,
            feature: params.operationType,
            providerId: provider.id,
            modelId: activeModel.modelId,
            attemptNumber: attemptCounter,
            startedAt: attemptStartIso,
            completedAt: new Date().toISOString(),
            inputTokens: rawRes.inputTokens,
            outputTokens: rawRes.outputTokens,
            neuronsUsed: rawRes.neuronsUsed,
            status: 'succeeded',
            latencyMs,
            estimatedCostUsd: rawRes.estimatedCostUsd,
            fallbackReason: lastErrorSummary || undefined,
          }),
        ]);

        attempts.push({
          providerId: provider.id,
          modelId: activeModel.modelId,
          attemptNumber: attemptCounter,
          status: 'succeeded',
          latencyMs,
          inputTokens: rawRes.inputTokens,
          outputTokens: rawRes.outputTokens,
          neuronsUsed: rawRes.neuronsUsed,
          estimatedCostUsd: rawRes.estimatedCostUsd,
          fallbackReason: lastErrorSummary || undefined,
        });

        return {
          providerId: provider.id,
          modelId: activeModel.modelId,
          isLocalFallback: false,
          fallbackUsed: attemptCounter > 1 || lastProviderId !== null,
          attempts,
          output: validated,
          inputTokens: rawRes.inputTokens,
          outputTokens: rawRes.outputTokens,
          neuronsUsed: rawRes.neuronsUsed,
          estimatedCostUsd: rawRes.estimatedCostUsd,
          totalLatencyMs: Date.now() - startedAtMs,
        };
      } catch (err) {
        const norm =
          err instanceof NormalizedAiError
            ? err
            : new NormalizedAiError({
                providerId: provider.id,
                category: 'server_error',
                message: err instanceof Error ? err.message : String(err),
              });
        const latencyMs = Math.max(1, Date.now() - t0);
        const safeMsg = sanitizeTextForLogs(norm.message);

        const hasNextProviderModel =
          norm.category === 'unsupported_capability' && modelIdx + 1 < providerModels.length;

        await Promise.all([
          hasNextProviderModel
            ? Promise.resolve()
            : recordCircuitFailure({
                store: params.store,
                providerId: provider.id,
                category: norm.category,
                errorSummary: safeMsg,
                retryAfterSeconds: norm.retryAfterSeconds,
              }),
          recordProviderQuotaUsage({
            store: params.store,
            providerId: provider.id,
            succeeded: false,
            inputTokens: 0,
            outputTokens: 0,
            neuronsUsed: 0,
            estimatedCostUsd: 0,
            isEstimated: true,
          }),
          params.store.recordAttempt({
            id: generateId('aiatt'),
            requestId: params.requestId,
            userId: params.userId,
            feature: params.operationType,
            providerId: provider.id,
            modelId: activeModel.modelId,
            attemptNumber: attemptCounter,
            startedAt: attemptStartIso,
            completedAt: new Date().toISOString(),
            inputTokens: 0,
            outputTokens: 0,
            neuronsUsed: 0,
            status: 'failed',
            errorCategory: norm.category,
            errorSummary: safeMsg,
            latencyMs,
            estimatedCostUsd: 0,
          }),
        ]);

        attempts.push({
          providerId: provider.id,
          modelId: activeModel.modelId,
          attemptNumber: attemptCounter,
          status: 'failed',
          errorCategory: norm.category,
          errorSummary: safeMsg,
          latencyMs,
          inputTokens: 0,
          outputTokens: 0,
          neuronsUsed: 0,
          estimatedCostUsd: 0,
        });

        lastProviderId = provider.id;
        lastErrorCategory = norm.category;
        lastErrorSummary = `${provider.id}: ${norm.category} (${safeMsg})`;

        // Never fall back to another external provider on safety refusals or invalid user inputs
        if (norm.category === 'safety_refusal' || norm.category === 'invalid_request') {
          throw norm;
        }

        // Switch immediately to next allowed model on same provider when a model returns 404/unsupported
        if (hasNextProviderModel && Date.now() - startedAtMs + 800 < params.requestTimeoutMs) {
          modelIdx += 1;
          continue;
        }

        // Only retry same provider once if transient (timeout/network/server_error/invalid_output)
        const shouldRetrySameProvider =
          retry < maxRetriesForProvider &&
          ['timeout', 'network_error', 'server_error', 'invalid_output'].includes(norm.category) &&
          Date.now() - startedAtMs + 1500 < params.requestTimeoutMs;

        if (shouldRetrySameProvider) {
          const jitter = Math.floor(Math.random() * 120) + 120;
          await delayMs(jitter);
          continue;
        }
        break;
      }
    }
  }

  throw new NormalizedAiError({
    providerId: lastProviderId ?? 'local',
    category: lastErrorCategory ?? 'server_error',
    retryable: false,
    message: lastErrorSummary || 'All configured AI providers failed or reached limits.',
  });
}
