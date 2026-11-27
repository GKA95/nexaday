import type {
  BillingInterval,
  EntitlementSummary,
  PlanCode,
  PlanDefinition,
  SubscriptionAccessState,
} from '../../shared/types.ts';
import type {D1Database, Env, UserRow} from '../types.ts';
import {getSystemSetting, trackAnalyticsEvent} from './db.ts';
import {generateId, signOfflineEntitlement} from './security.ts';

export function isAdminRole(role: string | undefined | null): boolean {
  return (
    role === 'super_admin' ||
    role === 'billing_admin' ||
    role === 'content_admin' ||
    role === 'support_admin'
  );
}

export function getAdminSelectedPlanCode(user: Pick<UserRow, 'preferences_json'>): PlanCode {
  try {
    const prefs = JSON.parse(user.preferences_json || '{}') as Record<string, unknown>;
    const candidate = prefs?.adminPlanCode;
    if (candidate === 'trial' || candidate === 'plus' || candidate === 'pro') {
      return candidate;
    }
  } catch {
    // Ignore malformed JSON and default to pro
  }
  return 'pro';
}

export function sanitizeUserForClient(u: UserRow) {
  let preferences: Record<string, unknown> = {};
  try {
    preferences = JSON.parse(u.preferences_json || '{}') as Record<string, unknown>;
  } catch {
    preferences = {};
  }
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
    role: u.role,
    occupation: u.occupation,
    objectives: u.objectives,
    workingHoursStart: u.working_hours_start,
    workingHoursEnd: u.working_hours_end,
    timezone: u.timezone,
    theme: u.theme,
    onboardingCompleted: u.onboarding_completed === 1,
    referralCode: u.referral_code,
    preferences,
    createdAt: u.created_at,
  };
}

export function normalizeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const [local, domain] = trimmed.split('@');
  if (!local || !domain) return trimmed;
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const cleanLocal = local.split('+')[0].replace(/\./g, '');
    return `${cleanLocal}@gmail.com`;
  }
  return `${local.split('+')[0]}@${domain}`;
}

export async function getActivePlans(db: D1Database): Promise<PlanDefinition[]> {
  const res = await db
    .prepare('SELECT * FROM plans WHERE is_active = 1 ORDER BY usd_monthly_cents ASC, version DESC')
    .bind()
    .all<{
      id: string;
      code: PlanCode;
      name: string;
      version: number;
      usd_monthly_cents: number;
      usd_annual_cents: number;
      project_limit: number | null;
      goal_limit: number | null;
      habit_limit: number | null;
      storage_limit_mb: number;
      ai_credits_allocation: number;
      trial_duration_hours: number;
      features_json: string;
      is_active: number;
    }>();

  return res.results.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    version: r.version,
    usdMonthlyCents: r.usd_monthly_cents,
    usdAnnualCents: r.usd_annual_cents,
    projectLimit: r.project_limit,
    goalLimit: r.goal_limit,
    habitLimit: r.habit_limit,
    storageLimitMb: r.storage_limit_mb,
    aiCreditsAllocation: r.ai_credits_allocation,
    trialDurationHours: r.trial_duration_hours,
    features: JSON.parse(r.features_json) as string[],
    isActive: r.is_active === 1,
  }));
}

export async function getPlanByCode(
  db: D1Database,
  code: PlanCode
): Promise<PlanDefinition | null> {
  const plans = await getActivePlans(db);
  return plans.find((p) => p.code === code) ?? null;
}

export async function ensureInitialTrialForUser(
  db: D1Database,
  user: UserRow
): Promise<{
  activated: boolean;
  trialStartAt: string | null;
  trialEndAt: string | null;
}> {
  const identityKeys = [
    `email:${user.normalized_email}`,
    ...(user.google_sub ? [`google:${user.google_sub}`] : []),
  ];

  for (const key of identityKeys) {
    const existing = await db
      .prepare('SELECT * FROM trial_identities WHERE identity_key = ?')
      .bind(key)
      .first<{trial_start_at: string; trial_end_at: string}>();
    if (existing) {
      return {
        activated: false,
        trialStartAt: existing.trial_start_at,
        trialEndAt: existing.trial_end_at,
      };
    }
  }

  const byUser = await db
    .prepare('SELECT * FROM trial_identities WHERE user_id = ? LIMIT 1')
    .bind(user.id)
    .first<{trial_start_at: string; trial_end_at: string}>();
  if (byUser) {
    return {
      activated: false,
      trialStartAt: byUser.trial_start_at,
      trialEndAt: byUser.trial_end_at,
    };
  }

  const trialHours = await getSystemSetting<number>(db, 'trial_duration_hours', 168);
  const now = new Date();
  const trialStartAt = now.toISOString();
  const trialEndAt = new Date(now.getTime() + trialHours * 3600 * 1000).toISOString();

  await db.batch([
    ...identityKeys.map((key) =>
      db
        .prepare(
          `INSERT INTO trial_identities (identity_key, user_id, trial_start_at, trial_end_at, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(key, user.id, trialStartAt, trialEndAt, trialStartAt)
    ),
    db
      .prepare(
        `INSERT INTO ai_credit_ledger (
           id, user_id, bucket, delta, status, operation_id, operation_type, expires_at, created_at
         ) VALUES (?, ?, 'trial', 10, 'committed', ?, 'trial_welcome_allocation', ?, ?)`
      )
      .bind(generateId('cred'), user.id, `trial_${user.id}`, trialEndAt, trialStartAt),
    db
      .prepare(
        `INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
         VALUES (?, ?, 'trial', 'Your 7-Day Free Trial Has Started', ?, '/app', ?, ?)`
      )
      .bind(
        generateId('ntf'),
        user.id,
        'Welcome to NexaDay! Your 7-day free trial has started. Organize your day, capture your ideas and start bringing them to life.',
        `trial_start_${user.id}`,
        trialStartAt
      ),
  ]);

  await trackAnalyticsEvent(db, 'trial_activated', user.id, {trialHours});
  return {activated: true, trialStartAt, trialEndAt};
}

export async function getAiCreditsBalance(db: D1Database, userId: string): Promise<number> {
  const nowIso = new Date().toISOString();
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(delta), 0) as balance
       FROM ai_credit_ledger
       WHERE user_id = ?
         AND status IN ('committed', 'reserved')
         AND (expires_at IS NULL OR expires_at > ?)`
    )
    .bind(userId, nowIso)
    .first<{balance: number}>();
  return Math.max(0, row?.balance ?? 0);
}

export async function reserveAiCredits(
  db: D1Database,
  userId: string,
  cost: number,
  operationId: string,
  operationType: string,
  options?: {isAdmin?: boolean}
): Promise<{ok: boolean; ledgerId?: string; balance: number}> {
  const nowIso = new Date().toISOString();
  const existing = await db
    .prepare('SELECT id, status FROM ai_credit_ledger WHERE operation_id = ? AND delta < 0 LIMIT 1')
    .bind(operationId)
    .first<{id: string; status: string}>();
  if (existing) {
    return {
      ok: true,
      ledgerId: existing.id,
      balance: await getAiCreditsBalance(db, userId),
    };
  }

  const balance = await getAiCreditsBalance(db, userId);
  if (!options?.isAdmin && balance < cost) {
    return {ok: false, balance};
  }

  const ledgerId = generateId('cred');
  await db
    .prepare(
      `INSERT INTO ai_credit_ledger (
         id, user_id, bucket, delta, status, operation_id, operation_type, created_at
       ) VALUES (?, ?, 'usage', ?, 'reserved', ?, ?, ?)`
    )
    .bind(ledgerId, userId, -Math.abs(cost), operationId, operationType, nowIso)
    .run();

  return {ok: true, ledgerId, balance: Math.max(0, balance - cost)};
}

export async function finalizeAiCreditReservation(
  db: D1Database,
  ledgerId: string,
  tokensUsed: number,
  estimatedCostUsd: number
): Promise<void> {
  await db
    .prepare(
      `UPDATE ai_credit_ledger
       SET status = 'committed', tokens_used = ?, estimated_cost_usd = ?
       WHERE id = ? AND status = 'reserved'`
    )
    .bind(tokensUsed, estimatedCostUsd, ledgerId)
    .run();
}

export async function refundAiCreditReservation(db: D1Database, ledgerId: string): Promise<void> {
  await db
    .prepare(
      `UPDATE ai_credit_ledger
       SET status = 'refunded'
       WHERE id = ? AND status = 'reserved'`
    )
    .bind(ledgerId)
    .run();
}

export async function resolveUserEntitlement(
  db: D1Database,
  user: UserRow,
  env: Env
): Promise<EntitlementSummary> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (user.is_suspended === 1) {
    return {
      userId: user.id,
      role: user.role,
      planCode: 'trial',
      planName: 'Suspended',
      accessState: 'suspended',
      hasProductivityAccess: false,
      isTrial: false,
      trialStartAt: null,
      trialEndAt: null,
      trialRemainingHours: 0,
      subscriptionStartAt: null,
      subscriptionEndAt: null,
      billingInterval: null,
      aiCreditsBalance: 0,
      aiCreditsMonthlyAllowance: 0,
      projectLimit: 0,
      goalLimit: 0,
      habitLimit: 0,
      storageLimitMb: 0,
      offlineToken: null,
      offlineTokenExpiresAt: null,
    };
  }

  // Admin accounts receive immediate free access to all plans without payment
  if (isAdminRole(user.role)) {
    const adminPlanCode = getAdminSelectedPlanCode(user);
    const plan =
      (await getPlanByCode(db, adminPlanCode)) ||
      (await getPlanByCode(db, 'pro')) ||
      (await getPlanByCode(db, 'trial'))!;
    const rawBalance = await getAiCreditsBalance(db, user.id);
    const effectiveBalance = Math.max(rawBalance, plan.aiCreditsAllocation, 50);
    const offlineTokenExpiresAt = new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();
    const offlineToken = signOfflineEntitlement(
      {
        userId: user.id,
        planCode: adminPlanCode,
        accessState: 'active_subscription',
        issuedAt: nowIso,
        expiresAt: offlineTokenExpiresAt,
      },
      env
    );

    return {
      userId: user.id,
      role: user.role,
      planCode: adminPlanCode,
      planName: plan.name,
      accessState: 'active_subscription',
      hasProductivityAccess: true,
      isTrial: false,
      trialStartAt: null,
      trialEndAt: null,
      trialRemainingHours: 0,
      subscriptionStartAt: nowIso,
      subscriptionEndAt: null,
      billingInterval: adminPlanCode === 'trial' ? 'trial' : 'monthly',
      aiCreditsBalance: effectiveBalance,
      aiCreditsMonthlyAllowance: plan.aiCreditsAllocation,
      projectLimit: 9999,
      goalLimit: 9999,
      habitLimit: 9999,
      storageLimitMb: plan.storageLimitMb,
      offlineToken,
      offlineTokenExpiresAt,
    };
  }

  const [trialRow, subRow] = await Promise.all([
    db
      .prepare('SELECT trial_start_at, trial_end_at FROM trial_identities WHERE user_id = ? LIMIT 1')
      .bind(user.id)
      .first<{trial_start_at: string; trial_end_at: string}>(),
    db
      .prepare(
        `SELECT id, plan_code, billing_interval, status, start_at, end_at, cancel_at_period_end
         FROM subscriptions
         WHERE user_id = ?
         ORDER BY end_at DESC, created_at DESC LIMIT 1`
      )
      .bind(user.id)
      .first<{
        id: string;
        plan_code: PlanCode;
        billing_interval: BillingInterval;
        status: string;
        start_at: string;
        end_at: string;
        cancel_at_period_end: number;
      }>(),
  ]);

  const trialEndMs = trialRow ? new Date(trialRow.trial_end_at).getTime() : 0;
  const trialActive = trialRow ? trialEndMs > nowMs : false;
  const trialRemainingHours = trialRow
    ? Math.max(0, Math.ceil((trialEndMs - nowMs) / (1000 * 60 * 60)))
    : 0;

  let accessState: SubscriptionAccessState = 'trial_expired';
  let planCode: PlanCode = 'trial';
  let billingInterval: BillingInterval | null = 'trial';
  let subStartAt: string | null = null;
  let subEndAt: string | null = null;
  let hasProductivityAccess = false;

  if (
    subRow &&
    (subRow.status === 'active_subscription' || subRow.status === 'cancellation_scheduled') &&
    new Date(subRow.end_at).getTime() > nowMs
  ) {
    planCode = subRow.plan_code;
    billingInterval = subRow.billing_interval;
    subStartAt = subRow.start_at;
    subEndAt = subRow.end_at;
    accessState =
      subRow.cancel_at_period_end === 1 ? 'cancellation_scheduled' : 'active_subscription';
    hasProductivityAccess = true;
  } else if (subRow && subRow.status === 'refunded') {
    accessState = 'refunded';
    planCode = subRow.plan_code;
    subStartAt = subRow.start_at;
    subEndAt = subRow.end_at;
    hasProductivityAccess = false;
  } else if (subRow && new Date(subRow.end_at).getTime() <= nowMs) {
    accessState = 'expired';
    planCode = subRow.plan_code;
    billingInterval = subRow.billing_interval;
    subStartAt = subRow.start_at;
    subEndAt = subRow.end_at;
    hasProductivityAccess = false;
  } else if (trialActive) {
    accessState = 'trial_active';
    planCode = 'trial';
    billingInterval = 'trial';
    hasProductivityAccess = true;
  } else {
    accessState = 'trial_expired';
    planCode = 'trial';
    billingInterval = 'trial';
    hasProductivityAccess = false;
  }

  if (trialRow && accessState === 'trial_active') {
    if (trialRemainingHours <= 72 && trialRemainingHours > 24) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
           VALUES (?, ?, 'trial', '3 Days Left in Your Free Trial', ?, '/upgrade', ?, ?)`
        )
        .bind(
          generateId('ntf'),
          user.id,
          'Your NexaDay free trial is ending soon. Upgrade to Plus or Pro to continue managing your tasks, ideas and projects.',
          `trial_72h_${user.id}`,
          nowIso
        )
        .run();
    } else if (trialRemainingHours <= 24) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
           VALUES (?, ?, 'trial', 'Final Day of Your Free Trial', ?, '/upgrade', ?, ?)`
        )
        .bind(
          generateId('ntf'),
          user.id,
          'Your NexaDay free trial ends within 24 hours. Choose Plus or Pro to retain uninterrupted access.',
          `trial_24h_${user.id}`,
          nowIso
        )
        .run();
    }
  } else if (trialRow && accessState === 'trial_expired') {
    await db
      .prepare(
        `INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
         VALUES (?, ?, 'trial', 'Your Free Trial Has Ended', ?, '/upgrade', ?, ?)`
      )
      .bind(
        generateId('ntf'),
        user.id,
        'Choose NexaDay Plus or Pro to continue organizing your day, developing your ideas and achieving your goals.',
        `trial_expired_${user.id}`,
        nowIso
      )
      .run();
  }

  const plan = (await getPlanByCode(db, planCode)) || (await getPlanByCode(db, 'trial'))!;
  const aiCreditsBalance = hasProductivityAccess ? await getAiCreditsBalance(db, user.id) : 0;

  let offlineToken: string | null = null;
  let offlineTokenExpiresAt: string | null = null;
  if (hasProductivityAccess) {
    const hardCapMs = nowMs + 7 * 24 * 3600 * 1000;
    const accessEndMs = subEndAt
      ? new Date(subEndAt).getTime()
      : trialRow
        ? new Date(trialRow.trial_end_at).getTime()
        : hardCapMs;
    const expMs = Math.min(hardCapMs, accessEndMs);
    offlineTokenExpiresAt = new Date(expMs).toISOString();
    offlineToken = signOfflineEntitlement(
      {
        userId: user.id,
        planCode,
        accessState,
        issuedAt: nowIso,
        expiresAt: offlineTokenExpiresAt,
      },
      env
    );
  }

  return {
    userId: user.id,
    role: user.role,
    planCode,
    planName: plan.name,
    accessState,
    hasProductivityAccess,
    isTrial: accessState === 'trial_active' || accessState === 'trial_expired',
    trialStartAt: trialRow?.trial_start_at ?? null,
    trialEndAt: trialRow?.trial_end_at ?? null,
    trialRemainingHours,
    subscriptionStartAt: subStartAt,
    subscriptionEndAt: subEndAt,
    billingInterval,
    aiCreditsBalance,
    aiCreditsMonthlyAllowance: plan.aiCreditsAllocation,
    projectLimit: plan.projectLimit ?? 9999,
    goalLimit: plan.goalLimit ?? 9999,
    habitLimit: plan.habitLimit ?? 9999,
    storageLimitMb: plan.storageLimitMb,
    offlineToken,
    offlineTokenExpiresAt,
  };
}
