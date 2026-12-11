import {canAttemptCircuit} from './circuit-breaker.ts';
import {selectModelsForProviderAndFeature} from './model-registry.ts';
import {evaluateProviderPrivacyEligibility} from './privacy-policy.ts';
import {sortProvidersByEffectivePriority} from './provider-registry.ts';
import {evaluateProviderQuotaAndCost} from './quota-manager.ts';
import type {
  AiModelConfig,
  AiOperationType,
  AiProviderAdapter,
  AiProviderConfig,
  AiProviderId,
  AiRuntimeEnv,
  AiStoreAdapter,
  AiUserContext,
  NormalizedAiErrorCategory,
  PrivacyClassification,
} from './types.ts';

export interface RouteCandidate {
  provider: AiProviderConfig;
  model: AiModelConfig;
  fallbackModels?: AiModelConfig[];
}

export interface SkippedCandidate {
  providerId: AiProviderId;
  reasonCategory: NormalizedAiErrorCategory;
  reasonSummary: string;
}

export interface RoutePlanResult {
  candidates: RouteCandidate[];
  skipped: SkippedCandidate[];
  allowFallback: boolean;
  maxOutputTokens: number;
}

export async function buildProviderRoutePlan(params: {
  store: AiStoreAdapter;
  adapters: Record<AiProviderId, AiProviderAdapter>;
  env: AiRuntimeEnv;
  user: AiUserContext;
  operationType: AiOperationType;
  classification: PrivacyClassification;
  allowWorkspaceContext: boolean;
  preferredProvider?: AiProviderId;
  requireStreaming: boolean;
  requireStructured: boolean;
}): Promise<RoutePlanResult> {
  const [providers, models, policies, featureRoute, aiMode, freeOnlySetting, maxOutDefault] =
    await Promise.all([
      params.store.listProviders(),
      params.store.listModels(),
      params.store.listPrivacyPolicies(),
      params.store.getFeatureRoute(params.operationType),
      params.store.getSystemSetting<string>('ai_mode', 'multi_llm_free'),
      params.store.getSystemSetting<boolean>('ai_free_only', params.env.freeOnly ?? true),
      params.store.getSystemSetting<number>(
        'ai_default_max_output_tokens',
        params.env.defaultMaxOutputTokens ?? 1400
      ),
    ]);

  const policyMap = new Map(policies.map((p) => [p.providerId, p]));
  const allowFallback = featureRoute?.allowFallback ?? true;
  const maxOutputTokens = featureRoute?.maxOutputTokens ?? maxOutDefault;

  // Offline-only or sensitive personal data forces Local Intelligence directly
  if (aiMode === 'offline_only' || params.classification === 'sensitive_personal') {
    const localProvider = providers.find((p) => p.id === 'local');
    const localModel = models.find((m) => m.providerId === 'local' && m.isEnabled);
    const skipped: SkippedCandidate[] =
      params.classification === 'sensitive_personal'
        ? [
            {
              providerId: 'groq',
              reasonCategory: 'privacy_blocked',
              reasonSummary:
                'Sensitive personal data/journals/PII stayed inside NexaDay Local Intelligence.',
            },
          ]
        : [];
    return {
      candidates:
        localProvider && localModel ? [{provider: localProvider, model: localModel}] : [],
      skipped,
      allowFallback: true,
      maxOutputTokens,
    };
  }

  const orderedProviders = sortProvidersByEffectivePriority(
    providers,
    params.env,
    featureRoute?.preferredProviderId ?? null,
    params.preferredProvider ?? null
  );

  const candidates: RouteCandidate[] = [];
  const skipped: SkippedCandidate[] = [];

  for (const provider of orderedProviders) {
    if (!provider.isEnabled) {
      skipped.push({
        providerId: provider.id,
        reasonCategory: 'unconfigured',
        reasonSummary: `Provider ${provider.id} is disabled by administrator.`,
      });
      continue;
    }

    const adapter = params.adapters[provider.id];
    if (!adapter || !adapter.isConfigured(params.env)) {
      skipped.push({
        providerId: provider.id,
        reasonCategory: 'unconfigured',
        reasonSummary: `Provider ${provider.id} credentials/binding not configured.`,
      });
      continue;
    }

    const circuit = await canAttemptCircuit(params.store, provider.id);
    if (!circuit.allowed) {
      skipped.push({
        providerId: provider.id,
        reasonCategory: 'circuit_open',
        reasonSummary: circuit.reason || `Circuit breaker open for ${provider.id}.`,
      });
      continue;
    }

    const privacy = evaluateProviderPrivacyEligibility({
      providerId: provider.id,
      policy: policyMap.get(provider.id) ?? null,
      classification: params.classification,
      user: params.user,
      allowWorkspaceContext: params.allowWorkspaceContext,
    });
    if (!privacy.eligible) {
      skipped.push({
        providerId: provider.id,
        reasonCategory: 'privacy_blocked',
        reasonSummary: privacy.reason || `Privacy policy excluded ${provider.id}.`,
      });
      continue;
    }

    const preferredModelForProvider =
      featureRoute?.preferredProviderId === provider.id ? featureRoute.preferredModelId : null;
    const eligibleModels = selectModelsForProviderAndFeature({
      models,
      providerId: provider.id,
      operationType: params.operationType,
      preferredModelId: preferredModelForProvider,
      requireFreeTier: freeOnlySetting || provider.isFreeTierOnly || !provider.allowPaidModels,
      requireStreaming: params.requireStreaming,
      requireStructured: params.requireStructured,
    });

    const chosenModel = eligibleModels[0];
    if (!chosenModel) {
      skipped.push({
        providerId: provider.id,
        reasonCategory: 'unsupported_capability',
        reasonSummary: `No eligible free model on ${provider.id} for ${params.operationType}.`,
      });
      continue;
    }

    const quota = await evaluateProviderQuotaAndCost({
      store: params.store,
      provider,
      model: chosenModel,
      env: params.env,
    });
    if (!quota.allowed) {
      skipped.push({
        providerId: provider.id,
        reasonCategory: quota.category || 'quota_exhausted',
        reasonSummary: quota.reason || `Quota exceeded for ${provider.id}.`,
      });
      continue;
    }

    candidates.push({
      provider,
      model: chosenModel,
      fallbackModels: eligibleModels.slice(1, 4),
    });
    if (!allowFallback && provider.id !== 'local') {
      break;
    }
  }

  return {
    candidates,
    skipped,
    allowFallback,
    maxOutputTokens,
  };
}
