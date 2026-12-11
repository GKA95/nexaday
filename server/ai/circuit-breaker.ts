import type {
  AiCircuitBreakerRecord,
  AiProviderId,
  AiStoreAdapter,
  NormalizedAiErrorCategory,
} from './types.ts';

const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_COOLDOWN_MS = 60_000;
const QUOTA_COOLDOWN_MS = 15 * 60_000;

export async function canAttemptCircuit(
  store: AiStoreAdapter,
  providerId: AiProviderId,
  nowMs = Date.now()
): Promise<{allowed: boolean; record: AiCircuitBreakerRecord; reason?: string}> {
  if (providerId === 'local') {
    return {
      allowed: true,
      record: {
        providerId: 'local',
        state: 'closed',
        failureCount: 0,
        consecutiveSuccesses: 1,
        lastFailureAt: null,
        openUntil: null,
        retryAfterUntil: null,
        lastErrorCategory: null,
        updatedAt: new Date(nowMs).toISOString(),
      },
    };
  }

  let record = await store.getCircuitBreaker(providerId);
  if (!record) {
    record = {
      providerId,
      state: 'closed',
      failureCount: 0,
      consecutiveSuccesses: 0,
      lastFailureAt: null,
      openUntil: null,
      retryAfterUntil: null,
      lastErrorCategory: null,
      updatedAt: new Date(nowMs).toISOString(),
    };
    await store.saveCircuitBreaker(record);
  }

  if (record.retryAfterUntil) {
    const retryMs = new Date(record.retryAfterUntil).getTime();
    if (Number.isFinite(retryMs) && retryMs > nowMs) {
      return {
        allowed: false,
        record,
        reason: `Provider ${providerId} respecting Retry-After cooldown until ${record.retryAfterUntil}.`,
      };
    }
  }

  if (record.state === 'open') {
    const openUntilMs = record.openUntil ? new Date(record.openUntil).getTime() : 0;
    if (openUntilMs > nowMs) {
      return {
        allowed: false,
        record,
        reason: `Circuit breaker for ${providerId} is OPEN until ${record.openUntil}.`,
      };
    }

    // Cooldown expired -> transition to half_open probe
    const updated: AiCircuitBreakerRecord = {
      ...record,
      state: 'half_open',
      updatedAt: new Date(nowMs).toISOString(),
    };
    await store.saveCircuitBreaker(updated);
    return {allowed: true, record: updated};
  }

  return {allowed: true, record};
}

export async function recordCircuitSuccess(
  store: AiStoreAdapter,
  providerId: AiProviderId,
  nowMs = Date.now()
): Promise<void> {
  if (providerId === 'local') return;
  const nowIso = new Date(nowMs).toISOString();
  const prev = await store.getCircuitBreaker(providerId);
  await store.saveCircuitBreaker({
    providerId,
    state: 'closed',
    failureCount: 0,
    consecutiveSuccesses: (prev?.consecutiveSuccesses ?? 0) + 1,
    lastFailureAt: prev?.lastFailureAt ?? null,
    openUntil: null,
    retryAfterUntil: null,
    lastErrorCategory: null,
    updatedAt: nowIso,
  });
  await store.updateProvider(providerId, {
    healthStatus: 'available',
    lastHealthAt: nowIso,
    lastErrorCategory: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });
}

export async function recordCircuitFailure(params: {
  store: AiStoreAdapter;
  providerId: AiProviderId;
  category: NormalizedAiErrorCategory;
  errorSummary: string;
  retryAfterSeconds?: number;
  failureThreshold?: number;
  cooldownMs?: number;
  nowMs?: number;
}): Promise<AiCircuitBreakerRecord> {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (params.providerId === 'local') {
    return {
      providerId: 'local',
      state: 'closed',
      failureCount: 0,
      consecutiveSuccesses: 0,
      lastFailureAt: null,
      openUntil: null,
      retryAfterUntil: null,
      lastErrorCategory: null,
      updatedAt: nowIso,
    };
  }

  const prev = (await params.store.getCircuitBreaker(params.providerId)) || {
    providerId: params.providerId,
    state: 'closed' as const,
    failureCount: 0,
    consecutiveSuccesses: 0,
    lastFailureAt: null,
    openUntil: null,
    retryAfterUntil: null,
    lastErrorCategory: null,
    updatedAt: nowIso,
  };

  // Invalid requests / safety refusals should not trip provider circuit breakers
  if (params.category === 'invalid_request' || params.category === 'safety_refusal') {
    return prev;
  }

  const nextFailures = prev.failureCount + 1;
  const threshold = params.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;

  let nextState = prev.state;
  let openUntil = prev.openUntil;
  let retryAfterUntil = prev.retryAfterUntil;

  if (params.retryAfterSeconds && params.retryAfterSeconds > 0) {
    retryAfterUntil = new Date(nowMs + params.retryAfterSeconds * 1000).toISOString();
  }

  if (params.category === 'quota_exhausted') {
    nextState = 'open';
    openUntil = new Date(nowMs + (params.cooldownMs ?? QUOTA_COOLDOWN_MS)).toISOString();
  } else if (params.category === 'auth_failure') {
    // Misconfigured key -> open breaker and disable provider until admin fixes
    nextState = 'open';
    openUntil = new Date(nowMs + 24 * 3600_000).toISOString();
    await params.store.updateProvider(params.providerId, {
      isEnabled: false,
      healthStatus: 'disabled',
      lastHealthAt: nowIso,
      lastErrorCategory: 'auth_failure',
      lastErrorMessage: params.errorSummary.slice(0, 220),
      updatedAt: nowIso,
    });
  } else if (prev.state === 'half_open' || nextFailures >= threshold) {
    nextState = 'open';
    const cooldown =
      params.retryAfterSeconds && params.retryAfterSeconds > 0
        ? Math.max(params.retryAfterSeconds * 1000, params.cooldownMs ?? DEFAULT_COOLDOWN_MS)
        : (params.cooldownMs ?? DEFAULT_COOLDOWN_MS);
    openUntil = new Date(nowMs + cooldown).toISOString();
  }

  if (params.category !== 'auth_failure') {
    const nextHealth =
      params.category === 'rate_limit'
        ? 'rate_limited'
        : params.category === 'quota_exhausted'
          ? 'quota_exhausted'
          : nextState === 'open'
            ? 'unavailable'
            : 'degraded';
    await params.store.updateProvider(params.providerId, {
      healthStatus: nextHealth,
      lastHealthAt: nowIso,
      lastErrorCategory: params.category,
      lastErrorMessage: params.errorSummary.slice(0, 220),
      updatedAt: nowIso,
    });
  }

  const nextRecord: AiCircuitBreakerRecord = {
    providerId: params.providerId,
    state: nextState,
    failureCount: nextFailures,
    consecutiveSuccesses: 0,
    lastFailureAt: nowIso,
    openUntil,
    retryAfterUntil,
    lastErrorCategory: params.category,
    updatedAt: nowIso,
  };
  await params.store.saveCircuitBreaker(nextRecord);
  return nextRecord;
}

export async function resetCircuitBreaker(
  store: AiStoreAdapter,
  providerId: AiProviderId
): Promise<AiCircuitBreakerRecord> {
  const nowIso = new Date().toISOString();
  const next: AiCircuitBreakerRecord = {
    providerId,
    state: 'closed',
    failureCount: 0,
    consecutiveSuccesses: 0,
    lastFailureAt: null,
    openUntil: null,
    retryAfterUntil: null,
    lastErrorCategory: null,
    updatedAt: nowIso,
  };
  await store.saveCircuitBreaker(next);
  await store.updateProvider(providerId, {
    healthStatus: 'available',
    lastErrorCategory: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });
  return next;
}
