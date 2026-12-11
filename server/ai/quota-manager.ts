import type {
  AiModelConfig,
  AiProviderConfig,
  AiProviderId,
  AiRuntimeEnv,
  AiStoreAdapter,
} from './types.ts';

export function getQuotaWindowKeys(now = new Date()) {
  const iso = now.toISOString();
  return {
    minute: iso.slice(0, 16), // YYYY-MM-DDTHH:MM
    day: iso.slice(0, 10), // YYYY-MM-DD
    month: iso.slice(0, 7), // YYYY-MM
  };
}

export interface CostAndQuotaGuardResult {
  allowed: boolean;
  reason?: string;
  category?: 'quota_exhausted' | 'rate_limit' | 'paid_blocked';
}

export async function evaluateProviderQuotaAndCost(params: {
  store: AiStoreAdapter;
  provider: AiProviderConfig;
  model: AiModelConfig;
  env: AiRuntimeEnv;
  now?: Date;
}): Promise<CostAndQuotaGuardResult> {
  if (params.provider.id === 'local') {
    return {allowed: true};
  }

  const freeOnlySetting = await params.store.getSystemSetting<boolean>(
    'ai_free_only',
    params.env.freeOnly ?? true
  );
  const paidFallbackEnabled = await params.store.getSystemSetting<boolean>(
    'ai_paid_fallback_enabled',
    params.env.paidFallbackEnabled ?? false
  );
  const globalMonthlyBudget = await params.store.getSystemSetting<number>(
    'ai_monthly_paid_budget_usd',
    params.env.monthlyPaidBudgetUsd ?? 0
  );

  // Strict Paid-Usage Prevention
  const isPaidModel =
    !params.model.isFreeTier ||
    params.model.estimatedInputCostPer1m > 0 ||
    params.model.estimatedOutputCostPer1m > 0;

  if (isPaidModel) {
    if (freeOnlySetting || !paidFallbackEnabled || !params.provider.allowPaidModels || globalMonthlyBudget <= 0) {
      return {
        allowed: false,
        category: 'paid_blocked',
        reason: `Paid model ${params.model.modelId} blocked by free-tier-only cost guardrail.`,
      };
    }
  }

  const windows = getQuotaWindowKeys(params.now);
  const [minUsage, dayUsage, monthUsage] = await Promise.all([
    params.store.getQuotaUsage(params.provider.id, 'minute', windows.minute),
    params.store.getQuotaUsage(params.provider.id, 'day', windows.day),
    params.store.getQuotaUsage(params.provider.id, 'month', windows.month),
  ]);

  const effectiveRpm = Math.min(params.provider.rateLimitRpm, params.model.rpmLimit || params.provider.rateLimitRpm);
  if (effectiveRpm > 0 && minUsage.requestCount >= effectiveRpm) {
    return {
      allowed: false,
      category: 'rate_limit',
      reason: `Provider ${params.provider.id} reached per-minute request cap (${effectiveRpm} RPM).`,
    };
  }

  const effectiveTpm = Math.min(params.provider.tokenLimitTpm, params.model.tpmLimit || params.provider.tokenLimitTpm);
  if (effectiveTpm > 0 && minUsage.inputTokens + minUsage.outputTokens >= effectiveTpm) {
    return {
      allowed: false,
      category: 'rate_limit',
      reason: `Provider ${params.provider.id} reached per-minute token cap (${effectiveTpm} TPM).`,
    };
  }

  if (params.provider.rateLimitRpd > 0 && dayUsage.requestCount >= params.provider.rateLimitRpd) {
    return {
      allowed: false,
      category: 'quota_exhausted',
      reason: `Provider ${params.provider.id} reached daily request limit (${params.provider.rateLimitRpd} RPD).`,
    };
  }

  if (
    params.provider.tokenLimitTpd > 0 &&
    dayUsage.inputTokens + dayUsage.outputTokens >= params.provider.tokenLimitTpd
  ) {
    return {
      allowed: false,
      category: 'quota_exhausted',
      reason: `Provider ${params.provider.id} reached daily token cap (${params.provider.tokenLimitTpd} TPD).`,
    };
  }

  if (
    params.provider.id === 'cloudflare' &&
    params.provider.dailyNeuronLimit > 0 &&
    dayUsage.neuronsUsed >= params.provider.dailyNeuronLimit
  ) {
    return {
      allowed: false,
      category: 'quota_exhausted',
      reason: `Cloudflare Workers AI reached daily free neuron budget (${params.provider.dailyNeuronLimit}).`,
    };
  }

  if (
    isPaidModel &&
    params.provider.monthlyBudgetUsd > 0 &&
    monthUsage.estimatedCostUsd >= params.provider.monthlyBudgetUsd
  ) {
    return {
      allowed: false,
      category: 'paid_blocked',
      reason: `Provider ${params.provider.id} reached monthly spend budget ($${params.provider.monthlyBudgetUsd}).`,
    };
  }

  if (isPaidModel && globalMonthlyBudget > 0) {
    const allMonth = await storeTotalMonthlySpend(params.store, windows.month);
    if (allMonth >= globalMonthlyBudget) {
      return {
        allowed: false,
        category: 'paid_blocked',
        reason: `Global monthly AI paid budget ($${globalMonthlyBudget}) reached.`,
      };
    }
  }

  return {allowed: true};
}

async function storeTotalMonthlySpend(store: AiStoreAdapter, monthKey: string): Promise<number> {
  const rows = await store.listQuotaUsageForWindow('month', monthKey);
  return rows.reduce((sum, r) => sum + (r.estimatedCostUsd || 0), 0);
}

export async function recordProviderQuotaUsage(params: {
  store: AiStoreAdapter;
  providerId: AiProviderId;
  succeeded: boolean;
  inputTokens: number;
  outputTokens: number;
  neuronsUsed: number;
  estimatedCostUsd: number;
  isEstimated: boolean;
  now?: Date;
}): Promise<void> {
  const windows = getQuotaWindowKeys(params.now);
  const failedDelta = params.succeeded ? 0 : 1;
  await Promise.all([
    params.store.incrementQuotaUsage({
      providerId: params.providerId,
      windowType: 'minute',
      windowKey: windows.minute,
      requestsDelta: 1,
      failedDelta,
      inputTokensDelta: params.inputTokens,
      outputTokensDelta: params.outputTokens,
      neuronsDelta: params.neuronsUsed,
      estimatedCostDelta: params.estimatedCostUsd,
      isEstimated: params.isEstimated,
    }),
    params.store.incrementQuotaUsage({
      providerId: params.providerId,
      windowType: 'day',
      windowKey: windows.day,
      requestsDelta: 1,
      failedDelta,
      inputTokensDelta: params.inputTokens,
      outputTokensDelta: params.outputTokens,
      neuronsDelta: params.neuronsUsed,
      estimatedCostDelta: params.estimatedCostUsd,
      isEstimated: params.isEstimated,
    }),
    params.store.incrementQuotaUsage({
      providerId: params.providerId,
      windowType: 'month',
      windowKey: windows.month,
      requestsDelta: 1,
      failedDelta,
      inputTokensDelta: params.inputTokens,
      outputTokensDelta: params.outputTokens,
      neuronsDelta: params.neuronsUsed,
      estimatedCostDelta: params.estimatedCostUsd,
      isEstimated: params.isEstimated,
    }),
  ]);
}
