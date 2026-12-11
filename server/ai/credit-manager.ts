import type {AiOperationType, AiStoreAdapter} from './types.ts';

const DEFAULT_COSTS: Record<AiOperationType, number> = {
  chat: 1,
  task_breakdown: 1,
  daily_schedule: 1,
  idea_development: 2,
  weekly_review: 2,
  project_roadmap: 3,
  research_assistance: 5,
  business_analysis: 5,
  goal_development: 2,
  habit_recommendations: 1,
  productivity_summary: 1,
};

export async function getFeatureCreditCost(
  store: AiStoreAdapter,
  operationType: AiOperationType
): Promise<number> {
  const route = await store.getFeatureRoute(operationType);
  if (route && typeof route.creditCost === 'number' && route.creditCost >= 0) {
    return route.creditCost;
  }
  const settingsCosts = await store.getSystemSetting<Record<string, number>>(
    'ai_credit_costs',
    DEFAULT_COSTS
  );
  return settingsCosts[operationType] ?? DEFAULT_COSTS[operationType] ?? 1;
}

export async function reserveLogicalOperationCredits(params: {
  store: AiStoreAdapter;
  userId: string;
  operationId: string;
  operationType: AiOperationType;
  isAdmin: boolean;
  skipReservation?: boolean;
}): Promise<{
  ok: boolean;
  reservedAmount: number;
  balanceAfter: number;
  reason?: string;
}> {
  if (params.skipReservation || params.isAdmin) {
    const bal = await params.store.getCreditBalance(params.userId);
    return {ok: true, reservedAmount: 0, balanceAfter: bal};
  }

  const cost = await getFeatureCreditCost(params.store, params.operationType);
  if (cost <= 0) {
    const bal = await params.store.getCreditBalance(params.userId);
    return {ok: true, reservedAmount: 0, balanceAfter: bal};
  }

  const existingStatus = await params.store.getExistingCreditStatusForOperation(
    params.userId,
    params.operationId
  );
  if (existingStatus === 'committed' || existingStatus === 'reserved') {
    const bal = await params.store.getCreditBalance(params.userId);
    return {ok: true, reservedAmount: cost, balanceAfter: bal};
  }

  const res = await params.store.reserveCredits({
    userId: params.userId,
    amount: cost,
    operationId: params.operationId,
    operationType: params.operationType,
  });

  if (!res.ok) {
    return {
      ok: false,
      reservedAmount: 0,
      balanceAfter: res.balanceAfter,
      reason: res.reason || `Insufficient AI credits (requires ${cost}, available ${res.balanceAfter}).`,
    };
  }

  return {
    ok: true,
    reservedAmount: cost,
    balanceAfter: res.balanceAfter,
  };
}

export async function commitSingleCreditCharge(params: {
  store: AiStoreAdapter;
  userId: string;
  operationId: string;
  reservedAmount: number;
  tokensUsed: number;
  estimatedCostUsd: number;
}): Promise<number> {
  if (params.reservedAmount <= 0) return 0;
  await params.store.commitCredits({
    userId: params.userId,
    operationId: params.operationId,
    tokensUsed: params.tokensUsed,
    estimatedCostUsd: params.estimatedCostUsd,
  });
  return params.reservedAmount;
}

export async function refundReservedCredits(params: {
  store: AiStoreAdapter;
  userId: string;
  operationId: string;
  reservedAmount: number;
}): Promise<void> {
  if (params.reservedAmount <= 0) return;
  await params.store.refundCredits({
    userId: params.userId,
    operationId: params.operationId,
  });
}
