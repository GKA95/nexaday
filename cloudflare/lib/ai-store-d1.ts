import type {D1Database, Env} from '../types.ts';
import {getSystemSetting, setSystemSetting} from './db.ts';
import {cleanSecretValue, generateId} from './security.ts';
import type {
  AiCircuitBreakerRecord,
  AiConversationMessageRecord,
  AiConversationRecord,
  AiFeatureRoute,
  AiModelConfig,
  AiOperationType,
  AiPrivacyPolicy,
  AiProviderConfig,
  AiProviderId,
  AiQuotaWindowRecord,
  AiRuntimeEnv,
  AiStoreAdapter,
  AiStructuredIdeaOutput,
  AiWorkspaceSnapshot,
  NormalizedAiErrorCategory,
  PrivacyClassification,
} from '../../server/ai/types.ts';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function buildWorkerAiRuntimeEnv(env: Env): AiRuntimeEnv {
  return {
    groqApiKey: cleanSecretValue(env.GROQ_API_KEY) || undefined,
    geminiApiKey: cleanSecretValue(env.GEMINI_API_KEY) || undefined,
    openrouterApiKey: cleanSecretValue(env.OPENROUTER_API_KEY) || undefined,
    cloudflareAiBinding: env.AI,
    cloudflareAccountId: cleanSecretValue(env.CLOUDFLARE_ACCOUNT_ID) || undefined,
    cloudflareApiToken: cleanSecretValue(env.CLOUDFLARE_API_TOKEN) || undefined,
    primaryProvider: (env.AI_PRIMARY_PROVIDER as AiProviderId | undefined) || 'groq',
    secondaryProvider: (env.AI_SECONDARY_PROVIDER as AiProviderId | undefined) || 'gemini',
    backupProvider: (env.AI_BACKUP_PROVIDER as AiProviderId | undefined) || 'cloudflare',
    additionalBackupProvider:
      (env.AI_ADDITIONAL_BACKUP_PROVIDER as AiProviderId | undefined) || 'openrouter',
    freeOnly: (env.AI_FREE_ONLY ?? 'true') !== 'false',
    paidFallbackEnabled: (env.AI_PAID_FALLBACK_ENABLED ?? 'false') === 'true',
    monthlyPaidBudgetUsd: Number(env.AI_MONTHLY_PAID_BUDGET_USD ?? 0),
    maxRequestAttempts: Number(env.AI_MAX_REQUEST_ATTEMPTS ?? 5),
    requestTimeoutMs: Number(env.AI_REQUEST_TIMEOUT ?? 28000),
    defaultMaxOutputTokens: Number(env.AI_DEFAULT_MAX_OUTPUT_TOKENS ?? 1400),
  };
}

export function createD1AiStore(db: D1Database): AiStoreAdapter {
  function mapProvider(r: Record<string, unknown>): AiProviderConfig {
    return {
      id: r.id as AiProviderId,
      displayName: String(r.display_name),
      isEnabled: Number(r.is_enabled) === 1,
      routingPriority: Number(r.routing_priority),
      isFreeTierOnly: Number(r.is_free_tier_only) === 1,
      allowPaidModels: Number(r.allow_paid_models) === 1,
      healthStatus: r.health_status as AiProviderConfig['healthStatus'],
      lastHealthAt: (r.last_health_at as string | null) ?? null,
      lastErrorCategory: (r.last_error_category as NormalizedAiErrorCategory | null) ?? null,
      lastErrorMessage: (r.last_error_message as string | null) ?? null,
      rateLimitRpm: Number(r.rate_limit_rpm),
      rateLimitRpd: Number(r.rate_limit_rpd),
      tokenLimitTpm: Number(r.token_limit_tpm),
      tokenLimitTpd: Number(r.token_limit_tpd),
      dailyNeuronLimit: Number(r.daily_neuron_limit),
      monthlyBudgetUsd: Number(r.monthly_budget_usd),
      maxAttempts: Number(r.max_attempts),
      timeoutMs: Number(r.timeout_ms),
      configJson: parseJson<Record<string, unknown>>(r.config_json as string, {}),
      updatedAt: String(r.updated_at),
    };
  }

  function mapModel(r: Record<string, unknown>): AiModelConfig {
    return {
      id: String(r.id),
      providerId: r.provider_id as AiProviderId,
      modelId: String(r.model_id),
      displayName: String(r.display_name),
      capabilities: parseJson(r.capabilities_json as string, []),
      contextWindow: Number(r.context_window),
      maxInputTokens: Number(r.max_input_tokens),
      maxOutputTokens: Number(r.max_output_tokens),
      supportsStructuredOutput: Number(r.supports_structured_output) === 1,
      supportsStreaming: Number(r.supports_streaming) === 1,
      isFreeTier: Number(r.is_free_tier) === 1,
      isCommercialUseAllowed: Number(r.is_commercial_use_allowed) === 1,
      privacyTier: r.privacy_tier as AiModelConfig['privacyTier'],
      regionalAvailability: String(r.regional_availability),
      rpmLimit: Number(r.rpm_limit),
      tpmLimit: Number(r.tpm_limit),
      estimatedInputCostPer1m: Number(r.estimated_input_cost_per_1m),
      estimatedOutputCostPer1m: Number(r.estimated_output_cost_per_1m),
      isEnabled: Number(r.is_enabled) === 1,
      routingPriority: Number(r.routing_priority),
      featureTags: parseJson(r.feature_tags_json as string, []),
      updatedAt: String(r.updated_at),
    };
  }

  return {
    async getSystemSetting<T>(key: string, fallback: T): Promise<T> {
      return getSystemSetting<T>(db, key, fallback);
    },

    async setSystemSetting(key: string, value: unknown): Promise<void> {
      await setSystemSetting(db, key, value);
    },

    async listProviders(): Promise<AiProviderConfig[]> {
      const res = await db
        .prepare('SELECT * FROM ai_providers ORDER BY routing_priority ASC')
        .all<Record<string, unknown>>();
      return res.results.map(mapProvider);
    },

    async getProvider(providerId: AiProviderId): Promise<AiProviderConfig | null> {
      const row = await db
        .prepare('SELECT * FROM ai_providers WHERE id = ? LIMIT 1')
        .bind(providerId)
        .first<Record<string, unknown>>();
      return row ? mapProvider(row) : null;
    },

    async updateProvider(providerId, patch): Promise<void> {
      const cur = await this.getProvider(providerId);
      if (!cur) return;
      const merged: AiProviderConfig = {...cur, ...patch, updatedAt: new Date().toISOString()};
      await db
        .prepare(`
          UPDATE ai_providers SET
            display_name = ?, is_enabled = ?, routing_priority = ?,
            is_free_tier_only = ?, allow_paid_models = ?, health_status = ?,
            last_health_at = ?, last_error_category = ?, last_error_message = ?,
            rate_limit_rpm = ?, rate_limit_rpd = ?, token_limit_tpm = ?, token_limit_tpd = ?,
            daily_neuron_limit = ?, monthly_budget_usd = ?, max_attempts = ?, timeout_ms = ?,
            config_json = ?, updated_at = ?
          WHERE id = ?
        `)
        .bind(
          merged.displayName,
          merged.isEnabled ? 1 : 0,
          merged.routingPriority,
          merged.isFreeTierOnly ? 1 : 0,
          merged.allowPaidModels ? 1 : 0,
          merged.healthStatus,
          merged.lastHealthAt,
          merged.lastErrorCategory,
          merged.lastErrorMessage,
          merged.rateLimitRpm,
          merged.rateLimitRpd,
          merged.tokenLimitTpm,
          merged.tokenLimitTpd,
          merged.dailyNeuronLimit,
          merged.monthlyBudgetUsd,
          merged.maxAttempts,
          merged.timeoutMs,
          JSON.stringify(merged.configJson),
          merged.updatedAt,
          providerId
        )
        .run();
    },

    async listModels(providerId): Promise<AiModelConfig[]> {
      const res = providerId
        ? await db
            .prepare(
              'SELECT * FROM ai_models WHERE provider_id = ? ORDER BY routing_priority ASC'
            )
            .bind(providerId)
            .all<Record<string, unknown>>()
        : await db
            .prepare('SELECT * FROM ai_models ORDER BY provider_id ASC, routing_priority ASC')
            .all<Record<string, unknown>>();
      return res.results.map(mapModel);
    },

    async getModel(id: string): Promise<AiModelConfig | null> {
      const row = await db
        .prepare('SELECT * FROM ai_models WHERE id = ? OR model_id = ? LIMIT 1')
        .bind(id, id)
        .first<Record<string, unknown>>();
      return row ? mapModel(row) : null;
    },

    async upsertModel(m: AiModelConfig): Promise<void> {
      await db
        .prepare(`
          INSERT INTO ai_models (
            id, provider_id, model_id, display_name, capabilities_json,
            context_window, max_input_tokens, max_output_tokens,
            supports_structured_output, supports_streaming, is_free_tier,
            is_commercial_use_allowed, privacy_tier, regional_availability,
            rpm_limit, tpm_limit, estimated_input_cost_per_1m, estimated_output_cost_per_1m,
            is_enabled, routing_priority, feature_tags_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            display_name = excluded.display_name,
            capabilities_json = excluded.capabilities_json,
            context_window = excluded.context_window,
            max_input_tokens = excluded.max_input_tokens,
            max_output_tokens = excluded.max_output_tokens,
            supports_structured_output = excluded.supports_structured_output,
            supports_streaming = excluded.supports_streaming,
            is_free_tier = excluded.is_free_tier,
            is_commercial_use_allowed = excluded.is_commercial_use_allowed,
            privacy_tier = excluded.privacy_tier,
            regional_availability = excluded.regional_availability,
            rpm_limit = excluded.rpm_limit,
            tpm_limit = excluded.tpm_limit,
            estimated_input_cost_per_1m = excluded.estimated_input_cost_per_1m,
            estimated_output_cost_per_1m = excluded.estimated_output_cost_per_1m,
            is_enabled = excluded.is_enabled,
            routing_priority = excluded.routing_priority,
            feature_tags_json = excluded.feature_tags_json,
            updated_at = excluded.updated_at
        `)
        .bind(
          m.id,
          m.providerId,
          m.modelId,
          m.displayName,
          JSON.stringify(m.capabilities),
          m.contextWindow,
          m.maxInputTokens,
          m.maxOutputTokens,
          m.supportsStructuredOutput ? 1 : 0,
          m.supportsStreaming ? 1 : 0,
          m.isFreeTier ? 1 : 0,
          m.isCommercialUseAllowed ? 1 : 0,
          m.privacyTier,
          m.regionalAvailability,
          m.rpmLimit,
          m.tpmLimit,
          m.estimatedInputCostPer1m,
          m.estimatedOutputCostPer1m,
          m.isEnabled ? 1 : 0,
          m.routingPriority,
          JSON.stringify(m.featureTags),
          m.updatedAt
        )
        .run();
    },

    async updateModel(id, patch): Promise<void> {
      const cur = await this.getModel(id);
      if (!cur) return;
      await this.upsertModel({...cur, ...patch, updatedAt: new Date().toISOString()});
    },

    async listPrivacyPolicies(): Promise<AiPrivacyPolicy[]> {
      const res = await db
        .prepare('SELECT * FROM ai_provider_privacy_policies')
        .all<Record<string, unknown>>();
      return res.results.map((r) => ({
        providerId: r.provider_id as AiProviderId,
        termsSummary: String(r.terms_summary),
        commercialUsePermitted: Number(r.commercial_use_permitted) === 1,
        dataRetentionPolicy: String(r.data_retention_policy),
        trainsOnData: Number(r.trains_on_data) === 1,
        regionalRestrictions: String(r.regional_restrictions),
        ageRestrictionMin: Number(r.age_restriction_min),
        privacySettingsNotes: String(r.privacy_settings_notes),
        approvedClassifications: parseJson(r.approved_classifications_json as string, []),
        isReviewedApproved: Number(r.is_reviewed_approved) === 1,
        reviewedBy: (r.reviewed_by as string | null) ?? null,
        reviewedAt: (r.reviewed_at as string | null) ?? null,
        updatedAt: String(r.updated_at),
      }));
    },

    async getPrivacyPolicy(providerId: AiProviderId): Promise<AiPrivacyPolicy | null> {
      const all = await this.listPrivacyPolicies();
      return all.find((p) => p.providerId === providerId) ?? null;
    },

    async updatePrivacyPolicy(providerId, patch): Promise<void> {
      const cur = await this.getPrivacyPolicy(providerId);
      if (!cur) return;
      const next: AiPrivacyPolicy = {...cur, ...patch, updatedAt: new Date().toISOString()};
      await db
        .prepare(`
          UPDATE ai_provider_privacy_policies SET
            terms_summary = ?, commercial_use_permitted = ?, data_retention_policy = ?,
            trains_on_data = ?, regional_restrictions = ?, age_restriction_min = ?,
            privacy_settings_notes = ?, approved_classifications_json = ?,
            is_reviewed_approved = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
          WHERE provider_id = ?
        `)
        .bind(
          next.termsSummary,
          next.commercialUsePermitted ? 1 : 0,
          next.dataRetentionPolicy,
          next.trainsOnData ? 1 : 0,
          next.regionalRestrictions,
          next.ageRestrictionMin,
          next.privacySettingsNotes,
          JSON.stringify(next.approvedClassifications),
          next.isReviewedApproved ? 1 : 0,
          next.reviewedBy,
          next.reviewedAt,
          next.updatedAt,
          providerId
        )
        .run();
    },

    async listCircuitBreakers(): Promise<AiCircuitBreakerRecord[]> {
      const res = await db
        .prepare('SELECT * FROM ai_circuit_breakers')
        .all<Record<string, unknown>>();
      return res.results.map((r) => ({
        providerId: r.provider_id as AiProviderId,
        state: r.state as AiCircuitBreakerRecord['state'],
        failureCount: Number(r.failure_count),
        consecutiveSuccesses: Number(r.consecutive_successes),
        lastFailureAt: (r.last_failure_at as string | null) ?? null,
        openUntil: (r.open_until as string | null) ?? null,
        retryAfterUntil: (r.retry_after_until as string | null) ?? null,
        lastErrorCategory: (r.last_error_category as NormalizedAiErrorCategory | null) ?? null,
        updatedAt: String(r.updated_at),
      }));
    },

    async getCircuitBreaker(providerId): Promise<AiCircuitBreakerRecord | null> {
      const all = await this.listCircuitBreakers();
      return all.find((c) => c.providerId === providerId) ?? null;
    },

    async saveCircuitBreaker(record): Promise<void> {
      await db
        .prepare(`
          INSERT INTO ai_circuit_breakers (
            provider_id, state, failure_count, consecutive_successes,
            last_failure_at, open_until, retry_after_until, last_error_category, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(provider_id) DO UPDATE SET
            state = excluded.state,
            failure_count = excluded.failure_count,
            consecutive_successes = excluded.consecutive_successes,
            last_failure_at = excluded.last_failure_at,
            open_until = excluded.open_until,
            retry_after_until = excluded.retry_after_until,
            last_error_category = excluded.last_error_category,
            updated_at = excluded.updated_at
        `)
        .bind(
          record.providerId,
          record.state,
          record.failureCount,
          record.consecutiveSuccesses,
          record.lastFailureAt,
          record.openUntil,
          record.retryAfterUntil,
          record.lastErrorCategory,
          record.updatedAt
        )
        .run();
    },

    async getQuotaUsage(providerId, windowType, windowKey): Promise<AiQuotaWindowRecord> {
      const r = await db
        .prepare(
          'SELECT * FROM ai_quota_usage WHERE provider_id = ? AND window_type = ? AND window_key = ? LIMIT 1'
        )
        .bind(providerId, windowType, windowKey)
        .first<Record<string, unknown>>();
      if (!r) {
        return {
          providerId,
          windowType,
          windowKey,
          requestCount: 0,
          failedCount: 0,
          inputTokens: 0,
          outputTokens: 0,
          neuronsUsed: 0,
          estimatedCostUsd: 0,
          isEstimated: true,
          updatedAt: new Date().toISOString(),
        };
      }
      return {
        providerId,
        windowType,
        windowKey,
        requestCount: Number(r.request_count),
        failedCount: Number(r.failed_count),
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
        neuronsUsed: Number(r.neurons_used),
        estimatedCostUsd: Number(r.estimated_cost_usd),
        isEstimated: Number(r.is_estimated) === 1,
        updatedAt: String(r.updated_at),
      };
    },

    async listQuotaUsageForWindow(windowType, windowKey): Promise<AiQuotaWindowRecord[]> {
      const res = await db
        .prepare('SELECT * FROM ai_quota_usage WHERE window_type = ? AND window_key = ?')
        .bind(windowType, windowKey)
        .all<Record<string, unknown>>();
      return res.results.map((r) => ({
        providerId: r.provider_id as AiProviderId,
        windowType: r.window_type as 'minute' | 'day' | 'month',
        windowKey: String(r.window_key),
        requestCount: Number(r.request_count),
        failedCount: Number(r.failed_count),
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
        neuronsUsed: Number(r.neurons_used),
        estimatedCostUsd: Number(r.estimated_cost_usd),
        isEstimated: Number(r.is_estimated) === 1,
        updatedAt: String(r.updated_at),
      }));
    },

    async incrementQuotaUsage(params): Promise<void> {
      const now = new Date().toISOString();
      await db
        .prepare(`
          INSERT INTO ai_quota_usage (
            id, provider_id, window_type, window_key, request_count, failed_count,
            input_tokens, output_tokens, neurons_used, estimated_cost_usd, is_estimated, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(provider_id, window_type, window_key) DO UPDATE SET
            request_count = ai_quota_usage.request_count + excluded.request_count,
            failed_count = ai_quota_usage.failed_count + excluded.failed_count,
            input_tokens = ai_quota_usage.input_tokens + excluded.input_tokens,
            output_tokens = ai_quota_usage.output_tokens + excluded.output_tokens,
            neurons_used = ai_quota_usage.neurons_used + excluded.neurons_used,
            estimated_cost_usd = ai_quota_usage.estimated_cost_usd + excluded.estimated_cost_usd,
            is_estimated = excluded.is_estimated,
            updated_at = excluded.updated_at
        `)
        .bind(
          generateId('aiq'),
          params.providerId,
          params.windowType,
          params.windowKey,
          params.requestsDelta,
          params.failedDelta,
          params.inputTokensDelta,
          params.outputTokensDelta,
          params.neuronsDelta,
          params.estimatedCostDelta,
          params.isEstimated ? 1 : 0,
          now
        )
        .run();
    },

    async listFeatureRoutes(): Promise<AiFeatureRoute[]> {
      const res = await db
        .prepare('SELECT * FROM ai_feature_routes ORDER BY operation_type ASC')
        .all<Record<string, unknown>>();
      return res.results.map((r) => ({
        operationType: r.operation_type as AiOperationType,
        preferredProviderId: (r.preferred_provider_id as AiProviderId | null) ?? null,
        preferredModelId: (r.preferred_model_id as string | null) ?? null,
        allowFallback: Number(r.allow_fallback) === 1,
        maxOutputTokens: Number(r.max_output_tokens),
        creditCost: Number(r.credit_cost),
        updatedAt: String(r.updated_at),
      }));
    },

    async getFeatureRoute(operationType): Promise<AiFeatureRoute | null> {
      const all = await this.listFeatureRoutes();
      return all.find((r) => r.operationType === operationType) ?? null;
    },

    async upsertFeatureRoute(route): Promise<void> {
      await db
        .prepare(`
          INSERT INTO ai_feature_routes (
            operation_type, preferred_provider_id, preferred_model_id,
            allow_fallback, max_output_tokens, credit_cost, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(operation_type) DO UPDATE SET
            preferred_provider_id = excluded.preferred_provider_id,
            preferred_model_id = excluded.preferred_model_id,
            allow_fallback = excluded.allow_fallback,
            max_output_tokens = excluded.max_output_tokens,
            credit_cost = excluded.credit_cost,
            updated_at = excluded.updated_at
        `)
        .bind(
          route.operationType,
          route.preferredProviderId,
          route.preferredModelId,
          route.allowFallback ? 1 : 0,
          route.maxOutputTokens,
          route.creditCost,
          route.updatedAt
        )
        .run();
    },

    async getUserDailyRequestCount(userId, dayPrefix): Promise<number> {
      const row = await db
        .prepare(
          `SELECT COUNT(*) as cnt FROM ai_requests
           WHERE user_id = ? AND status = 'succeeded' AND created_at >= ?`
        )
        .bind(userId, dayPrefix)
        .first<{cnt: number}>();
      return row?.cnt ?? 0;
    },

    async createAiRequest(record): Promise<void> {
      await db
        .prepare(`
          INSERT OR IGNORE INTO ai_requests (
            id, operation_id, user_id, subscription_tier, feature,
            privacy_classification, status, credits_reserved, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?)
        `)
        .bind(
          record.id,
          record.operationId,
          record.userId,
          record.subscriptionTier,
          record.feature,
          record.privacyClassification,
          record.creditsReserved,
          new Date().toISOString()
        )
        .run();
    },

    async completeAiRequest(params): Promise<void> {
      await db
        .prepare(`
          UPDATE ai_requests SET
            selected_provider_id = ?, selected_model_id = ?, status = ?,
            attempt_count = ?, fallback_count = ?, credits_charged = ?,
            latency_ms = ?, error_category = ?, cached_hit = ?, completed_at = ?
          WHERE id = ?
        `)
        .bind(
          params.selectedProviderId,
          params.selectedModelId,
          params.status,
          params.attemptCount,
          params.fallbackCount,
          params.creditsCharged,
          params.latencyMs,
          params.errorCategory,
          params.cachedHit ? 1 : 0,
          new Date().toISOString(),
          params.id
        )
        .run();
    },

    async recordAttempt(params): Promise<void> {
      await db
        .prepare(`
          INSERT INTO ai_request_attempts (
            id, request_id, user_id, feature, provider_id, model_id,
            attempt_number, started_at, completed_at, input_tokens, output_tokens,
            neurons_used, status, error_category, error_summary, latency_ms,
            estimated_cost_usd, fallback_reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(
          params.id,
          params.requestId,
          params.userId,
          params.feature,
          params.providerId,
          params.modelId,
          params.attemptNumber,
          params.startedAt,
          params.completedAt,
          params.inputTokens,
          params.outputTokens,
          params.neuronsUsed,
          params.status,
          params.errorCategory ?? null,
          params.errorSummary ?? null,
          params.latencyMs,
          params.estimatedCostUsd,
          params.fallbackReason ?? null
        )
        .run();
    },

    async recordFallbackEvent(params): Promise<void> {
      await db
        .prepare(`
          INSERT INTO ai_fallback_events (
            id, request_id, user_id, feature, from_provider_id, to_provider_id,
            reason_category, reason_summary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(
          params.id,
          params.requestId,
          params.userId,
          params.feature,
          params.fromProviderId,
          params.toProviderId,
          params.reasonCategory,
          params.reasonSummary,
          new Date().toISOString()
        )
        .run();
    },

    async getCachedResponse(cacheKey, userId) {
      const now = new Date().toISOString();
      const row = await db
        .prepare(
          'SELECT provider_id, model_id, response_json FROM ai_response_cache WHERE cache_key = ? AND user_id = ? AND expires_at > ? LIMIT 1'
        )
        .bind(cacheKey, userId, now)
        .first<{provider_id: AiProviderId; model_id: string; response_json: string}>();
      if (!row) return null;
      return {
        providerId: row.provider_id,
        modelId: row.model_id,
        responseJson: row.response_json,
      };
    },

    async setCachedResponse(params): Promise<void> {
      await db
        .prepare(`
          INSERT INTO ai_response_cache (
            cache_key, user_id, operation_type, privacy_classification,
            provider_id, model_id, response_json, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(cache_key) DO UPDATE SET
            response_json = excluded.response_json,
            expires_at = excluded.expires_at
        `)
        .bind(
          params.cacheKey,
          params.userId,
          params.operationType,
          params.privacyClassification,
          params.providerId,
          params.modelId,
          params.responseJson,
          params.expiresAt,
          new Date().toISOString()
        )
        .run();
    },

    async getCreditBalance(userId): Promise<number> {
      const nowIso = new Date().toISOString();
      const row = await db
        .prepare(
          `SELECT COALESCE(SUM(delta), 0) as balance
           FROM ai_credit_ledger
           WHERE user_id = ? AND status IN ('committed', 'reserved')
             AND (expires_at IS NULL OR expires_at > ?)`
        )
        .bind(userId, nowIso)
        .first<{balance: number}>();
      return Math.max(0, row?.balance ?? 0);
    },

    async getExistingCreditStatusForOperation(userId, operationId) {
      const row = await db
        .prepare(
          'SELECT status FROM ai_credit_ledger WHERE user_id = ? AND operation_id = ? AND delta < 0 LIMIT 1'
        )
        .bind(userId, operationId)
        .first<{status: string}>();
      return (row?.status as 'reserved' | 'committed' | 'refunded' | undefined) ?? null;
    },

    async reserveCredits(params) {
      const nowIso = new Date().toISOString();
      const existing = await db
        .prepare(
          'SELECT id, status FROM ai_credit_ledger WHERE user_id = ? AND operation_id = ? AND delta < 0 LIMIT 1'
        )
        .bind(params.userId, params.operationId)
        .first<{id: string; status: string}>();
      if (existing) {
        return {
          ok: true,
          balanceAfter: await this.getCreditBalance(params.userId),
          alreadyHandled: true,
        };
      }

      const bal = await this.getCreditBalance(params.userId);
      if (bal < params.amount) {
        return {
          ok: false,
          balanceAfter: bal,
          reason: `Insufficient AI credits (requires ${params.amount}, available ${bal}).`,
        };
      }

      // Atomic conditional insert checking current balance inside SQL
      const ledgerId = generateId('cred');
      const insertRes = await db
        .prepare(`
          INSERT INTO ai_credit_ledger (
            id, user_id, bucket, delta, status, operation_id, operation_type, created_at
          )
          SELECT ?, ?, 'usage', ?, 'reserved', ?, ?, ?
          WHERE (
            SELECT COALESCE(SUM(delta), 0)
            FROM ai_credit_ledger
            WHERE user_id = ? AND status IN ('committed', 'reserved')
              AND (expires_at IS NULL OR expires_at > ?)
          ) >= ?
        `)
        .bind(
          ledgerId,
          params.userId,
          -Math.abs(params.amount),
          params.operationId,
          params.operationType,
          nowIso,
          params.userId,
          nowIso,
          params.amount
        )
        .run();

      const changes = (insertRes.meta as {changes?: number} | undefined)?.changes ?? 1;
      if (changes === 0) {
        const after = await this.getCreditBalance(params.userId);
        return {
          ok: false,
          balanceAfter: after,
          reason: `Insufficient AI credits (requires ${params.amount}, available ${after}).`,
        };
      }

      return {ok: true, balanceAfter: Math.max(0, bal - params.amount)};
    },

    async commitCredits(params): Promise<void> {
      await db
        .prepare(`
          UPDATE ai_credit_ledger
          SET status = 'committed', tokens_used = ?, estimated_cost_usd = ?
          WHERE user_id = ? AND operation_id = ? AND status = 'reserved'
        `)
        .bind(params.tokensUsed, params.estimatedCostUsd, params.userId, params.operationId)
        .run();
    },

    async refundCredits(params): Promise<void> {
      await db
        .prepare(`
          UPDATE ai_credit_ledger
          SET status = 'refunded'
          WHERE user_id = ? AND operation_id = ? AND status = 'reserved'
        `)
        .bind(params.userId, params.operationId)
        .run();
    },

    async grantCredits(params): Promise<void> {
      const now = new Date().toISOString();
      await db
        .prepare(`
          INSERT INTO ai_credit_ledger (
            id, user_id, bucket, delta, status, operation_id, operation_type, expires_at, created_at
          ) VALUES (?, ?, ?, ?, 'committed', ?, ?, ?, ?)
        `)
        .bind(
          generateId('cred'),
          params.userId,
          params.bucket,
          Math.abs(params.amount),
          params.operationId,
          params.operationType,
          params.expiresAt ?? null,
          now
        )
        .run();
    },

    async listConversations(userId): Promise<AiConversationRecord[]> {
      const res = await db
        .prepare(
          'SELECT * FROM ai_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50'
        )
        .bind(userId)
        .all<Record<string, unknown>>();
      return res.results.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        title: String(r.title),
        operationType: r.operation_type as AiOperationType,
        allowWorkspaceContext: Number(r.allow_workspace_context) === 1,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
    },

    async getConversation(userId, conversationId): Promise<AiConversationRecord | null> {
      const r = await db
        .prepare('SELECT * FROM ai_conversations WHERE id = ? AND user_id = ? LIMIT 1')
        .bind(conversationId, userId)
        .first<Record<string, unknown>>();
      if (!r) return null;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        title: String(r.title),
        operationType: r.operation_type as AiOperationType,
        allowWorkspaceContext: Number(r.allow_workspace_context) === 1,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    },

    async createConversation(params): Promise<AiConversationRecord> {
      const now = new Date().toISOString();
      await db
        .prepare(`
          INSERT INTO ai_conversations (
            id, user_id, title, operation_type, allow_workspace_context, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(
          params.id,
          params.userId,
          params.title,
          params.operationType,
          params.allowWorkspaceContext ? 1 : 0,
          now,
          now
        )
        .run();
      return {...params, createdAt: now, updatedAt: now};
    },

    async updateConversation(userId, conversationId, patch): Promise<void> {
      const cur = await this.getConversation(userId, conversationId);
      if (!cur) return;
      await db
        .prepare(`
          UPDATE ai_conversations SET title = ?, allow_workspace_context = ?, updated_at = ?
          WHERE id = ? AND user_id = ?
        `)
        .bind(
          patch.title ?? cur.title,
          patch.allowWorkspaceContext !== undefined
            ? patch.allowWorkspaceContext
              ? 1
              : 0
            : cur.allowWorkspaceContext
              ? 1
              : 0,
          new Date().toISOString(),
          conversationId,
          userId
        )
        .run();
    },

    async deleteConversation(userId, conversationId): Promise<void> {
      await db
        .prepare('DELETE FROM ai_conversations WHERE id = ? AND user_id = ?')
        .bind(conversationId, userId)
        .run();
    },

    async listConversationMessages(
      userId,
      conversationId,
      limit = 60
    ): Promise<AiConversationMessageRecord[]> {
      const res = await db
        .prepare(
          'SELECT * FROM ai_conversation_messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC LIMIT ?'
        )
        .bind(conversationId, userId, limit)
        .all<Record<string, unknown>>();
      return res.results.map((r) => ({
        id: String(r.id),
        conversationId: String(r.conversation_id),
        userId: String(r.user_id),
        role: r.role as 'user' | 'assistant',
        content: String(r.content),
        operationType: r.operation_type as AiOperationType,
        providerId: (r.provider_id as AiProviderId | null) ?? null,
        modelId: (r.model_id as string | null) ?? null,
        creditsUsed: Number(r.credits_used),
        isLocalFallback: Number(r.is_local_fallback) === 1,
        structured: parseJson<AiStructuredIdeaOutput | null>(
          r.structured_json as string | null,
          null
        ),
        privacyClassification: (r.privacy_classification as PrivacyClassification | null) ?? null,
        createdAt: String(r.created_at),
      }));
    },

    async appendConversationMessage(msg): Promise<AiConversationMessageRecord> {
      const now = new Date().toISOString();
      await db
        .prepare(`
          INSERT INTO ai_conversation_messages (
            id, conversation_id, user_id, role, content, operation_type,
            provider_id, model_id, credits_used, is_local_fallback,
            structured_json, privacy_classification, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(
          msg.id,
          msg.conversationId,
          msg.userId,
          msg.role,
          msg.content,
          msg.operationType,
          msg.providerId,
          msg.modelId,
          msg.creditsUsed,
          msg.isLocalFallback ? 1 : 0,
          msg.structured ? JSON.stringify(msg.structured) : null,
          msg.privacyClassification,
          now
        )
        .run();
      await db
        .prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ? AND user_id = ?')
        .bind(now, msg.conversationId, msg.userId)
        .run();
      return {...msg, createdAt: now};
    },

    async getWorkspaceSnapshot(userId): Promise<AiWorkspaceSnapshot> {
      const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
      const cutoffDate = sevenDaysAgo.slice(0, 10);

      const [tasksRes, habitsRes, goalsRes, projRow, focusRow] = await Promise.all([
        db
          .prepare(
            'SELECT id, title, status, priority, due_date, scheduled_time, estimated_minutes, category FROM tasks WHERE user_id = ? AND deleted_at IS NULL LIMIT 100'
          )
          .bind(userId)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            'SELECT title, category, weekly_target, completed_dates_json, is_paused FROM habits WHERE user_id = ? AND deleted_at IS NULL AND is_archived = 0'
          )
          .bind(userId)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            "SELECT title, category, numeric_current, numeric_target, unit_label, target_date FROM goals WHERE user_id = ? AND deleted_at IS NULL AND status = 'active'"
          )
          .bind(userId)
          .all<Record<string, unknown>>(),
        db
          .prepare(
            "SELECT COUNT(*) as cnt FROM projects WHERE user_id = ? AND deleted_at IS NULL AND status = 'active'"
          )
          .bind(userId)
          .first<{cnt: number}>(),
        db
          .prepare(
            'SELECT COALESCE(SUM(actual_minutes), 0) as mins FROM focus_sessions WHERE user_id = ? AND started_at >= ?'
          )
          .bind(userId, sevenDaysAgo)
          .first<{mins: number}>(),
      ]);

      return {
        tasks: tasksRes.results.map((t) => ({
          id: String(t.id),
          title: String(t.title),
          status: String(t.status),
          priority: String(t.priority),
          dueDate: (t.due_date as string | null) ?? null,
          scheduledTime: (t.scheduled_time as string | null) ?? null,
          estimatedMinutes: Number(t.estimated_minutes || 30),
          category: String(t.category || 'General'),
        })),
        habits: habitsRes.results.map((h) => {
          const dates = parseJson<string[]>(h.completed_dates_json as string, []);
          return {
            title: String(h.title),
            category: String(h.category || 'General'),
            weeklyTarget: Number(h.weekly_target || 7),
            completedCount7d: dates.filter((d) => d >= cutoffDate).length,
            isPaused: Number(h.is_paused) === 1,
          };
        }),
        goals: goalsRes.results.map((g) => ({
          title: String(g.title),
          category: String(g.category || 'Personal'),
          numericCurrent: Number(g.numeric_current || 0),
          numericTarget: Number(g.numeric_target || 100),
          unitLabel: String(g.unit_label || '%'),
          targetDate: (g.target_date as string | null) ?? null,
        })),
        focusMinutesLast7Days: Number(focusRow?.mins ?? 0),
        activeProjectsCount: Number(projRow?.cnt ?? 0),
      };
    },

    async writeConfigAuditLog(params): Promise<void> {
      await db
        .prepare(`
          INSERT INTO ai_config_audit_logs (
            id, actor_user_id, action, target_type, target_id, reason, changes_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(
          generateId('aiaud'),
          params.actorUserId,
          params.action,
          params.targetType,
          params.targetId,
          params.reason,
          JSON.stringify(params.changes),
          new Date().toISOString()
        )
        .run();
    },
  };
}
