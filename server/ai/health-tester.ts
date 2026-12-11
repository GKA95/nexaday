import {generateId} from '../security.ts';
import {resetCircuitBreaker} from './circuit-breaker.ts';
import {DEFAULT_ADAPTERS} from './gateway.ts';
import {fetchAccessibleGeminiModels} from './providers/gemini.ts';
import {fetchAccessibleGroqModels} from './providers/groq.ts';
import {fetchAccessibleOpenRouterFreeModels} from './providers/openrouter.ts';
import type {
  AiModelConfig,
  AiProviderId,
  AiRuntimeEnv,
  AiStoreAdapter,
  NormalizedAiErrorCategory,
} from './types.ts';

export interface ProviderHealthCheckResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  category?: NormalizedAiErrorCategory;
  testedModelId?: string;
  disabledInaccessibleModels?: string[];
  discoveredGroqModels?: string[];
  discoveredModels?: string[];
}

export async function runProviderHealthCheckWithSelfHeal(params: {
  providerId: AiProviderId;
  store: AiStoreAdapter;
  env: AiRuntimeEnv;
}): Promise<ProviderHealthCheckResult> {
  const {providerId, store, env} = params;
  const models = (await store.listModels(providerId)).sort(
    (a, b) => a.routingPriority - b.routingPriority
  );
  const enabledModels = models.filter((m) => m.isEnabled);
  const candidateModels = enabledModels.length > 0 ? enabledModels : models;
  if (
    candidateModels.length === 0 &&
    providerId !== 'groq' &&
    providerId !== 'openrouter' &&
    providerId !== 'gemini'
  ) {
    return {
      ok: false,
      latencyMs: 0,
      category: 'unsupported_capability',
      message: `No models registered for provider ${providerId}.`,
    };
  }

  const adapter = DEFAULT_ADAPTERS[providerId];
  const disabledInaccessibleModels: string[] = [];
  let workingModel: AiModelConfig | null = null;
  let lastResult: {
    ok: boolean;
    latencyMs: number;
    message: string;
    category?: NormalizedAiErrorCategory;
  } | null = null;

  for (const model of candidateModels) {
    const res = await adapter.checkHealth(model, env);
    lastResult = res;
    if (res.ok) {
      workingModel = model;
      break;
    }
    if (res.category === 'unsupported_capability') {
      if (model.isEnabled) {
        await store.updateModel(model.id, {isEnabled: false});
        disabledInaccessibleModels.push(model.modelId);
      }
      continue;
    }
    if (res.category === 'unconfigured' || res.category === 'auth_failure') {
      break;
    }
  }

  // If Groq or OpenRouter failed across all registered models due to model allowlist/slug rotation (404),
  // query the provider's /models endpoint to discover active free models and register/test one.
  let discoveredModels: string[] | undefined;
  if (
    !workingModel &&
    (providerId === 'groq' || providerId === 'openrouter' || providerId === 'gemini') &&
    (lastResult?.category === 'unsupported_capability' || candidateModels.length === 0) &&
    adapter.isConfigured(env)
  ) {
    const accessible =
      providerId === 'groq'
        ? await fetchAccessibleGroqModels(env)
        : providerId === 'gemini'
          ? await fetchAccessibleGeminiModels(env)
          : await fetchAccessibleOpenRouterFreeModels(env);
    discoveredModels = accessible;
    const now = new Date().toISOString();

    for (const [idx, modelId] of accessible.slice(0, 4).entries()) {
      const existing = models.find((m) => m.modelId === modelId);
      const targetModel: AiModelConfig = existing
        ? {...existing, isEnabled: true, routingPriority: idx + 1, updatedAt: now}
        : {
            id: generateId('mdl'),
            providerId,
            modelId,
            displayName:
              providerId === 'groq'
                ? `${modelId} (Groq Auto-Discovered)`
                : providerId === 'gemini'
                  ? `${modelId} (Gemini Auto-Discovered)`
                  : `${modelId} (OpenRouter Free Auto-Discovered)`,
            capabilities: ['chat', 'structured_output', 'streaming', 'planning', 'summarization'],
            contextWindow: 65536,
            maxInputTokens: 16384,
            maxOutputTokens: 1600,
            supportsStructuredOutput: true,
            supportsStreaming: true,
            isFreeTier: true,
            isCommercialUseAllowed: true,
            privacyTier: 'restricted',
            regionalAvailability: 'global',
            rpmLimit: providerId === 'groq' ? 30 : 20,
            tpmLimit: providerId === 'groq' ? 6000 : 30000,
            estimatedInputCostPer1m: 0,
            estimatedOutputCostPer1m: 0,
            isEnabled: true,
            routingPriority: idx + 1,
            featureTags: [
              'chat',
              'task_breakdown',
              'daily_schedule',
              'idea_development',
              'goal_development',
              'habit_recommendations',
              'productivity_summary',
            ],
            updatedAt: now,
          };

      await store.upsertModel(targetModel);
      const probe = await adapter.checkHealth(targetModel, env);
      lastResult = probe;
      if (probe.ok) {
        workingModel = targetModel;
        break;
      }
      if (probe.category === 'unsupported_capability') {
        await store.updateModel(targetModel.id, {isEnabled: false});
      }
    }
  }

  const now = new Date().toISOString();
  if (workingModel && lastResult?.ok) {
    if (disabledInaccessibleModels.length > 0) {
      const routes = await store.listFeatureRoutes();
      for (const route of routes) {
        if (
          route.preferredProviderId === providerId &&
          route.preferredModelId &&
          disabledInaccessibleModels.includes(route.preferredModelId)
        ) {
          await store.upsertFeatureRoute({
            ...route,
            preferredModelId: workingModel.modelId,
            updatedAt: now,
          });
        }
      }
    }

    await resetCircuitBreaker(store, providerId);
    await store.updateProvider(providerId, {
      healthStatus: 'available',
      lastHealthAt: now,
      lastErrorCategory: null,
      lastErrorMessage: null,
      updatedAt: now,
    });

    const noteParts: string[] = [lastResult.message];
    if (disabledInaccessibleModels.length > 0) {
      noteParts.push(`Disabled unavailable model(s): ${disabledInaccessibleModels.join(', ')}.`);
    }
    return {
      ok: true,
      latencyMs: lastResult.latencyMs,
      message: noteParts.join(' '),
      testedModelId: workingModel.modelId,
      disabledInaccessibleModels,
      discoveredGroqModels: providerId === 'groq' ? discoveredModels : undefined,
      discoveredModels,
    };
  }

  const finalCategory = lastResult?.category ?? 'server_error';
  let finalMsg = lastResult?.message || `Health check failed for ${providerId}.`;
  if (discoveredModels && discoveredModels.length > 0) {
    finalMsg = `${finalMsg} Discovered candidate models: ${discoveredModels.slice(0, 6).join(', ')}.`;
  }

  await store.updateProvider(providerId, {
    healthStatus: finalCategory === 'unconfigured' ? 'unconfigured' : 'degraded',
    lastHealthAt: now,
    lastErrorCategory: finalCategory,
    lastErrorMessage: finalMsg.slice(0, 220),
    updatedAt: now,
  });

  return {
    ok: false,
    latencyMs: lastResult?.latencyMs ?? 0,
    category: finalCategory,
    message: finalMsg,
    disabledInaccessibleModels,
    discoveredGroqModels: providerId === 'groq' ? discoveredModels : undefined,
    discoveredModels,
  };
}
