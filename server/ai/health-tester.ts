import {generateId} from '../security.ts';
import {resetCircuitBreaker} from './circuit-breaker.ts';
import {DEFAULT_ADAPTERS} from './gateway.ts';
import {fetchAccessibleGroqModels} from './providers/groq.ts';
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
  if (candidateModels.length === 0) {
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
    if (res.category === 'unsupported_capability' && model.isEnabled) {
      await store.updateModel(model.id, {isEnabled: false});
      disabledInaccessibleModels.push(model.modelId);
      continue;
    }
    if (res.category === 'unconfigured' || res.category === 'auth_failure') {
      break;
    }
  }

  // If Groq failed across all registered models due to project model allowlist (404 model_not_found),
  // query Groq's /openai/v1/models endpoint to discover permitted models and register/test one.
  let discoveredGroqModels: string[] | undefined;
  if (
    !workingModel &&
    providerId === 'groq' &&
    lastResult?.category === 'unsupported_capability'
  ) {
    const accessible = await fetchAccessibleGroqModels(env);
    discoveredGroqModels = accessible;
    const now = new Date().toISOString();

    for (const modelId of accessible.slice(0, 3)) {
      const existing = models.find((m) => m.modelId === modelId);
      const targetModel: AiModelConfig = existing
        ? {...existing, isEnabled: true}
        : {
            id: generateId('mdl'),
            providerId: 'groq',
            modelId,
            displayName: `${modelId} (Groq Auto-Discovered)`,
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
            rpmLimit: 30,
            tpmLimit: 6000,
            estimatedInputCostPer1m: 0,
            estimatedOutputCostPer1m: 0,
            isEnabled: true,
            routingPriority: 1,
            featureTags: ['chat', 'task_breakdown', 'daily_schedule', 'idea_development', 'goal_development', 'habit_recommendations', 'productivity_summary'],
            updatedAt: now,
          };

      await store.upsertModel(targetModel);
      const probe = await adapter.checkHealth(targetModel, env);
      lastResult = probe;
      if (probe.ok) {
        workingModel = targetModel;
        break;
      }
    }
  }

  const now = new Date().toISOString();
  if (workingModel && lastResult?.ok) {
    // Repoint any feature routes referencing a disabled inaccessible model on this provider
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
      noteParts.push(`Disabled inaccessible model(s): ${disabledInaccessibleModels.join(', ')}.`);
    }
    return {
      ok: true,
      latencyMs: lastResult.latencyMs,
      message: noteParts.join(' '),
      testedModelId: workingModel.modelId,
      disabledInaccessibleModels,
      discoveredGroqModels,
    };
  }

  const finalCategory = lastResult?.category ?? 'server_error';
  let finalMsg = lastResult?.message || `Health check failed for ${providerId}.`;
  if (discoveredGroqModels && discoveredGroqModels.length > 0) {
    finalMsg = `${finalMsg} Permitted models on key: ${discoveredGroqModels.join(', ')}.`;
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
    discoveredGroqModels,
  };
}
