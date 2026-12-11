import React, {useCallback, useEffect, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Gift,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  XCircle,
} from 'lucide-react';
import {apiFetch} from '../../lib/api';

type ControlSubTab = 'analytics' | 'providers' | 'models' | 'privacy' | 'emergency';
type PeriodFilter = 'daily' | 'weekly' | 'monthly';

interface ProviderRow {
  id: string;
  displayName: string;
  isEnabled: boolean;
  isConfigured: boolean;
  effectiveStatus: string;
  routingPriority: number;
  isFreeTierOnly: boolean;
  allowPaidModels: boolean;
  rateLimitRpm: number;
  rateLimitRpd: number;
  tokenLimitTpm: number;
  tokenLimitTpd: number;
  dailyNeuronLimit: number;
  monthlyBudgetUsd: number;
  timeoutMs?: number;
  breakerState: string;
  failureCount: number;
  openUntil: string | null;
  retryAfterUntil: string | null;
  circuitBreaker?: {
    state: string;
    failureCount: number;
    openUntil: string | null;
    retryAfterUntil: string | null;
  } | null;
  lastErrorCategory: string | null;
  lastErrorMessage: string | null;
  privacyPolicy: {
    providerId: string;
    termsSummary: string;
    commercialUsePermitted: boolean;
    dataRetentionPolicy: string;
    trainsOnData: boolean;
    regionalRestrictions: string;
    ageRestrictionMin: number;
    privacySettingsNotes: string;
    approvedClassifications: string[];
    isReviewedApproved: boolean;
    reviewedBy: string | null;
    reviewedAt: string | null;
  } | null;
}

interface ModelRow {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  capabilities: string[];
  maxOutputTokens: number;
  supportsStructuredOutput: boolean;
  supportsStreaming: boolean;
  isFreeTier: boolean;
  isCommercialUseAllowed: boolean;
  rpmLimit: number;
  tpmLimit: number;
  isEnabled: boolean;
  routingPriority: number;
}

interface FeatureRouteRow {
  operationType: string;
  preferredProviderId: string | null;
  preferredModelId: string | null;
  allowFallback: boolean;
  maxOutputTokens: number;
  creditCost: number;
}

interface QuotaRow {
  providerId: string;
  windowType: string;
  windowKey: string;
  requestCount: number;
  failedCount: number;
  inputTokens: number;
  outputTokens: number;
  neuronsUsed: number;
  estimatedCostUsd: number;
  isEstimated: boolean;
}

interface AiOverviewResponse {
  period: PeriodFilter;
  providers: ProviderRow[];
  models: ModelRow[];
  featureRoutes: FeatureRouteRow[];
  quotasToday: QuotaRow[];
  quotasMonth: QuotaRow[];
  emergencySettings: {
    ai_enabled: boolean;
    ai_emergency_shutdown: boolean;
    ai_mode: 'multi_llm_free' | 'offline_only';
    ai_free_only: boolean;
    ai_paid_fallback_enabled: boolean;
    ai_monthly_paid_budget_usd: number;
    ai_daily_global_request_cap: number;
    ai_daily_user_limit: number;
    ai_trial_allowed: boolean;
  };
  analytics: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    fallbackEventsCount: number;
    fallbackRatePct: number;
    avgLatencyMs: number;
    creditsCharged: number;
    requestsByProvider: Array<{
      provider_id: string;
      attempts: number;
      succeeded: number;
      failed: number;
      avg_latency: number;
      input_tokens: number;
      output_tokens: number;
      neurons_used: number;
      estimated_cost_usd: number;
    }>;
    requestsByModel: Array<{model_id: string; provider_id: string; count: number}>;
    requestsByFeature: Array<{feature: string; count: number; credits_charged: number}>;
    requestsByTier: Array<{tier: string; count: number}>;
    costSummary: {
      estimatedPeriodCostUsd: number;
      estimatedMonthlyCostUsd: number;
      payingSubscribersCount: number;
      estimatedCostPerSubscriberUsd: number;
      isEstimated: boolean;
    };
    recentFailures: Array<{
      id: string;
      provider_id: string;
      model_id: string;
      feature: string;
      error_category: string;
      error_summary: string;
      latency_ms: number;
      started_at: string;
    }>;
    recentFallbacks: Array<{
      id: string;
      feature: string;
      from_provider_id: string;
      to_provider_id: string;
      reason_category: string;
      reason_summary: string;
      created_at: string;
    }>;
    recentConfigAudits: Array<{
      id: string;
      actor_user_id: string;
      action: string;
      target_type: string;
      target_id: string;
      reason: string;
      created_at: string;
    }>;
  };
}

const PRIVACY_CLASSIFICATIONS = [
  'generic_public',
  'non_confidential',
  'personal_productivity',
  'confidential_business',
  'private_academic',
] as const;

export const AdminAiControlCenter: React.FC<{
  onFeedback: (msg: string) => void;
}> = ({onFeedback}) => {
  const [subTab, setSubTab] = useState<ControlSubTab>('analytics');
  const [period, setPeriod] = useState<PeriodFilter>('daily');
  const [data, setData] = useState<AiOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, {ok: boolean; latencyMs: number; message: string}>
  >({});

  // Add model form
  const [newModel, setNewModel] = useState({
    providerId: 'groq' as 'groq' | 'gemini' | 'cloudflare' | 'openrouter' | 'local',
    modelId: '',
    displayName: '',
    isFreeTier: true,
    isCommercialUseAllowed: true,
    routingPriority: 15,
    maxOutputTokens: 1600,
    rpmLimit: 30,
    tpmLimit: 6000,
  });

  // Emergency form state
  const [budgetInput, setBudgetInput] = useState('0');
  const [globalCapInput, setGlobalCapInput] = useState('5000');
  const [userCapInput, setUserCapInput] = useState('25');

  // Grant credits form
  const [grantForm, setGrantForm] = useState({
    userId: '',
    bucket: 'promotional' as 'monthly' | 'promotional' | 'purchased',
    amount: 50,
    expiresInDays: 30,
    reason: 'Promotional support grant',
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AiOverviewResponse>(`/api/admin/ai/overview?period=${period}`);
      setData(res);
      setBudgetInput(String(res.emergencySettings.ai_monthly_paid_budget_usd ?? 0));
      setGlobalCapInput(String(res.emergencySettings.ai_daily_global_request_cap ?? 5000));
      setUserCapInput(String(res.emergencySettings.ai_daily_user_limit ?? 25));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load AI Control Center.');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const updateEmergency = async (patch: Record<string, unknown>, message: string) => {
    setBusyId('emergency');
    try {
      await apiFetch('/api/admin/ai/emergency', {
        method: 'POST',
        body: JSON.stringify({...patch, reason: message}),
      });
      onFeedback(message);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update AI governance setting.');
    } finally {
      setBusyId(null);
    }
  };

  const updateProvider = async (
    providerId: string,
    patch: Record<string, unknown>,
    message: string
  ) => {
    setBusyId(`prov_${providerId}`);
    try {
      await apiFetch(`/api/admin/ai/providers/${providerId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onFeedback(message);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update provider.');
    } finally {
      setBusyId(null);
    }
  };

  const testProvider = async (providerId: string) => {
    setBusyId(`test_${providerId}`);
    try {
      const res = await apiFetch<{ok: boolean; latencyMs: number; message: string}>(
        `/api/admin/ai/providers/${providerId}/test`,
        {method: 'POST'}
      );
      setTestResults((prev) => ({...prev, [providerId]: res}));
      onFeedback(`${providerId} check: ${res.message} (${res.latencyMs}ms)`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connectivity test failed.');
    } finally {
      setBusyId(null);
    }
  };

  const resetBreaker = async (providerId: string) => {
    setBusyId(`brk_${providerId}`);
    try {
      await apiFetch(`/api/admin/ai/providers/${providerId}/reset-breaker`, {method: 'POST'});
      onFeedback(`Circuit breaker reset for ${providerId}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset circuit breaker.');
    } finally {
      setBusyId(null);
    }
  };

  const createModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModel.modelId.trim() || !newModel.displayName.trim()) return;
    setBusyId('add_model');
    try {
      await apiFetch('/api/admin/ai/models', {
        method: 'POST',
        body: JSON.stringify(newModel),
      });
      setNewModel({...newModel, modelId: '', displayName: ''});
      onFeedback(`Registered model ${newModel.modelId}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add model.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleModel = async (model: ModelRow, patch: Record<string, unknown>, message: string) => {
    setBusyId(`mdl_${model.id}`);
    try {
      await apiFetch(`/api/admin/ai/models/${model.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onFeedback(message);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update model.');
    } finally {
      setBusyId(null);
    }
  };

  const updateFeatureRoute = async (
    operationType: string,
    patch: Record<string, unknown>,
    message: string
  ) => {
    setBusyId(`rt_${operationType}`);
    try {
      await apiFetch(`/api/admin/ai/feature-routes/${operationType}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onFeedback(message);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update feature route.');
    } finally {
      setBusyId(null);
    }
  };

  const updatePrivacy = async (
    providerId: string,
    patch: Record<string, unknown>,
    message: string
  ) => {
    setBusyId(`priv_${providerId}`);
    try {
      await apiFetch(`/api/admin/ai/privacy/${providerId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onFeedback(message);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update privacy policy.');
    } finally {
      setBusyId(null);
    }
  };

  const grantCredits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantForm.userId.trim()) return;
    setBusyId('grant_credits');
    try {
      await apiFetch('/api/admin/ai/credits/grant', {
        method: 'POST',
        body: JSON.stringify({
          userId: grantForm.userId.trim(),
          bucket: grantForm.bucket,
          amount: Number(grantForm.amount),
          expiresInDays: grantForm.expiresInDays || null,
          reason: grantForm.reason.trim() || 'Admin credit grant',
        }),
      });
      onFeedback(`Granted ${grantForm.amount} ${grantForm.bucket} credits to ${grantForm.userId}.`);
      setGrantForm({...grantForm, userId: ''});
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to grant credits.');
    } finally {
      setBusyId(null);
    }
  };

  const statusColorClass = (status: string) => {
    if (status === 'available') return 'text-[#16A34A]';
    if (status === 'degraded' || status === 'rate_limited') return 'text-amber-600 dark:text-amber-400';
    return 'text-[#DC2626]';
  };

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 text-xs text-slate-500">
        Loading Multi-LLM AI Control Center...
      </div>
    );
  }

  return (
    <div className="space-y-5 text-xs">
      {/* Header & Sub-Navigation */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">Multi-LLM AI Control Center</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage provider hierarchy, free-only locks, circuit breakers, feature routing, privacy
            policies, and real request telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
            {(
              [
                ['analytics', 'Analytics & Quotas', Activity],
                ['providers', 'Providers & Breakers', Cpu],
                ['models', 'Models & Routing', Sliders],
                ['privacy', 'Privacy Policies', ShieldCheck],
                ['emergency', 'Emergency & Logs', ShieldAlert],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 ${
                  subTab === id
                    ? 'bg-white dark:bg-[#101828] text-[#2563EB]'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {data && (!data.emergencySettings.ai_enabled || data.emergencySettings.ai_emergency_shutdown) && (
        <div className="rounded-2xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-red-700 dark:text-red-300">
              AI Gateway Blocked Globally ({!data.emergencySettings.ai_enabled ? 'ai_enabled = false' : ''}
              {!data.emergencySettings.ai_enabled && data.emergencySettings.ai_emergency_shutdown ? ' · ' : ''}
              {data.emergencySettings.ai_emergency_shutdown ? 'Emergency Kill Switch Active' : ''})
            </div>
            <div className="text-[11px] text-red-600 dark:text-red-400">
              Users see &ldquo;AI assistant is temporarily disabled by system administration.&rdquo; until restored.
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              updateEmergency(
                {ai_enabled: true, ai_emergency_shutdown: false},
                'Restored global AI Gateway (ai_enabled=true, ai_emergency_shutdown=false).'
              )
            }
            className="px-4 py-2 rounded-xl bg-[#16A34A] text-white font-semibold whitespace-nowrap shrink-0"
          >
            Enable AI Gateway Now
          </button>
        </div>
      )}

      {data && (
        <>
          {/* SUBTAB 1: ANALYTICS & QUOTAS */}
          {subTab === 'analytics' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <div className="text-xs text-slate-500">
                  Real request telemetry from database logs · Mode: {data.emergencySettings.ai_mode}
                  {data.emergencySettings.ai_free_only ? ' · Free-Only Enforced' : ''}
                </div>
                <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800">
                  {(['daily', 'weekly', 'monthly'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPeriod(p)}
                      className={`px-3 py-1 rounded-lg capitalize font-semibold whitespace-nowrap shrink-0 ${
                        period === p
                          ? 'bg-white dark:bg-[#101828] text-[#2563EB]'
                          : 'text-slate-500'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-slate-500">AI Requests ({period})</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    {data.analytics.totalRequests}
                  </div>
                  <div className="mt-1 text-slate-400 tabular-nums">
                    {data.analytics.successfulRequests} succeeded · {data.analytics.failedRequests}{' '}
                    failed
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-slate-500">Automatic Fallback Rate</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    {data.analytics.fallbackRatePct}%
                  </div>
                  <div className="mt-1 text-slate-400 tabular-nums">
                    {data.analytics.fallbackEventsCount} failover transitions
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-slate-500">Avg Gateway Latency</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    {data.analytics.avgLatencyMs}ms
                  </div>
                  <div className="mt-1 text-slate-400 tabular-nums">
                    {data.analytics.creditsCharged} AI credits charged
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-slate-500">Estimated AI Cost (Month)</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    ${data.analytics.costSummary.estimatedMonthlyCostUsd.toFixed(4)}
                  </div>
                  <div className="mt-1 text-slate-400 tabular-nums">
                    ${data.analytics.costSummary.estimatedCostPerSubscriberUsd.toFixed(4)} / paid
                    sub (Estimated)
                  </div>
                </div>
              </div>

              {/* Usage & Quota Breakdown */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 overflow-x-auto space-y-3">
                <h3 className="text-sm font-bold">Provider Volume, Tokens, Neurons & Daily Quotas</h3>
                {data.analytics.requestsByProvider.length === 0 && data.quotasToday.length === 0 ? (
                  <p className="text-slate-500 py-3">No provider usage recorded in this window yet.</p>
                ) : (
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3">Provider</th>
                        <th className="py-2 pr-3 text-right">Attempts</th>
                        <th className="py-2 pr-3 text-right">Succeeded / Failed</th>
                        <th className="py-2 pr-3 text-right">Tokens (In / Out)</th>
                        <th className="py-2 pr-3 text-right">Neurons</th>
                        <th className="py-2 text-right">Avg Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.analytics.requestsByProvider.map((row) => (
                        <tr key={row.provider_id} className="border-b border-slate-100 dark:border-slate-800">
                          <td className="py-2.5 pr-3 font-semibold">{row.provider_id}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{row.attempts}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {row.succeeded} / {row.failed}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {row.input_tokens} / {row.output_tokens}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{row.neurons_used}</td>
                          <td className="py-2.5 text-right tabular-nums">
                            {Math.round(row.avg_latency)}ms
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Feature & Model Split */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2">
                  <h3 className="text-sm font-bold">Requests by Feature</h3>
                  {data.analytics.requestsByFeature.length === 0 ? (
                    <p className="text-slate-500">No feature requests logged yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.analytics.requestsByFeature.map((f) => (
                        <div key={f.feature} className="py-2 flex justify-between tabular-nums">
                          <span>{f.feature}</span>
                          <span>
                            {f.count} reqs · {f.credits_charged} credits
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2">
                  <h3 className="text-sm font-bold">Requests by Model & Tier</h3>
                  {data.analytics.requestsByModel.length === 0 ? (
                    <p className="text-slate-500">No completed model generations logged yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.analytics.requestsByModel.map((m) => (
                        <div
                          key={`${m.provider_id}_${m.model_id}`}
                          className="py-2 flex justify-between tabular-nums"
                        >
                          <span className="truncate">
                            {m.provider_id} · {m.model_id}
                          </span>
                          <span>{m.count}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {data.analytics.requestsByTier.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-slate-500 tabular-nums">
                      Tiers:{' '}
                      {data.analytics.requestsByTier
                        .map((t) => `${t.tier}: ${t.count}`)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SUBTAB 2: PROVIDERS & CIRCUIT BREAKERS */}
          {subTab === 'providers' && (
            <div className="space-y-4">
              {data.providers.map((p) => {
                const quotaDay = data.quotasToday.find((q) => q.providerId === p.id);
                const testRes = testResults[p.id];
                return (
                  <div
                    key={p.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 font-bold text-sm">
                          <span>
                            #{p.routingPriority} · {p.displayName} ({p.id})
                          </span>
                          <span className={`text-xs font-semibold ${statusColorClass(p.effectiveStatus)}`}>
                            · {p.effectiveStatus}
                          </span>
                        </div>
                        <div className="text-slate-500 mt-1 tabular-nums">
                          Secret/Binding: {p.isConfigured ? 'Configured' : 'Missing'} · Breaker:{' '}
                          {p.circuitBreaker?.state ?? p.breakerState ?? 'closed'} (
                          {p.circuitBreaker?.failureCount ?? p.failureCount ?? 0} failures) · Today:{' '}
                          {quotaDay?.requestCount ?? 0} reqs
                          {p.id === 'cloudflare'
                            ? ` · Neurons ${quotaDay?.neuronsUsed ?? 0}/${p.dailyNeuronLimit}`
                            : ''}
                        </div>
                        <div className="text-slate-400 mt-0.5 truncate max-w-2xl">
                          Active models:{' '}
                          {data.models
                            .filter((m) => m.providerId === p.id && m.isEnabled)
                            .sort((a, b) => a.routingPriority - b.routingPriority)
                            .map((m) => m.modelId)
                            .join(', ') || 'None enabled'}
                        </div>
                        {p.lastErrorMessage && (
                          <div className="text-red-600 dark:text-red-400 mt-1">
                            Last error ({p.lastErrorCategory || 'unknown'}): {p.lastErrorMessage}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === `test_${p.id}`}
                          onClick={() => testProvider(p.id)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold whitespace-nowrap shrink-0"
                        >
                          {busyId === `test_${p.id}` ? 'Testing...' : 'Test Health'}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `brk_${p.id}`}
                          onClick={() => resetBreaker(p.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reset Breaker</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `prov_${p.id}`}
                          onClick={() =>
                            updateProvider(
                              p.id,
                              {isEnabled: !p.isEnabled},
                              `${p.displayName} ${p.isEnabled ? 'disabled' : 'enabled'}.`
                            )
                          }
                          className={`px-3 py-1.5 rounded-lg font-semibold text-white whitespace-nowrap shrink-0 ${
                            p.isEnabled ? 'bg-red-600' : 'bg-[#16A34A]'
                          }`}
                        >
                          {p.isEnabled ? 'Disable' : 'Enable'}
                        </button>
                      </div>
                    </div>

                    {testRes && (
                      <div
                        className={`p-2.5 rounded-xl border flex items-center gap-2 ${
                          testRes.ok
                            ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300'
                            : 'border-red-200 dark:border-red-900 bg-red-50/50 dark:bg-red-950/20 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {testRes.ok ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 shrink-0" />
                        )}
                        <span className="tabular-nums">
                          {testRes.message} ({testRes.latencyMs}ms)
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <label className="space-y-1">
                        <span className="text-slate-500">Priority</span>
                        <input
                          type="number"
                          min={1}
                          max={99}
                          defaultValue={p.routingPriority}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val >= 1 && val !== p.routingPriority) {
                              updateProvider(p.id, {routingPriority: val}, `Priority updated for ${p.id}.`);
                            }
                          }}
                          className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 tabular-nums"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-slate-500">RPM Limit</span>
                        <input
                          type="number"
                          min={1}
                          defaultValue={p.rateLimitRpm}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val >= 1 && val !== p.rateLimitRpm) {
                              updateProvider(p.id, {rateLimitRpm: val}, `RPM limit updated for ${p.id}.`);
                            }
                          }}
                          className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 tabular-nums"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-slate-500">RPD Limit</span>
                        <input
                          type="number"
                          min={1}
                          defaultValue={p.rateLimitRpd}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val >= 1 && val !== p.rateLimitRpd) {
                              updateProvider(p.id, {rateLimitRpd: val}, `RPD limit updated for ${p.id}.`);
                            }
                          }}
                          className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 tabular-nums"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-slate-500">TPM Limit</span>
                        <input
                          type="number"
                          min={100}
                          defaultValue={p.tokenLimitTpm}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val >= 100 && val !== p.tokenLimitTpm) {
                              updateProvider(p.id, {tokenLimitTpm: val}, `TPM limit updated for ${p.id}.`);
                            }
                          }}
                          className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 tabular-nums"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-slate-500">
                          {p.id === 'cloudflare' ? 'Daily Neurons' : 'Timeout (ms)'}
                        </span>
                        <input
                          type="number"
                          min={p.id === 'cloudflare' ? 0 : 1000}
                          defaultValue={
                            p.id === 'cloudflare' ? p.dailyNeuronLimit : p.timeoutMs ?? 20000
                          }
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (p.id === 'cloudflare' && val !== p.dailyNeuronLimit) {
                              updateProvider(
                                p.id,
                                {dailyNeuronLimit: val},
                                `Daily neuron limit updated for Cloudflare.`
                              );
                            } else if (p.id !== 'cloudflare' && val >= 1000) {
                              updateProvider(p.id, {timeoutMs: val}, `Timeout updated for ${p.id}.`);
                            }
                          }}
                          className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 tabular-nums"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* SUBTAB 3: MODEL REGISTRY & FEATURE ROUTING */}
          {subTab === 'models' && (
            <div className="space-y-5">
              {/* Register Free Model */}
              <form
                onSubmit={createModel}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3"
              >
                <h3 className="text-sm font-bold flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-[#2563EB]" />
                  <span>Register Approved Model</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <select
                    value={newModel.providerId}
                    onChange={(e) =>
                      setNewModel({
                        ...newModel,
                        providerId: e.target.value as typeof newModel.providerId,
                      })
                    }
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                  >
                    <option value="groq">groq</option>
                    <option value="gemini">gemini</option>
                    <option value="cloudflare">cloudflare</option>
                    <option value="openrouter">openrouter</option>
                    <option value="local">local</option>
                  </select>
                  <input
                    type="text"
                    value={newModel.modelId}
                    onChange={(e) => setNewModel({...newModel, modelId: e.target.value})}
                    placeholder="Model ID (e.g. llama-3.3-70b-versatile)"
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    required
                  />
                  <input
                    type="text"
                    value={newModel.displayName}
                    onChange={(e) => setNewModel({...newModel, displayName: e.target.value})}
                    placeholder="Display Name"
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    required
                  />
                  <button
                    type="submit"
                    disabled={busyId === 'add_model'}
                    className="min-h-[38px] rounded-xl bg-[#2563EB] text-white font-semibold"
                  >
                    {busyId === 'add_model' ? 'Adding...' : 'Add Model'}
                  </button>
                </div>
              </form>

              {/* Models Table */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 overflow-x-auto space-y-3">
                <h3 className="text-sm font-bold">Model Allowlist Registry</h3>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-3">Provider / Model ID</th>
                      <th className="py-2 pr-3">Tier / Commercial</th>
                      <th className="py-2 pr-3 text-right">Max Tokens</th>
                      <th className="py-2 pr-3 text-right">Priority</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.models.map((m) => (
                      <tr key={m.id} className="border-b border-slate-100 dark:border-slate-800">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold">{m.displayName}</div>
                          <div className="text-slate-400 font-mono">
                            {m.providerId} · {m.modelId}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          {m.isFreeTier ? 'Free Tier' : 'Paid'} ·{' '}
                          {m.isCommercialUseAllowed ? 'Commercial OK' : 'Restricted'}
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{m.maxOutputTokens}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{m.routingPriority}</td>
                        <td className="py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              toggleModel(
                                m,
                                {isEnabled: !m.isEnabled},
                                `Model ${m.modelId} ${m.isEnabled ? 'disabled' : 'enabled'}.`
                              )
                            }
                            className={`font-semibold ${
                              m.isEnabled ? 'text-[#16A34A]' : 'text-slate-400'
                            }`}
                          >
                            {m.isEnabled ? 'Enabled (Disable)' : 'Disabled (Enable)'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Feature Routing Matrix */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 overflow-x-auto space-y-3">
                <h3 className="text-sm font-bold">Feature-to-Provider Routing & Credit Costs</h3>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 pr-3">Operation</th>
                      <th className="py-2 pr-3">Preferred Provider</th>
                      <th className="py-2 pr-3">Credit Cost</th>
                      <th className="py-2 pr-3">Max Tokens</th>
                      <th className="py-2">Fallback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.featureRoutes.map((rt) => (
                      <tr
                        key={rt.operationType}
                        className="border-b border-slate-100 dark:border-slate-800"
                      >
                        <td className="py-2.5 pr-3 font-semibold">{rt.operationType}</td>
                        <td className="py-2.5 pr-3">
                          <select
                            value={rt.preferredProviderId || ''}
                            onChange={(e) =>
                              updateFeatureRoute(
                                rt.operationType,
                                {preferredProviderId: e.target.value || null},
                                `Updated preferred provider for ${rt.operationType}.`
                              )
                            }
                            className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2"
                          >
                            <option value="">Auto Priority</option>
                            <option value="groq">groq</option>
                            <option value="gemini">gemini</option>
                            <option value="cloudflare">cloudflare</option>
                            <option value="openrouter">openrouter</option>
                            <option value="local">local</option>
                          </select>
                        </td>
                        <td className="py-2.5 pr-3">
                          <input
                            type="number"
                            min={0}
                            max={50}
                            defaultValue={rt.creditCost}
                            onBlur={(e) => {
                              const val = Number(e.target.value);
                              if (val >= 0 && val !== rt.creditCost) {
                                updateFeatureRoute(
                                  rt.operationType,
                                  {creditCost: val},
                                  `Updated credit cost for ${rt.operationType}.`
                                );
                              }
                            }}
                            className="w-20 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 tabular-nums"
                          />
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{rt.maxOutputTokens}</td>
                        <td className="py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              updateFeatureRoute(
                                rt.operationType,
                                {allowFallback: !rt.allowFallback},
                                `Toggled fallback for ${rt.operationType}.`
                              )
                            }
                            className="font-semibold text-[#2563EB]"
                          >
                            {rt.allowFallback ? 'Allowed' : 'Strict Only'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SUBTAB 4: PRIVACY POLICIES & ELIGIBILITY */}
          {subTab === 'privacy' && (
            <div className="space-y-4">
              {data.providers.map((p) => {
                const pol = p.privacyPolicy;
                if (!pol) return null;
                return (
                  <div
                    key={p.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-sm">{p.displayName} Privacy & Terms</div>
                        <div className="text-slate-500 mt-0.5">{pol.termsSummary}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updatePrivacy(
                            p.id,
                            {isReviewedApproved: !pol.isReviewedApproved},
                            `${p.displayName} privacy review set to ${!pol.isReviewedApproved}.`
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg font-semibold text-white whitespace-nowrap shrink-0 ${
                          pol.isReviewedApproved ? 'bg-[#16A34A]' : 'bg-amber-600'
                        }`}
                      >
                        {pol.isReviewedApproved ? 'Review Approved' : 'Approve Privacy Review'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-slate-600 dark:text-slate-300">
                      <div>Retention: {pol.dataRetentionPolicy}</div>
                      <div>Trains on data: {pol.trainsOnData ? 'Yes (Blocked for private)' : 'No'}</div>
                      <div>Min Age: {pol.ageRestrictionMin || 'None'}</div>
                    </div>

                    <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                      {PRIVACY_CLASSIFICATIONS.map((cls) => {
                        const checked = pol.approvedClassifications.includes(cls);
                        return (
                          <label key={cls} className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = checked
                                  ? pol.approvedClassifications.filter((c) => c !== cls)
                                  : [...pol.approvedClassifications, cls];
                                updatePrivacy(
                                  p.id,
                                  {approvedClassifications: next},
                                  `Updated ${p.id} privacy classification allowlist.`
                                );
                              }}
                            />
                            <span>{cls}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* SUBTAB 5: EMERGENCY CONTROLS, CREDIT GRANTS & LOGS */}
          {subTab === 'emergency' && (
            <div className="space-y-5">
              {/* Emergency Controls */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
                <h3 className="text-sm font-bold">Global AI Kill Switch & Free-Tier Guardrails</h3>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateEmergency(
                        {ai_enabled: !data.emergencySettings.ai_enabled},
                        `Global AI Master Switch ${
                          !data.emergencySettings.ai_enabled ? 'enabled' : 'disabled'
                        }.`
                      )
                    }
                    className={`px-4 py-2 rounded-xl font-semibold border whitespace-nowrap shrink-0 ${
                      data.emergencySettings.ai_enabled
                        ? 'border-[#16A34A] text-[#16A34A]'
                        : 'border-red-500 text-red-600 bg-red-50 dark:bg-red-950/30'
                    }`}
                  >
                    Global AI Master Switch: {data.emergencySettings.ai_enabled ? 'ENABLED' : 'DISABLED'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateEmergency(
                        {ai_emergency_shutdown: !data.emergencySettings.ai_emergency_shutdown},
                        data.emergencySettings.ai_emergency_shutdown
                          ? 'Lifted Emergency AI Kill Switch.'
                          : 'Activated Emergency AI Kill Switch.'
                      )
                    }
                    className={`px-4 py-2 rounded-xl font-semibold text-white whitespace-nowrap shrink-0 ${
                      data.emergencySettings.ai_emergency_shutdown ? 'bg-[#16A34A]' : 'bg-red-600'
                    }`}
                  >
                    {data.emergencySettings.ai_emergency_shutdown
                      ? 'Lift Emergency Shutdown'
                      : 'Trigger Emergency Kill Switch'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateEmergency(
                        {ai_free_only: !data.emergencySettings.ai_free_only},
                        `AI Free-Only lock ${
                          !data.emergencySettings.ai_free_only ? 'enabled' : 'disabled'
                        }.`
                      )
                    }
                    className={`px-4 py-2 rounded-xl font-semibold border whitespace-nowrap shrink-0 ${
                      data.emergencySettings.ai_free_only
                        ? 'border-[#16A34A] text-[#16A34A]'
                        : 'border-amber-500 text-amber-600'
                    }`}
                  >
                    Free-Only Lock: {data.emergencySettings.ai_free_only ? 'ON' : 'OFF'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateEmergency(
                        {ai_trial_allowed: !data.emergencySettings.ai_trial_allowed},
                        `Trial user AI access ${
                          !data.emergencySettings.ai_trial_allowed ? 'enabled' : 'disabled'
                        }.`
                      )
                    }
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold whitespace-nowrap shrink-0"
                  >
                    Trial AI Access: {data.emergencySettings.ai_trial_allowed ? 'Allowed' : 'Blocked'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateEmergency(
                        {
                          ai_paid_fallback_enabled:
                            !data.emergencySettings.ai_paid_fallback_enabled,
                        },
                        `Paid fallback ${
                          !data.emergencySettings.ai_paid_fallback_enabled ? 'enabled' : 'disabled'
                        }.`
                      )
                    }
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold whitespace-nowrap shrink-0"
                  >
                    Paid Fallback:{' '}
                    {data.emergencySettings.ai_paid_fallback_enabled ? 'ENABLED' : 'Disabled'}
                  </button>
                </div>

                {data.emergencySettings.ai_paid_fallback_enabled && (
                  <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Paid fallback is enabled. Ensure monthly paid budget USD is capped conservatively.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-1">Active AI Mode</label>
                    <select
                      value={data.emergencySettings.ai_mode}
                      onChange={(e) =>
                        updateEmergency({ai_mode: e.target.value}, `Switched mode to ${e.target.value}.`)
                      }
                      className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    >
                      <option value="multi_llm_free">Multi-LLM Free Gateway</option>
                      <option value="offline_only">Local Intelligence Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Monthly Paid Budget (USD)</label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={budgetInput}
                      onChange={(e) => setBudgetInput(e.target.value)}
                      onBlur={() =>
                        updateEmergency(
                          {ai_monthly_paid_budget_usd: Number(budgetInput || 0)},
                          'Updated monthly paid AI budget.'
                        )
                      }
                      className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Daily Global Request Cap</label>
                    <input
                      type="number"
                      min={0}
                      value={globalCapInput}
                      onChange={(e) => setGlobalCapInput(e.target.value)}
                      onBlur={() =>
                        updateEmergency(
                          {ai_daily_global_request_cap: Number(globalCapInput || 5000)},
                          'Updated daily global AI request cap.'
                        )
                      }
                      className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">Per-User Daily Limit</label>
                    <input
                      type="number"
                      min={1}
                      value={userCapInput}
                      onChange={(e) => setUserCapInput(e.target.value)}
                      onBlur={() =>
                        updateEmergency(
                          {ai_daily_user_limit: Number(userCapInput || 25)},
                          'Updated per-user daily AI request limit.'
                        )
                      }
                      className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Grant Credits */}
              <form
                onSubmit={grantCredits}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3"
              >
                <h3 className="text-sm font-bold flex items-center gap-1.5">
                  <Gift className="w-4 h-4 text-[#2563EB]" />
                  <span>Grant Promotional / Support AI Credits</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                  <input
                    type="text"
                    value={grantForm.userId}
                    onChange={(e) => setGrantForm({...grantForm, userId: e.target.value})}
                    placeholder="User ID (usr_...)"
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    required
                  />
                  <select
                    value={grantForm.bucket}
                    onChange={(e) =>
                      setGrantForm({
                        ...grantForm,
                        bucket: e.target.value as typeof grantForm.bucket,
                      })
                    }
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                  >
                    <option value="promotional">promotional</option>
                    <option value="monthly">monthly</option>
                    <option value="purchased">purchased</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={grantForm.amount}
                    onChange={(e) => setGrantForm({...grantForm, amount: Number(e.target.value)})}
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 tabular-nums"
                  />
                  <input
                    type="text"
                    value={grantForm.reason}
                    onChange={(e) => setGrantForm({...grantForm, reason: e.target.value})}
                    placeholder="Reason"
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                  />
                  <button
                    type="submit"
                    disabled={busyId === 'grant_credits'}
                    className="min-h-[38px] rounded-xl bg-[#2563EB] text-white font-semibold"
                  >
                    {busyId === 'grant_credits' ? 'Granting...' : 'Grant Credits'}
                  </button>
                </div>
              </form>

              {/* Recent Failures, Fallbacks & Config Audits */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2">
                  <h3 className="text-sm font-bold">Sanitized Failure Inspector</h3>
                  {data.analytics.recentFailures.length === 0 ? (
                    <p className="text-slate-500">No provider failures recorded.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {data.analytics.recentFailures.map((f) => (
                        <div key={f.id} className="py-2 space-y-0.5">
                          <div className="font-semibold">
                            {f.provider_id} · {f.error_category} · {f.feature}
                          </div>
                          <div className="text-slate-500">{f.error_summary}</div>
                          <div className="text-slate-400 tabular-nums">{f.started_at.slice(0, 19)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2">
                  <h3 className="text-sm font-bold">Recent Fallback Transitions</h3>
                  {data.analytics.recentFallbacks.length === 0 ? (
                    <p className="text-slate-500">No fallback events recorded.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {data.analytics.recentFallbacks.map((fb) => (
                        <div key={fb.id} className="py-2 space-y-0.5">
                          <div className="font-semibold">
                            {fb.from_provider_id} → {fb.to_provider_id} ({fb.reason_category})
                          </div>
                          <div className="text-slate-500">{fb.reason_summary}</div>
                          <div className="text-slate-400 tabular-nums">{fb.created_at.slice(0, 19)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2">
                <h3 className="text-sm font-bold">AI Configuration Audit Log</h3>
                {data.analytics.recentConfigAudits.length === 0 ? (
                  <p className="text-slate-500">No configuration changes recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                    {data.analytics.recentConfigAudits.map((log) => (
                      <div key={log.id} className="py-2 flex items-center justify-between gap-3">
                        <div>
                          <span className="font-semibold">{log.action}</span> · {log.target_type}:{' '}
                          {log.target_id} · {log.reason}
                        </div>
                        <span className="text-slate-400 tabular-nums shrink-0">
                          {log.created_at.slice(0, 19)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
