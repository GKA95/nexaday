import type {
  AiProviderAdapter,
  AiProviderConfig,
  AiProviderId,
  AiRuntimeEnv,
  AiStoreAdapter,
} from './types.ts';

export function sortProvidersByEffectivePriority(
  providers: AiProviderConfig[],
  env: AiRuntimeEnv,
  featurePreferredProvider?: AiProviderId | null,
  requestPreferredProvider?: AiProviderId | null
): AiProviderConfig[] {
  const envRank = new Map<AiProviderId, number>();
  const envOrder: Array<AiProviderId | undefined> = [
    env.primaryProvider,
    env.secondaryProvider,
    env.backupProvider,
    env.additionalBackupProvider,
  ];
  envOrder.forEach((id, idx) => {
    if (id && !envRank.has(id)) envRank.set(id, idx + 1);
  });

  return [...providers].sort((a, b) => {
    // Local intelligence always stays strictly last unless explicitly requested
    if (a.id === 'local' && b.id !== 'local') {
      return requestPreferredProvider === 'local' ? -1 : 1;
    }
    if (b.id === 'local' && a.id !== 'local') {
      return requestPreferredProvider === 'local' ? 1 : -1;
    }

    if (requestPreferredProvider && a.id === requestPreferredProvider) return -1;
    if (requestPreferredProvider && b.id === requestPreferredProvider) return 1;

    if (featurePreferredProvider && a.id === featurePreferredProvider) return -1;
    if (featurePreferredProvider && b.id === featurePreferredProvider) return 1;

    const priDiff = a.routingPriority - b.routingPriority;
    if (priDiff !== 0) return priDiff;

    const envA = envRank.get(a.id) ?? 50;
    const envB = envRank.get(b.id) ?? 50;
    return envA - envB;
  });
}

export async function getProviderStatusSnapshot(params: {
  store: AiStoreAdapter;
  adapters: Record<AiProviderId, AiProviderAdapter>;
  env: AiRuntimeEnv;
}) {
  const [providers, policies, breakers] = await Promise.all([
    params.store.listProviders(),
    params.store.listPrivacyPolicies(),
    params.store.listCircuitBreakers(),
  ]);

  const policyMap = new Map(policies.map((p) => [p.providerId, p]));
  const breakerMap = new Map(breakers.map((b) => [b.providerId, b]));

  return providers
    .sort((a, b) => a.routingPriority - b.routingPriority)
    .map((p) => {
      const adapter = params.adapters[p.id];
      const configured = adapter ? adapter.isConfigured(params.env) : false;
      const breaker = breakerMap.get(p.id);
      const policy = policyMap.get(p.id);

      let effectiveStatus = p.healthStatus;
      if (!p.isEnabled) {
        effectiveStatus = 'disabled';
      } else if (!configured && p.id !== 'local') {
        effectiveStatus = 'unconfigured';
      } else if (breaker?.state === 'open' && breaker.openUntil && new Date(breaker.openUntil).getTime() > Date.now()) {
        effectiveStatus = breaker.lastErrorCategory === 'quota_exhausted' ? 'quota_exhausted' : 'unavailable';
      }

      return {
        ...p,
        isConfigured: configured,
        effectiveStatus,
        breakerState: breaker?.state ?? 'closed',
        failureCount: breaker?.failureCount ?? 0,
        openUntil: breaker?.openUntil ?? null,
        retryAfterUntil: breaker?.retryAfterUntil ?? null,
        circuitBreaker: breaker ?? null,
        privacyPolicy: policy ?? null,
      };
    });
}
