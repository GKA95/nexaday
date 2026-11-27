import type {
  BillingInterval,
  EntitlementSummary,
  PlanCode,
  PlanDefinition,
  SubscriptionAccessState,
  UserRole,
} from '../shared/types.ts';
import {getDb, getSystemSetting, trackAnalyticsEvent} from './db.ts';
import {generateId, signOfflineEntitlement} from './security.ts';

export interface UserRow {
  id: string;
  email: string;
  normalized_email: string;
  google_sub: string | null;
  password_hash?: string | null;
  display_name: string;
  avatar_url: string | null;
  role: UserRole;
  occupation: string;
  objectives: string;
  working_hours_start: string;
  working_hours_end: string;
  timezone: string;
  theme: string;
  onboarding_completed: number;
  is_suspended: number;
  age_verified_for_ai: number;
  ai_consent_granted: number;
  referral_code: string | null;
  referred_by_user_id: string | null;
  preferences_json: string;
  created_at: string;
  updated_at: string;
}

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

export function getActivePlans(): PlanDefinition[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM plans WHERE is_active = 1 ORDER BY usd_monthly_cents ASC, version DESC`
    )
    .all() as Array<{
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
  }>;

  return rows.map((r) => ({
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

export function getPlanByCode(code: PlanCode): PlanDefinition | null {
  const plans = getActivePlans();
  return plans.find((p) => p.code === code) ?? null;
}

/**
 * Automatically activate exact 168-hour (7-day) UTC free trial on first registration.
 * No payment or card details required. Prevents duplicate trials via normalized identity keys.
 */
export function ensureInitialTrialForUser(user: UserRow): {
  activated: boolean;
  trialStartAt: string | null;
  trialEndAt: string | null;
} {
  const db = getDb();
  const identityKeys = [
    `email:${user.normalized_email}`,
    ...(user.google_sub ? [`google:${user.google_sub}`] : []),
  ];

  // Check if any of the user's verified identity keys already consumed a trial
  for (const key of identityKeys) {
    const existing = db
      .prepare('SELECT * FROM trial_identities WHERE identity_key = ?')
      .get(key) as
      | {identity_key: string; user_id: string; trial_start_at: string; trial_end_at: string}
      | undefined;
    if (existing) {
      return {
        activated: false,
        trialStartAt: existing.trial_start_at,
        trialEndAt: existing.trial_end_at,
      };
    }
  }

  // Also check if user already has a trial record under user_id
  const byUser = db
    .prepare('SELECT * FROM trial_identities WHERE user_id = ? LIMIT 1')
    .get(user.id) as
    | {trial_start_at: string; trial_end_at: string}
    | undefined;
  if (byUser) {
    return {
      activated: false,
      trialStartAt: byUser.trial_start_at,
      trialEndAt: byUser.trial_end_at,
    };
  }

  const trialHours = getSystemSetting<number>('trial_duration_hours', 168);
  const now = new Date();
  const trialStartAt = now.toISOString();
  const trialEndAt = new Date(now.getTime() + trialHours * 3600 * 1000).toISOString();

  const insertIdentity = db.prepare(`
    INSERT INTO trial_identities (identity_key, user_id, trial_start_at, trial_end_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const key of identityKeys) {
    insertIdentity.run(key, user.id, trialStartAt, trialEndAt, trialStartAt);
  }

  // Grant initial 10 trial AI credits (expiring at trial end)
  db.prepare(`
    INSERT INTO ai_credit_ledger (
      id, user_id, bucket, delta, status, operation_id, operation_type, expires_at, created_at
    ) VALUES (?, ?, 'trial', 10, 'committed', ?, 'trial_welcome_allocation', ?, ?)
  `).run(generateId('cred'), user.id, `trial_${user.id}`, trialEndAt, trialStartAt);

  // Send welcome notification
  db.prepare(`
    INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
    VALUES (?, ?, 'trial', 'Your 7-Day Free Trial Has Started', ?, '/app', ?, ?)
  `).run(
    generateId('ntf'),
    user.id,
    'Welcome to NexaDay! Your 7-day free trial has started. Organize your day, capture your ideas and start bringing them to life.',
    `trial_start_${user.id}`,
    trialStartAt
  );

  trackAnalyticsEvent('trial_activated', user.id, {trialHours});

  return {activated: true, trialStartAt, trialEndAt};
}

export function getAiCreditsBalance(userId: string): number {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(`
      SELECT COALESCE(SUM(delta), 0) as balance
      FROM ai_credit_ledger
      WHERE user_id = ?
        AND status IN ('committed', 'reserved')
        AND (expires_at IS NULL OR expires_at > ?)
    `)
    .get(userId, nowIso) as {balance: number};
  return Math.max(0, row.balance);
}

export function reserveAiCredits(
  userId: string,
  cost: number,
  operationId: string,
  operationType: string,
  options?: {isAdmin?: boolean}
): {ok: boolean; ledgerId?: string; balance: number} {
  const db = getDb();
  const nowIso = new Date().toISOString();

  // Idempotency check
  const existing = db
    .prepare('SELECT id, status FROM ai_credit_ledger WHERE operation_id = ? AND delta < 0 LIMIT 1')
    .get(operationId) as {id: string; status: string} | undefined;
  if (existing) {
    return {ok: true, ledgerId: existing.id, balance: getAiCreditsBalance(userId)};
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(`
        SELECT COALESCE(SUM(delta), 0) as balance
        FROM ai_credit_ledger
        WHERE user_id = ?
          AND status IN ('committed', 'reserved')
          AND (expires_at IS NULL OR expires_at > ?)
      `)
      .get(userId, nowIso) as {balance: number};
    const balance = Math.max(0, row.balance);
    if (!options?.isAdmin && balance < cost) {
      db.exec('ROLLBACK');
      return {ok: false, balance};
    }

    const ledgerId = generateId('cred');
    db.prepare(`
      INSERT INTO ai_credit_ledger (
        id, user_id, bucket, delta, status, operation_id, operation_type, created_at
      ) VALUES (?, ?, 'usage', ?, 'reserved', ?, ?, ?)
    `).run(ledgerId, userId, -Math.abs(cost), operationId, operationType, nowIso);
    db.exec('COMMIT');

    return {ok: true, ledgerId, balance: Math.max(0, balance - cost)};
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function finalizeAiCreditReservation(
  ledgerId: string,
  tokensUsed: number,
  estimatedCostUsd: number
) {
  const db = getDb();
  db.prepare(`
    UPDATE ai_credit_ledger
    SET status = 'committed', tokens_used = ?, estimated_cost_usd = ?
    WHERE id = ? AND status = 'reserved'
  `).run(tokensUsed, estimatedCostUsd, ledgerId);
}

export function refundAiCreditReservation(ledgerId: string) {
  const db = getDb();
  db.prepare(`
    UPDATE ai_credit_ledger
    SET status = 'refunded'
    WHERE id = ? AND status = 'reserved'
  `).run(ledgerId);
}

/**
 * Resolve authoritative user entitlement, subscription lock status, and signed offline token.
 */
export function resolveUserEntitlement(user: UserRow): EntitlementSummary {
  const db = getDb();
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
      getPlanByCode(adminPlanCode) || getPlanByCode('pro') || getPlanByCode('trial')!;
    const rawBalance = getAiCreditsBalance(user.id);
    const effectiveBalance = Math.max(rawBalance, plan.aiCreditsAllocation, 50);
    const offlineTokenExpiresAt = new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();
    const offlineToken = signOfflineEntitlement({
      userId: user.id,
      planCode: adminPlanCode,
      accessState: 'active_subscription',
      issuedAt: nowIso,
      expiresAt: offlineTokenExpiresAt,
    });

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

  const trialRow = db
    .prepare('SELECT * FROM trial_identities WHERE user_id = ? LIMIT 1')
    .get(user.id) as
    | {trial_start_at: string; trial_end_at: string}
    | undefined;

  const subRow = db
    .prepare(`
      SELECT * FROM subscriptions
      WHERE user_id = ?
      ORDER BY end_at DESC, created_at DESC LIMIT 1
    `)
    .get(user.id) as
    | {
        id: string;
        plan_code: PlanCode;
        billing_interval: BillingInterval;
        status: string;
        start_at: string;
        end_at: string;
        cancel_at_period_end: number;
      }
    | undefined;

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

  // Trigger milestone trial reminders without duplicates
  if (trialRow && accessState === 'trial_active') {
    if (trialRemainingHours <= 72 && trialRemainingHours > 24) {
      db.prepare(`
        INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
        VALUES (?, ?, 'trial', '3 Days Left in Your Free Trial', ?, '/upgrade', ?, ?)
      `).run(
        generateId('ntf'),
        user.id,
        'Your NexaDay free trial is ending soon. Upgrade to Plus or Pro to continue managing your tasks, ideas and projects.',
        `trial_72h_${user.id}`,
        nowIso
      );
    } else if (trialRemainingHours <= 24) {
      db.prepare(`
        INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
        VALUES (?, ?, 'trial', 'Final Day of Your Free Trial', ?, '/upgrade', ?, ?)
      `).run(
        generateId('ntf'),
        user.id,
        'Your NexaDay free trial ends within 24 hours. Choose Plus or Pro to retain uninterrupted access.',
        `trial_24h_${user.id}`,
        nowIso
      );
    }
  } else if (trialRow && accessState === 'trial_expired') {
    db.prepare(`
      INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
      VALUES (?, ?, 'trial', 'Your Free Trial Has Ended', ?, '/upgrade', ?, ?)
    `).run(
      generateId('ntf'),
      user.id,
      'Choose NexaDay Plus or Pro to continue organizing your day, developing your ideas and achieving your goals.',
      `trial_expired_${user.id}`,
      nowIso
    );
  }

  const plan = getPlanByCode(planCode) || getPlanByCode('trial')!;
  const aiCreditsBalance = hasProductivityAccess ? getAiCreditsBalance(user.id) : 0;

  // Offline entitlement token: valid up to min(7 days, actual trial/subscription expiration)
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
    offlineToken = signOfflineEntitlement({
      userId: user.id,
      planCode,
      accessState,
      issuedAt: nowIso,
      expiresAt: offlineTokenExpiresAt,
    });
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
