import {DEFAULT_ADAPTERS} from './gateway.ts';
import {getProviderStatusSnapshot} from './provider-registry.ts';
import {getQuotaWindowKeys} from './quota-manager.ts';
import type {AiRuntimeEnv, AiStoreAdapter} from './types.ts';

export interface SqlQueryRunner {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
}

export async function getAiControlCenterOverview(params: {
  sql: SqlQueryRunner;
  store: AiStoreAdapter;
  env: AiRuntimeEnv;
  period: 'daily' | 'weekly' | 'monthly';
}) {
  const days = params.period === 'daily' ? 1 : params.period === 'weekly' ? 7 : 30;
  const sinceIso = new Date(Date.now() - days * 86400_000).toISOString();
  const windows = getQuotaWindowKeys();

  const [
    providersSnapshot,
    models,
    featureRoutes,
    quotasToday,
    quotasMonth,
    reqTotals,
    byProvider,
    byModel,
    byFeature,
    byTier,
    recentFailures,
    recentFallbacks,
    recentConfigAudits,
    payingSubsRow,
    ai_enabled,
    ai_emergency_shutdown,
    ai_mode,
    ai_free_only,
    ai_paid_fallback_enabled,
    ai_monthly_paid_budget_usd,
    ai_daily_global_request_cap,
    ai_daily_user_limit,
    ai_trial_allowed,
  ] = await Promise.all([
    getProviderStatusSnapshot({store: params.store, adapters: DEFAULT_ADAPTERS, env: params.env}),
    params.store.listModels(),
    params.store.listFeatureRoutes(),
    params.store.listQuotaUsageForWindow('day', windows.day),
    params.store.listQuotaUsageForWindow('month', windows.month),
    params.sql.first<{
      total: number;
      succeeded: number;
      failed: number;
      fallbacks: number;
      avg_latency: number;
      credits_charged: number;
    }>(
      `SELECT
         COUNT(*) as total,
         COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0) as succeeded,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) as failed,
         COALESCE(SUM(CASE WHEN fallback_count > 0 THEN 1 ELSE 0 END), 0) as fallbacks,
         COALESCE(AVG(latency_ms), 0) as avg_latency,
         COALESCE(SUM(credits_charged), 0) as credits_charged
       FROM ai_requests WHERE created_at >= ?`,
      [sinceIso]
    ),
    params.sql.all<{
      provider_id: string;
      attempts: number;
      succeeded: number;
      failed: number;
      avg_latency: number;
      input_tokens: number;
      output_tokens: number;
      neurons_used: number;
      estimated_cost_usd: number;
    }>(
      `SELECT
         provider_id,
         COUNT(*) as attempts,
         COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0) as succeeded,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) as failed,
         COALESCE(AVG(latency_ms), 0) as avg_latency,
         COALESCE(SUM(input_tokens), 0) as input_tokens,
         COALESCE(SUM(output_tokens), 0) as output_tokens,
         COALESCE(SUM(neurons_used), 0) as neurons_used,
         COALESCE(SUM(estimated_cost_usd), 0) as estimated_cost_usd
       FROM ai_request_attempts WHERE started_at >= ?
       GROUP BY provider_id
       ORDER BY attempts DESC`,
      [sinceIso]
    ),
    params.sql.all<{model_id: string; provider_id: string; count: number}>(
      `SELECT model_id, provider_id, COUNT(*) as count
       FROM ai_request_attempts WHERE started_at >= ? AND status = 'succeeded'
       GROUP BY model_id, provider_id
       ORDER BY count DESC`,
      [sinceIso]
    ),
    params.sql.all<{feature: string; count: number; credits_charged: number}>(
      `SELECT feature, COUNT(*) as count, COALESCE(SUM(credits_charged), 0) as credits_charged
       FROM ai_requests WHERE created_at >= ?
       GROUP BY feature ORDER BY count DESC`,
      [sinceIso]
    ),
    params.sql.all<{tier: string; count: number}>(
      `SELECT subscription_tier as tier, COUNT(*) as count
       FROM ai_requests WHERE created_at >= ?
       GROUP BY subscription_tier ORDER BY count DESC`,
      [sinceIso]
    ),
    params.sql.all<{
      id: string;
      provider_id: string;
      model_id: string;
      feature: string;
      error_category: string;
      error_summary: string;
      latency_ms: number;
      started_at: string;
    }>(
      `SELECT id, provider_id, model_id, feature, error_category, error_summary, latency_ms, started_at
       FROM ai_request_attempts
       WHERE status = 'failed'
       ORDER BY started_at DESC LIMIT 30`
    ),
    params.sql.all<{
      id: string;
      feature: string;
      from_provider_id: string;
      to_provider_id: string;
      reason_category: string;
      reason_summary: string;
      created_at: string;
    }>(
      `SELECT id, feature, from_provider_id, to_provider_id, reason_category, reason_summary, created_at
       FROM ai_fallback_events
       ORDER BY created_at DESC LIMIT 30`
    ),
    params.sql.all<{
      id: string;
      actor_user_id: string;
      action: string;
      target_type: string;
      target_id: string;
      reason: string;
      changes_json: string;
      created_at: string;
    }>('SELECT * FROM ai_config_audit_logs ORDER BY created_at DESC LIMIT 30'),
    params.sql.first<{cnt: number}>(
      "SELECT COUNT(DISTINCT user_id) as cnt FROM subscriptions WHERE status IN ('active_subscription','cancellation_scheduled') AND end_at > ?",
      [new Date().toISOString()]
    ),
    params.store.getSystemSetting('ai_enabled', true),
    params.store.getSystemSetting('ai_emergency_shutdown', false),
    params.store.getSystemSetting('ai_mode', 'multi_llm_free'),
    params.store.getSystemSetting('ai_free_only', params.env.freeOnly ?? true),
    params.store.getSystemSetting('ai_paid_fallback_enabled', params.env.paidFallbackEnabled ?? false),
    params.store.getSystemSetting('ai_monthly_paid_budget_usd', params.env.monthlyPaidBudgetUsd ?? 0),
    params.store.getSystemSetting('ai_daily_global_request_cap', 5000),
    params.store.getSystemSetting('ai_daily_user_limit', 25),
    params.store.getSystemSetting('ai_trial_allowed', true),
  ]);

  const totalReqs = Number(reqTotals?.total ?? 0);
  const fallbacksCount = Number(reqTotals?.fallbacks ?? 0);
  const estimatedPeriodCost = byProvider.reduce(
    (s, r) => s + Number(r.estimated_cost_usd || 0),
    0
  );
  const estimatedMonthCost = quotasMonth.reduce(
    (s, q) => s + Number(q.estimatedCostUsd || 0),
    0
  );
  const payingSubscribersCount = Number(payingSubsRow?.cnt ?? 0);

  const asBool = (val: unknown, fallback: boolean): boolean => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (['false', '0', 'off', 'no', 'disabled'].includes(lower)) return false;
      if (['true', '1', 'on', 'yes', 'enabled'].includes(lower)) return true;
    }
    return fallback;
  };

  return {
    period: params.period,
    providers: providersSnapshot,
    models,
    featureRoutes,
    quotasToday,
    quotasMonth,
    emergencySettings: {
      ai_enabled: asBool(ai_enabled, true),
      ai_emergency_shutdown: asBool(ai_emergency_shutdown, false),
      ai_mode,
      ai_free_only: asBool(ai_free_only, true),
      ai_paid_fallback_enabled: asBool(ai_paid_fallback_enabled, false),
      ai_monthly_paid_budget_usd: Number(ai_monthly_paid_budget_usd ?? 0),
      ai_daily_global_request_cap: Number(ai_daily_global_request_cap ?? 5000),
      ai_daily_user_limit: Number(ai_daily_user_limit ?? 25),
      ai_trial_allowed: asBool(ai_trial_allowed, true),
    },
    analytics: {
      totalRequests: totalReqs,
      successfulRequests: Number(reqTotals?.succeeded ?? 0),
      failedRequests: Number(reqTotals?.failed ?? 0),
      fallbackEventsCount: fallbacksCount,
      fallbackRatePct:
        totalReqs > 0 ? Number(((fallbacksCount / totalReqs) * 100).toFixed(1)) : 0,
      avgLatencyMs: Math.round(Number(reqTotals?.avg_latency ?? 0)),
      creditsCharged: Number(reqTotals?.credits_charged ?? 0),
      requestsByProvider: byProvider,
      requestsByModel: byModel,
      requestsByFeature: byFeature,
      requestsByTier: byTier,
      costSummary: {
        estimatedPeriodCostUsd: Number(estimatedPeriodCost.toFixed(4)),
        estimatedMonthlyCostUsd: Number(estimatedMonthCost.toFixed(4)),
        payingSubscribersCount,
        estimatedCostPerSubscriberUsd:
          payingSubscribersCount > 0
            ? Number((estimatedMonthCost / payingSubscribersCount).toFixed(4))
            : 0,
        isEstimated: true,
      },
      recentFailures,
      recentFallbacks,
      recentConfigAudits,
    },
  };
}
