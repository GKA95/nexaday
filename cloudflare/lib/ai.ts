import {executeAiGateway, streamAiGateway} from '../../server/ai/gateway.ts';
import {buildLocalSnapshotInsights} from '../../server/ai/providers/local.ts';
import type {AiOperationType, AiUserContext} from '../../server/ai/types.ts';
import type {D1Database, Env, UserRow} from '../types.ts';
import {buildWorkerAiRuntimeEnv, createD1AiStore} from './ai-store-d1.ts';
import {trackAnalyticsEvent} from './db.ts';
import {isAdminRole, resolveUserEntitlement} from './entitlements.ts';

export async function runLocalRuleBasedAnalysis(db: D1Database, userId: string) {
  const store = createD1AiStore(db);
  const [snapshot, unreviewedRes] = await Promise.all([
    store.getWorkspaceSnapshot(userId),
    db
      .prepare(
        "SELECT id, title FROM ideas WHERE user_id = ? AND deleted_at IS NULL AND stage = 'Captured' LIMIT 5"
      )
      .bind(userId)
      .all<{id: string; title: string}>(),
  ]);
  const insights = buildLocalSnapshotInsights(snapshot);

  return {
    mode: 'local_rule_based' as const,
    creditsConsumed: 0,
    summary: {
      pendingCount: insights.pendingCount,
      overdueCount: insights.overdueCount,
      todayEstimatedMinutes: insights.todayEstimatedMinutes,
      activeHabitsCount: snapshot.habits.length,
      unreviewedIdeasCount: unreviewedRes.results.length,
      focusMinutesLast7Days: snapshot.focusMinutesLast7Days,
      activeProjectsCount: snapshot.activeProjectsCount,
    },
    topPriorities: insights.topPriorities.slice(0, 3),
    conflicts: insights.conflicts,
    unreviewedIdeas: unreviewedRes.results,
    habitConsistency: insights.habitConsistency,
    goalProgress: insights.goalProgress,
    recommendations: insights.recommendations,
  };
}

export async function executeMultiLlmOperation(
  db: D1Database,
  env: Env,
  params: {
    user: UserRow;
    operationType: AiOperationType;
    genericTopic: string;
    operationId: string;
    messages?: Array<{role: 'user' | 'assistant' | 'system'; content: string}>;
    conversationId?: string;
    privacyClassification?:
      | 'generic_public'
      | 'non_confidential'
      | 'personal_productivity'
      | 'confidential_business'
      | 'private_academic'
      | 'sensitive_personal';
    allowWorkspaceContext?: boolean;
    preferredProvider?: 'groq' | 'gemini' | 'cloudflare' | 'openrouter' | 'local';
    maxOutputTokens?: number;
  }
) {
  const store = createD1AiStore(db);
  const runtimeEnv = buildWorkerAiRuntimeEnv(env);
  const entitlement = await resolveUserEntitlement(db, params.user, env);
  const adminBypass = isAdminRole(params.user.role);

  const userContext: AiUserContext = {
    userId: params.user.id,
    subscriptionTier: entitlement.planCode,
    ageVerifiedForAi: params.user.age_verified_for_ai === 1,
    aiConsentGranted: params.user.ai_consent_granted === 1,
    timezone: params.user.timezone,
  };

  const gatewayRes = await executeAiGateway(
    {store, env: runtimeEnv},
    {
      user: userContext,
      isAdmin: adminBypass,
      request: {
        operationId: params.operationId,
        operationType: params.operationType,
        genericTopic: params.genericTopic,
        messages: params.messages,
        conversationId: params.conversationId,
        privacyClassification: params.privacyClassification,
        allowWorkspaceContext: params.allowWorkspaceContext,
        preferredProvider: params.preferredProvider,
        maxOutputTokens: params.maxOutputTokens,
      },
    }
  );

  const remainingCredits = await store.getCreditBalance(params.user.id);
  await trackAnalyticsEvent(db, 'ai_operation_completed', params.user.id, {
    operationType: params.operationType,
    providerId: gatewayRes.providerId,
    model: gatewayRes.modelId,
    creditsCharged: gatewayRes.creditsCharged,
    fallbackUsed: gatewayRes.fallbackUsed,
  });

  const actionStepObjects = Array.isArray(gatewayRes.structured.structuredData?.actionStepObjects)
    ? (gatewayRes.structured.structuredData!.actionStepObjects as Array<{
        title: string;
        estimatedMinutes?: number;
        priority?: string;
      }>)
    : gatewayRes.structured.actionSteps.map((s) => ({
        title: s,
        estimatedMinutes: 30,
        priority: 'medium',
      }));

  return {
    id: gatewayRes.requestId,
    mode: gatewayRes.isLocalFallback ? ('local_intelligence' as const) : ('multi_llm_gateway' as const),
    providerId: gatewayRes.providerId,
    model: gatewayRes.modelId,
    isLocalFallback: gatewayRes.isLocalFallback,
    fallbackUsed: gatewayRes.fallbackUsed,
    attemptsCount: gatewayRes.attemptsCount,
    latencyMs: gatewayRes.latencyMs,
    cachedHit: gatewayRes.cachedHit,
    privacyClassification: gatewayRes.privacyClassification,
    creditsConsumed: gatewayRes.creditsCharged,
    remainingCredits,
    disclosure: gatewayRes.disclosure,
    conversationId: gatewayRes.conversationId,
    messageId: gatewayRes.messageId,
    text: gatewayRes.text,
    usage: gatewayRes.usage,
    result: {
      suggestedTitle: gatewayRes.structured.suggestedTitle,
      summary: gatewayRes.structured.summary,
      problemIdentified: gatewayRes.structured.problemIdentified,
      proposedSolution: gatewayRes.structured.proposedSolution,
      targetAudience: gatewayRes.structured.targetAudience,
      challenges:
        gatewayRes.structured.challenges.length > 0
          ? gatewayRes.structured.challenges.map((c) => `- ${c}`).join('\n')
          : '',
      challengesList: gatewayRes.structured.challenges,
      actionSteps: actionStepObjects,
      actionStepsList: gatewayRes.structured.actionSteps,
      validationQuestions: gatewayRes.structured.validationQuestions,
      disclaimer: gatewayRes.structured.disclaimer,
    },
  };
}

export {streamAiGateway, buildWorkerAiRuntimeEnv, createD1AiStore};
