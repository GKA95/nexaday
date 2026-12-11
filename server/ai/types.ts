export type AiProviderId = 'groq' | 'gemini' | 'cloudflare' | 'openrouter' | 'local';

export type AiOperationType =
  | 'chat'
  | 'task_breakdown'
  | 'daily_schedule'
  | 'idea_development'
  | 'weekly_review'
  | 'project_roadmap'
  | 'research_assistance'
  | 'business_analysis'
  | 'goal_development'
  | 'habit_recommendations'
  | 'productivity_summary';

export type PrivacyClassification =
  | 'generic_public'
  | 'non_confidential'
  | 'personal_productivity'
  | 'confidential_business'
  | 'private_academic'
  | 'sensitive_personal';

export type ProviderHealthStatus =
  | 'available'
  | 'degraded'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'unconfigured'
  | 'disabled'
  | 'unavailable';

export type CircuitBreakerState = 'closed' | 'open' | 'half_open';

export type NormalizedAiErrorCategory =
  | 'rate_limit'
  | 'quota_exhausted'
  | 'auth_failure'
  | 'timeout'
  | 'network_error'
  | 'invalid_output'
  | 'safety_refusal'
  | 'invalid_request'
  | 'unsupported_capability'
  | 'paid_blocked'
  | 'privacy_blocked'
  | 'circuit_open'
  | 'server_error'
  | 'unconfigured';

export type AiModelCapability =
  | 'chat'
  | 'structured_output'
  | 'streaming'
  | 'planning'
  | 'reasoning'
  | 'summarization'
  | 'research'
  | 'business';

export interface AiProviderConfig {
  id: AiProviderId;
  displayName: string;
  isEnabled: boolean;
  routingPriority: number;
  isFreeTierOnly: boolean;
  allowPaidModels: boolean;
  healthStatus: ProviderHealthStatus;
  lastHealthAt: string | null;
  lastErrorCategory: NormalizedAiErrorCategory | null;
  lastErrorMessage: string | null;
  rateLimitRpm: number;
  rateLimitRpd: number;
  tokenLimitTpm: number;
  tokenLimitTpd: number;
  dailyNeuronLimit: number;
  monthlyBudgetUsd: number;
  maxAttempts: number;
  timeoutMs: number;
  configJson: Record<string, unknown>;
  updatedAt: string;
}

export interface AiModelConfig {
  id: string;
  providerId: AiProviderId;
  modelId: string;
  displayName: string;
  capabilities: AiModelCapability[];
  contextWindow: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  supportsStructuredOutput: boolean;
  supportsStreaming: boolean;
  isFreeTier: boolean;
  isCommercialUseAllowed: boolean;
  privacyTier: 'restricted' | 'standard' | 'local_private';
  regionalAvailability: string;
  rpmLimit: number;
  tpmLimit: number;
  estimatedInputCostPer1m: number;
  estimatedOutputCostPer1m: number;
  isEnabled: boolean;
  routingPriority: number;
  featureTags: string[];
  updatedAt: string;
}

export interface AiPrivacyPolicy {
  providerId: AiProviderId;
  termsSummary: string;
  commercialUsePermitted: boolean;
  dataRetentionPolicy: string;
  trainsOnData: boolean;
  regionalRestrictions: string;
  ageRestrictionMin: number;
  privacySettingsNotes: string;
  approvedClassifications: PrivacyClassification[];
  isReviewedApproved: boolean;
  reviewedBy: string | null;
  reviewedAt: string | null;
  updatedAt: string;
}

export interface AiCircuitBreakerRecord {
  providerId: AiProviderId;
  state: CircuitBreakerState;
  failureCount: number;
  consecutiveSuccesses: number;
  lastFailureAt: string | null;
  openUntil: string | null;
  retryAfterUntil: string | null;
  lastErrorCategory: NormalizedAiErrorCategory | null;
  updatedAt: string;
}

export interface AiQuotaWindowRecord {
  providerId: AiProviderId;
  windowType: 'minute' | 'day' | 'month';
  windowKey: string;
  requestCount: number;
  failedCount: number;
  inputTokens: number;
  outputTokens: number;
  neuronsUsed: number;
  estimatedCostUsd: number;
  isEstimated: boolean;
  updatedAt: string;
}

export interface AiFeatureRoute {
  operationType: AiOperationType;
  preferredProviderId: AiProviderId | null;
  preferredModelId: string | null;
  allowFallback: boolean;
  maxOutputTokens: number;
  creditCost: number;
  updatedAt: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface AiWorkspaceTaskSummary {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  scheduledTime?: string | null;
  estimatedMinutes: number;
  category: string;
}

export interface AiWorkspaceHabitSummary {
  title: string;
  category: string;
  weeklyTarget: number;
  completedCount7d: number;
  isPaused: boolean;
}

export interface AiWorkspaceGoalSummary {
  title: string;
  category: string;
  numericCurrent: number;
  numericTarget: number;
  unitLabel: string;
  targetDate: string | null;
}

export interface AiWorkspaceSnapshot {
  tasks: AiWorkspaceTaskSummary[];
  habits: AiWorkspaceHabitSummary[];
  goals: AiWorkspaceGoalSummary[];
  focusMinutesLast7Days: number;
  activeProjectsCount: number;
}

export interface AiUserContext {
  userId: string;
  subscriptionTier: string;
  ageVerifiedForAi: boolean;
  aiConsentGranted: boolean;
  countryCode?: string;
  timezone?: string;
}

export interface AiGatewayRequest {
  operationId: string;
  operationType: AiOperationType;
  genericTopic: string;
  messages?: AiChatMessage[];
  conversationId?: string;
  privacyClassification?: PrivacyClassification;
  allowWorkspaceContext?: boolean;
  preferredProvider?: AiProviderId;
  maxOutputTokens?: number;
  stream?: boolean;
  workspaceSnapshot?: AiWorkspaceSnapshot;
}

export interface AiStructuredIdeaOutput {
  suggestedTitle: string;
  summary: string;
  problemIdentified: string;
  proposedSolution: string;
  targetAudience: string;
  challenges: string[];
  actionSteps: string[];
  validationQuestions: string[];
  disclaimer: string;
  structuredData?: Record<string, unknown>;
}

export interface AiAttemptSummary {
  providerId: AiProviderId;
  modelId: string;
  attemptNumber: number;
  status: 'succeeded' | 'failed' | 'skipped';
  errorCategory?: NormalizedAiErrorCategory;
  errorSummary?: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  neuronsUsed: number;
  estimatedCostUsd: number;
  fallbackReason?: string;
}

export interface AiGatewayResponse {
  ok: boolean;
  requestId: string;
  operationId: string;
  operationType: AiOperationType;
  providerId: AiProviderId;
  modelId: string;
  isLocalFallback: boolean;
  fallbackUsed: boolean;
  attemptsCount: number;
  attempts: AiAttemptSummary[];
  latencyMs: number;
  cachedHit: boolean;
  privacyClassification: PrivacyClassification;
  creditsCharged: number;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    neuronsUsed: number;
    estimatedCostUsd: number;
  };
  text: string;
  structured: AiStructuredIdeaOutput;
  disclosure: string;
  conversationId?: string;
  messageId?: string;
}

export interface AiProviderGenerateParams {
  model: AiModelConfig;
  systemPrompt: string;
  userPrompt: string;
  messages: AiChatMessage[];
  maxOutputTokens: number;
  temperature: number;
  expectJson: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface AiProviderGenerateResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  neuronsUsed: number;
  estimatedCostUsd: number;
  isEstimatedUsage: boolean;
  rawFinishReason?: string;
}

export interface AiProviderStreamChunk {
  type: 'delta' | 'done';
  delta?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    neuronsUsed: number;
    estimatedCostUsd: number;
    isEstimatedUsage: boolean;
  };
}

export class NormalizedAiError extends Error {
  readonly category: NormalizedAiErrorCategory;
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly retryAfterSeconds?: number;
  readonly providerId: AiProviderId;

  constructor(params: {
    providerId: AiProviderId;
    category: NormalizedAiErrorCategory;
    message: string;
    retryable?: boolean;
    statusCode?: number;
    retryAfterSeconds?: number;
  }) {
    super(params.message);
    this.name = 'NormalizedAiError';
    this.providerId = params.providerId;
    this.category = params.category;
    this.retryable =
      params.retryable ??
      ['rate_limit', 'timeout', 'network_error', 'server_error', 'invalid_output'].includes(
        params.category
      );
    this.statusCode = params.statusCode;
    this.retryAfterSeconds = params.retryAfterSeconds;
  }
}

export interface AiBindingLike {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options?: Record<string, unknown>
  ): Promise<unknown>;
}

export interface AiRuntimeEnv {
  groqApiKey?: string;
  geminiApiKey?: string;
  openrouterApiKey?: string;
  cloudflareAiBinding?: AiBindingLike;
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;
  primaryProvider?: AiProviderId;
  secondaryProvider?: AiProviderId;
  backupProvider?: AiProviderId;
  additionalBackupProvider?: AiProviderId;
  freeOnly?: boolean;
  paidFallbackEnabled?: boolean;
  monthlyPaidBudgetUsd?: number;
  maxRequestAttempts?: number;
  requestTimeoutMs?: number;
  defaultMaxOutputTokens?: number;
  fetchImpl?: typeof fetch;
}

export interface AiProviderAdapter {
  readonly providerId: AiProviderId;
  isConfigured(env: AiRuntimeEnv): boolean;
  generate(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): Promise<AiProviderGenerateResult>;
  generateStream(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv
  ): AsyncGenerator<AiProviderStreamChunk, void, unknown>;
  checkHealth(
    model: AiModelConfig,
    env: AiRuntimeEnv
  ): Promise<{ok: boolean; latencyMs: number; message: string; category?: NormalizedAiErrorCategory}>;
}

export interface AiConversationRecord {
  id: string;
  userId: string;
  title: string;
  operationType: AiOperationType;
  allowWorkspaceContext: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AiConversationMessageRecord {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  operationType: AiOperationType;
  providerId: AiProviderId | null;
  modelId: string | null;
  creditsUsed: number;
  isLocalFallback: boolean;
  structured: AiStructuredIdeaOutput | null;
  privacyClassification: PrivacyClassification | null;
  createdAt: string;
}

export interface AiStoreAdapter {
  getSystemSetting<T>(key: string, fallback: T): Promise<T>;
  setSystemSetting(key: string, value: unknown): Promise<void>;

  listProviders(): Promise<AiProviderConfig[]>;
  getProvider(providerId: AiProviderId): Promise<AiProviderConfig | null>;
  updateProvider(
    providerId: AiProviderId,
    patch: Partial<Omit<AiProviderConfig, 'id'>>
  ): Promise<void>;

  listModels(providerId?: AiProviderId): Promise<AiModelConfig[]>;
  getModel(id: string): Promise<AiModelConfig | null>;
  upsertModel(model: AiModelConfig): Promise<void>;
  updateModel(id: string, patch: Partial<Omit<AiModelConfig, 'id' | 'providerId'>>): Promise<void>;

  listPrivacyPolicies(): Promise<AiPrivacyPolicy[]>;
  getPrivacyPolicy(providerId: AiProviderId): Promise<AiPrivacyPolicy | null>;
  updatePrivacyPolicy(
    providerId: AiProviderId,
    patch: Partial<Omit<AiPrivacyPolicy, 'providerId'>>
  ): Promise<void>;

  listCircuitBreakers(): Promise<AiCircuitBreakerRecord[]>;
  getCircuitBreaker(providerId: AiProviderId): Promise<AiCircuitBreakerRecord | null>;
  saveCircuitBreaker(record: AiCircuitBreakerRecord): Promise<void>;

  getQuotaUsage(
    providerId: AiProviderId,
    windowType: 'minute' | 'day' | 'month',
    windowKey: string
  ): Promise<AiQuotaWindowRecord>;
  listQuotaUsageForWindow(
    windowType: 'minute' | 'day' | 'month',
    windowKey: string
  ): Promise<AiQuotaWindowRecord[]>;
  incrementQuotaUsage(params: {
    providerId: AiProviderId;
    windowType: 'minute' | 'day' | 'month';
    windowKey: string;
    requestsDelta: number;
    failedDelta: number;
    inputTokensDelta: number;
    outputTokensDelta: number;
    neuronsDelta: number;
    estimatedCostDelta: number;
    isEstimated: boolean;
  }): Promise<void>;

  listFeatureRoutes(): Promise<AiFeatureRoute[]>;
  getFeatureRoute(operationType: AiOperationType): Promise<AiFeatureRoute | null>;
  upsertFeatureRoute(route: AiFeatureRoute): Promise<void>;

  getUserDailyRequestCount(userId: string, dayPrefix: string): Promise<number>;

  createAiRequest(record: {
    id: string;
    operationId: string;
    userId: string;
    subscriptionTier: string;
    feature: AiOperationType;
    privacyClassification: PrivacyClassification;
    creditsReserved: number;
  }): Promise<void>;
  completeAiRequest(params: {
    id: string;
    selectedProviderId: AiProviderId | null;
    selectedModelId: string | null;
    status: 'succeeded' | 'failed';
    attemptCount: number;
    fallbackCount: number;
    creditsCharged: number;
    latencyMs: number;
    errorCategory: NormalizedAiErrorCategory | null;
    cachedHit: boolean;
  }): Promise<void>;
  recordAttempt(params: {
    id: string;
    requestId: string;
    userId: string;
    feature: AiOperationType;
    providerId: AiProviderId;
    modelId: string;
    attemptNumber: number;
    startedAt: string;
    completedAt: string;
    inputTokens: number;
    outputTokens: number;
    neuronsUsed: number;
    status: 'succeeded' | 'failed' | 'skipped';
    errorCategory?: NormalizedAiErrorCategory;
    errorSummary?: string;
    latencyMs: number;
    estimatedCostUsd: number;
    fallbackReason?: string;
  }): Promise<void>;
  recordFallbackEvent(params: {
    id: string;
    requestId: string;
    userId: string;
    feature: AiOperationType;
    fromProviderId: AiProviderId;
    toProviderId: AiProviderId;
    reasonCategory: NormalizedAiErrorCategory;
    reasonSummary: string;
  }): Promise<void>;

  getCachedResponse(cacheKey: string, userId: string): Promise<{
    providerId: AiProviderId;
    modelId: string;
    responseJson: string;
  } | null>;
  setCachedResponse(params: {
    cacheKey: string;
    userId: string;
    operationType: AiOperationType;
    privacyClassification: PrivacyClassification;
    providerId: AiProviderId;
    modelId: string;
    responseJson: string;
    expiresAt: string;
  }): Promise<void>;

  getCreditBalance(userId: string): Promise<number>;
  getExistingCreditStatusForOperation(
    userId: string,
    operationId: string
  ): Promise<'reserved' | 'committed' | 'refunded' | null>;
  reserveCredits(params: {
    userId: string;
    amount: number;
    operationId: string;
    operationType: string;
  }): Promise<{ok: boolean; balanceAfter: number; alreadyHandled?: boolean; reason?: string}>;
  commitCredits(params: {
    userId: string;
    operationId: string;
    tokensUsed: number;
    estimatedCostUsd: number;
  }): Promise<void>;
  refundCredits(params: {userId: string; operationId: string}): Promise<void>;
  grantCredits(params: {
    userId: string;
    bucket: 'monthly' | 'promotional' | 'purchased';
    amount: number;
    operationId: string;
    operationType: string;
    expiresAt?: string | null;
  }): Promise<void>;

  listConversations(userId: string): Promise<AiConversationRecord[]>;
  getConversation(userId: string, conversationId: string): Promise<AiConversationRecord | null>;
  createConversation(params: {
    id: string;
    userId: string;
    title: string;
    operationType: AiOperationType;
    allowWorkspaceContext: boolean;
  }): Promise<AiConversationRecord>;
  updateConversation(
    userId: string,
    conversationId: string,
    patch: {title?: string; allowWorkspaceContext?: boolean}
  ): Promise<void>;
  deleteConversation(userId: string, conversationId: string): Promise<void>;
  listConversationMessages(
    userId: string,
    conversationId: string,
    limit?: number
  ): Promise<AiConversationMessageRecord[]>;
  appendConversationMessage(msg: Omit<AiConversationMessageRecord, 'createdAt'>): Promise<AiConversationMessageRecord>;

  getWorkspaceSnapshot(userId: string): Promise<AiWorkspaceSnapshot>;

  writeConfigAuditLog(params: {
    actorUserId: string;
    action: string;
    targetType: string;
    targetId: string;
    reason: string;
    changes: Record<string, unknown>;
  }): Promise<void>;
}
