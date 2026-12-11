import type {D1Database, Env} from '../types.ts';
import {generateId} from './security.ts';
import {
  buildDefaultFeatureRoutes,
  buildDefaultModels,
  buildDefaultPrivacyPolicies,
  buildDefaultProviders,
} from '../../server/ai/seed-defaults.ts';

let seededInIsolate = false;

const MULTI_LLM_D1_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS ai_providers (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    routing_priority INTEGER NOT NULL,
    is_free_tier_only INTEGER NOT NULL DEFAULT 1,
    allow_paid_models INTEGER NOT NULL DEFAULT 0,
    health_status TEXT NOT NULL DEFAULT 'available',
    last_health_at TEXT,
    last_error_category TEXT,
    last_error_message TEXT,
    rate_limit_rpm INTEGER NOT NULL DEFAULT 30,
    rate_limit_rpd INTEGER NOT NULL DEFAULT 1000,
    token_limit_tpm INTEGER NOT NULL DEFAULT 60000,
    token_limit_tpd INTEGER NOT NULL DEFAULT 500000,
    daily_neuron_limit INTEGER NOT NULL DEFAULT 10000,
    monthly_budget_usd REAL NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 2,
    timeout_ms INTEGER NOT NULL DEFAULT 15000,
    config_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_models (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    capabilities_json TEXT NOT NULL DEFAULT '[]',
    context_window INTEGER NOT NULL DEFAULT 32768,
    max_input_tokens INTEGER NOT NULL DEFAULT 16384,
    max_output_tokens INTEGER NOT NULL DEFAULT 2048,
    supports_structured_output INTEGER NOT NULL DEFAULT 1,
    supports_streaming INTEGER NOT NULL DEFAULT 1,
    is_free_tier INTEGER NOT NULL DEFAULT 1,
    is_commercial_use_allowed INTEGER NOT NULL DEFAULT 1,
    privacy_tier TEXT NOT NULL DEFAULT 'restricted',
    regional_availability TEXT NOT NULL DEFAULT 'global',
    rpm_limit INTEGER NOT NULL DEFAULT 30,
    tpm_limit INTEGER NOT NULL DEFAULT 60000,
    estimated_input_cost_per_1m REAL NOT NULL DEFAULT 0,
    estimated_output_cost_per_1m REAL NOT NULL DEFAULT 0,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    routing_priority INTEGER NOT NULL DEFAULT 10,
    feature_tags_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_provider_privacy_policies (
    provider_id TEXT PRIMARY KEY REFERENCES ai_providers(id) ON DELETE CASCADE,
    terms_summary TEXT NOT NULL,
    commercial_use_permitted INTEGER NOT NULL DEFAULT 1,
    data_retention_policy TEXT NOT NULL,
    trains_on_data INTEGER NOT NULL DEFAULT 0,
    regional_restrictions TEXT NOT NULL DEFAULT 'Standard global access',
    age_restriction_min INTEGER NOT NULL DEFAULT 13,
    privacy_settings_notes TEXT NOT NULL DEFAULT '',
    approved_classifications_json TEXT NOT NULL DEFAULT '["generic_public","non_confidential"]',
    is_reviewed_approved INTEGER NOT NULL DEFAULT 0,
    reviewed_by TEXT,
    reviewed_at TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_circuit_breakers (
    provider_id TEXT PRIMARY KEY REFERENCES ai_providers(id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'closed',
    failure_count INTEGER NOT NULL DEFAULT 0,
    consecutive_successes INTEGER NOT NULL DEFAULT 0,
    last_failure_at TEXT,
    open_until TEXT,
    retry_after_until TEXT,
    last_error_category TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_quota_usage (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
    window_type TEXT NOT NULL,
    window_key TEXT NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 0,
    failed_count INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    neurons_used INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd REAL NOT NULL DEFAULT 0,
    is_estimated INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_quota_unique ON ai_quota_usage(provider_id, window_type, window_key)`,
  `CREATE TABLE IF NOT EXISTS ai_feature_routes (
    operation_type TEXT PRIMARY KEY,
    preferred_provider_id TEXT,
    preferred_model_id TEXT,
    allow_fallback INTEGER NOT NULL DEFAULT 1,
    max_output_tokens INTEGER NOT NULL DEFAULT 1400,
    credit_cost INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_requests (
    id TEXT PRIMARY KEY,
    operation_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subscription_tier TEXT NOT NULL,
    feature TEXT NOT NULL,
    privacy_classification TEXT NOT NULL,
    selected_provider_id TEXT,
    selected_model_id TEXT,
    status TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    fallback_count INTEGER NOT NULL DEFAULT 0,
    credits_reserved INTEGER NOT NULL DEFAULT 0,
    credits_charged INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    error_category TEXT,
    cached_hit INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    completed_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ai_request_attempts (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL REFERENCES ai_requests(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    feature TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    attempt_number INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    neurons_used INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    error_category TEXT,
    error_summary TEXT,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd REAL NOT NULL DEFAULT 0,
    fallback_reason TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ai_fallback_events (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL REFERENCES ai_requests(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    feature TEXT NOT NULL,
    from_provider_id TEXT NOT NULL,
    to_provider_id TEXT NOT NULL,
    reason_category TEXT NOT NULL,
    reason_summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New Conversation',
    operation_type TEXT NOT NULL DEFAULT 'chat',
    allow_workspace_context INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_conversation_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    operation_type TEXT NOT NULL DEFAULT 'chat',
    provider_id TEXT,
    model_id TEXT,
    credits_used INTEGER NOT NULL DEFAULT 0,
    is_local_fallback INTEGER NOT NULL DEFAULT 0,
    structured_json TEXT,
    privacy_classification TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_response_cache (
    cache_key TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    operation_type TEXT NOT NULL,
    privacy_classification TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    response_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_config_audit_logs (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    changes_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_models_provider ON ai_models(provider_id, is_enabled, routing_priority)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_requests_user ON ai_requests(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_requests_feature ON ai_requests(feature, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_attempts_req ON ai_request_attempts(request_id, attempt_number)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_attempts_provider ON ai_request_attempts(provider_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_fallback_created ON ai_fallback_events(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations(user_id, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_conversation_messages(conversation_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_cache_exp ON ai_response_cache(expires_at)`,
];

const D1_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    normalized_email TEXT NOT NULL UNIQUE,
    google_sub TEXT UNIQUE,
    password_hash TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'customer',
    occupation TEXT DEFAULT '',
    objectives TEXT DEFAULT '',
    working_hours_start TEXT DEFAULT '08:00',
    working_hours_end TEXT DEFAULT '17:00',
    timezone TEXT DEFAULT 'Africa/Accra',
    theme TEXT DEFAULT 'system',
    onboarding_completed INTEGER NOT NULL DEFAULT 0,
    is_suspended INTEGER NOT NULL DEFAULT 0,
    age_verified_for_ai INTEGER NOT NULL DEFAULT 1,
    ai_consent_granted INTEGER NOT NULL DEFAULT 0,
    referral_code TEXT UNIQUE,
    referred_by_user_id TEXT,
    preferences_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    device_label TEXT DEFAULT 'Web Browser',
    ip_address TEXT DEFAULT '',
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    password_hash TEXT NOT NULL,
    totp_secret TEXT NOT NULL,
    totp_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS trial_identities (
    identity_key TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    trial_start_at TEXT NOT NULL,
    trial_end_at TEXT NOT NULL,
    converted_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    usd_monthly_cents INTEGER NOT NULL,
    usd_annual_cents INTEGER NOT NULL,
    project_limit INTEGER,
    goal_limit INTEGER,
    habit_limit INTEGER,
    storage_limit_mb INTEGER NOT NULL,
    ai_credits_allocation INTEGER NOT NULL,
    trial_duration_hours INTEGER NOT NULL DEFAULT 168,
    features_json TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL REFERENCES plans(id),
    plan_code TEXT NOT NULL,
    plan_version INTEGER NOT NULL,
    billing_interval TEXT NOT NULL,
    status TEXT NOT NULL,
    contracted_usd_cents INTEGER NOT NULL,
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    scheduled_downgrade_plan_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS exchange_rates (
    id TEXT PRIMARY KEY,
    base_currency TEXT NOT NULL DEFAULT 'USD',
    target_currency TEXT NOT NULL DEFAULT 'GHS',
    rate REAL NOT NULL,
    provider TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    next_update_at TEXT,
    is_override INTEGER NOT NULL DEFAULT 0,
    override_reason TEXT,
    override_by_admin_id TEXT,
    override_expires_at TEXT,
    status TEXT NOT NULL DEFAULT 'active'
  )`,
  `CREATE TABLE IF NOT EXISTS exchange_rate_failures (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    error_message TEXT NOT NULL,
    occurred_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS coupons (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    discount_type TEXT NOT NULL,
    discount_value INTEGER NOT NULL,
    plan_restriction TEXT,
    first_payment_only INTEGER NOT NULL DEFAULT 0,
    max_redemptions INTEGER,
    redemption_count INTEGER NOT NULL DEFAULT 0,
    per_user_limit INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payment_quotations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL REFERENCES plans(id),
    plan_code TEXT NOT NULL,
    plan_version INTEGER NOT NULL,
    billing_interval TEXT NOT NULL,
    usd_base_cents INTEGER NOT NULL,
    coupon_code TEXT,
    usd_discount_cents INTEGER NOT NULL DEFAULT 0,
    final_usd_cents INTEGER NOT NULL,
    exchange_rate_id TEXT NOT NULL,
    applied_rate REAL NOT NULL,
    rate_source TEXT NOT NULL,
    rate_timestamp TEXT NOT NULL,
    payable_ghs REAL NOT NULL,
    paystack_pesewas INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'GHS',
    status TEXT NOT NULL DEFAULT 'open',
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payment_orders (
    id TEXT PRIMARY KEY,
    quotation_id TEXT NOT NULL REFERENCES payment_quotations(id),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL UNIQUE,
    payment_reference TEXT NOT NULL UNIQUE,
    plan_code TEXT NOT NULL,
    billing_interval TEXT NOT NULL,
    usd_base_cents INTEGER NOT NULL,
    usd_discount_cents INTEGER NOT NULL,
    final_usd_cents INTEGER NOT NULL,
    applied_rate REAL NOT NULL,
    rate_source TEXT NOT NULL,
    payable_ghs REAL NOT NULL,
    paystack_pesewas INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'GHS',
    channel TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    paystack_access_code TEXT,
    provider_fee_pesewas INTEGER,
    verified_at TEXT,
    subscription_start_at TEXT,
    subscription_end_at TEXT,
    refund_status TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS webhook_events (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    event_type TEXT NOT NULL,
    reference TEXT NOT NULL,
    payload_hash TEXT NOT NULL UNIQUE,
    processed_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_credit_ledger (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bucket TEXT NOT NULL,
    delta INTEGER NOT NULL,
    status TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    operation_type TEXT NOT NULL,
    tokens_used INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd REAL NOT NULL DEFAULT 0,
    expires_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General',
    tags_json TEXT NOT NULL DEFAULT '[]',
    priority TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'pending',
    start_date TEXT,
    due_date TEXT,
    scheduled_time TEXT,
    estimated_minutes INTEGER NOT NULL DEFAULT 30,
    actual_minutes INTEGER NOT NULL DEFAULT 0,
    subtasks_json TEXT NOT NULL DEFAULT '[]',
    dependencies_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    linked_idea_id TEXT,
    linked_project_id TEXT,
    linked_goal_id TEXT,
    recurrence_rule TEXT,
    reminder_at TEXT,
    is_top_priority INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    raw_text TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    problem_identified TEXT NOT NULL DEFAULT '',
    proposed_solution TEXT NOT NULL DEFAULT '',
    target_audience TEXT NOT NULL DEFAULT '',
    inspiration_source TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Other',
    tags_json TEXT NOT NULL DEFAULT '[]',
    stage TEXT NOT NULL DEFAULT 'Captured',
    priority TEXT NOT NULL DEFAULT 'medium',
    importance_score INTEGER NOT NULL DEFAULT 3,
    feasibility_score INTEGER NOT NULL DEFAULT 3,
    uniqueness_score INTEGER NOT NULL DEFAULT 3,
    impact_score INTEGER NOT NULL DEFAULT 3,
    interest_score INTEGER NOT NULL DEFAULT 3,
    estimated_cost TEXT NOT NULL DEFAULT '',
    potential_revenue TEXT NOT NULL DEFAULT '',
    required_resources TEXT NOT NULL DEFAULT '',
    challenges TEXT NOT NULL DEFAULT '',
    research_notes TEXT NOT NULL DEFAULT '',
    reference_links_json TEXT NOT NULL DEFAULT '[]',
    implementation_steps_json TEXT NOT NULL DEFAULT '[]',
    related_idea_ids_json TEXT NOT NULL DEFAULT '[]',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    objectives TEXT NOT NULL DEFAULT '',
    start_date TEXT,
    deadline TEXT,
    priority TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'active',
    milestones_json TEXT NOT NULL DEFAULT '[]',
    deliverables_json TEXT NOT NULL DEFAULT '[]',
    resources TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    reference_links_json TEXT NOT NULL DEFAULT '[]',
    linked_idea_id TEXT,
    linked_goal_id TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS goals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Personal Development',
    timeframe TEXT NOT NULL DEFAULT 'monthly',
    target_date TEXT,
    numeric_target REAL NOT NULL DEFAULT 100,
    numeric_current REAL NOT NULL DEFAULT 0,
    unit_label TEXT NOT NULL DEFAULT '%',
    milestones_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    linked_idea_id TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS habits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Health & Focus',
    schedule_type TEXT NOT NULL DEFAULT 'daily',
    scheduled_days_json TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
    weekly_target INTEGER NOT NULL DEFAULT 7,
    reminder_time TEXT,
    is_paused INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    completed_dates_json TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content_html TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General',
    tags_json TEXT NOT NULL DEFAULT '[]',
    is_pinned INTEGER NOT NULL DEFAULT 0,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    linked_idea_id TEXT,
    linked_project_id TEXT,
    linked_task_id TEXT,
    linked_goal_id TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS journal_entries (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entry_date TEXT NOT NULL,
    period TEXT NOT NULL DEFAULT 'daily',
    mood TEXT NOT NULL DEFAULT '',
    achievements TEXT NOT NULL DEFAULT '',
    challenges TEXT NOT NULL DEFAULT '',
    lessons TEXT NOT NULL DEFAULT '',
    reflection TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    all_day INTEGER NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT 'Schedule',
    recurrence_rule TEXT,
    linked_task_id TEXT,
    linked_project_id TEXT,
    linked_idea_id TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS focus_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    planned_minutes INTEGER NOT NULL,
    actual_minutes INTEGER NOT NULL,
    category TEXT NOT NULL DEFAULT 'Deep Work',
    linked_task_id TEXT,
    linked_project_id TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    action_url TEXT,
    dedupe_key TEXT UNIQUE,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    usd_cents INTEGER NOT NULL DEFAULT 0,
    included_in_plan TEXT NOT NULL DEFAULT 'trial',
    payload_json TEXT NOT NULL,
    is_published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'open',
    subject TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS support_messages (
    id TEXT PRIMARY KEY,
    ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    sender_user_id TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    body TEXT NOT NULL,
    is_internal_note INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cms_content (
    key TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body_html TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published',
    updated_by TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS blog_posts (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    excerpt TEXT NOT NULL,
    body_html TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published',
    published_at TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    reason TEXT DEFAULT '',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS analytics_events (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    event_name TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, deleted_at, due_date)`,
  `CREATE INDEX IF NOT EXISTS idx_ideas_user ON ideas(user_id, deleted_at, stage)`,
  `CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_goals_user ON goals(user_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_habits_user ON habits(user_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_journal_user ON journal_entries(user_id, deleted_at, entry_date)`,
  `CREATE INDEX IF NOT EXISTS idx_calendar_user ON calendar_events(user_id, deleted_at, start_at)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_user ON payment_orders(user_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_user ON ai_credit_ledger(user_id, status)`,
];

async function ensureD1Schema(db: D1Database): Promise<void> {
  const check = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'analytics_events'")
    .first<{name: string}>();
  if (!check?.name) {
    await db.batch(D1_SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
    await db.batch(MULTI_LLM_D1_STATEMENTS.map((sql) => db.prepare(sql)));
    return;
  }
  const aiCheck = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_providers'")
    .first<{name: string}>();
  if (!aiCheck?.name) {
    await db.batch(MULTI_LLM_D1_STATEMENTS.map((sql) => db.prepare(sql)));
  }
  try {
    await db.prepare('SELECT password_hash FROM users LIMIT 1').first();
  } catch {
    await db.prepare('ALTER TABLE users ADD COLUMN password_hash TEXT').run();
  }
  try {
    await db.prepare('SELECT location FROM calendar_events LIMIT 1').first();
  } catch {
    await db.prepare("ALTER TABLE calendar_events ADD COLUMN location TEXT NOT NULL DEFAULT ''").run();
  }
}

export async function ensureD1Seeded(db: D1Database, env: Env): Promise<void> {
  if (seededInIsolate) return;
  await ensureD1Schema(db);
  const now = new Date().toISOString();

  const existingPlans = await db.prepare('SELECT COUNT(*) as cnt FROM plans').first<{cnt: number}>();
  if (!existingPlans || existingPlans.cnt === 0) {
    const insertSql = `
      INSERT OR IGNORE INTO plans (
        id, code, name, version, usd_monthly_cents, usd_annual_cents,
        project_limit, goal_limit, habit_limit, storage_limit_mb,
        ai_credits_allocation, trial_duration_hours, features_json, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    await db.batch([
      db.prepare(insertSql).bind(
        'plan_trial_v1',
        'trial',
        '7-Day Free Trial',
        1,
        0,
        0,
        5,
        5,
        10,
        10,
        10,
        168,
        JSON.stringify([
          'Unlimited text tasks & spontaneous ideas',
          'Notes & private daily journal',
          '5 active projects · 5 active goals · 10 active habits',
          'Smart daily planner, calendar & focus timer',
          'Offline workspace & cloud sync',
          '10 total AI credits (generic assistance)',
          '10 MB cloud account storage',
        ]),
        1,
        now
      ),
      db.prepare(insertSql).bind(
        'plan_plus_v1',
        'plus',
        'NexaDay Plus',
        1,
        500,
        5000,
        25,
        20,
        30,
        50,
        100,
        0,
        JSON.stringify([
          'Unlimited text tasks, ideas, notes & journal entries',
          '25 active projects · 20 active goals · 30 active habits',
          'Full daily planner, calendar & Google Calendar sync',
          'Advanced productivity analytics & dashboard layouts',
          'Offline sync & automatic cloud backup',
          '100 monthly AI credits (daily planning, task & idea frameworks)',
          '50 MB cloud account storage · Standard support',
        ]),
        1,
        now
      ),
      db.prepare(insertSql).bind(
        'plan_pro_v1',
        'pro',
        'NexaDay Pro',
        1,
        1000,
        10000,
        100,
        100,
        100,
        100,
        300,
        0,
        JSON.stringify([
          'All NexaDay Plus features included',
          '100 active projects · 100 active goals · 100 active habits',
          '300 monthly AI credits for advanced frameworks & roadmaps',
          'Advanced research, business validation & productivity coaching templates',
          'Comprehensive productivity reports & priority templates',
          '100 MB cloud account storage · Priority customer support',
        ]),
        1,
        now
      ),
    ]);
  }

  const defaultSettings: Record<string, unknown> = {
    ai_mode: env.AI_MODE || 'multi_llm_free',
    ai_enabled: true,
    ai_emergency_shutdown: false,
    ai_model: env.GEMINI_MODEL || 'gemini-4-hydrogen',
    ai_free_only: (env.AI_FREE_ONLY ?? 'true') !== 'false',
    ai_paid_fallback_enabled: (env.AI_PAID_FALLBACK_ENABLED ?? 'false') === 'true',
    ai_monthly_paid_budget_usd: Number(env.AI_MONTHLY_PAID_BUDGET_USD ?? 0),
    ai_daily_global_request_cap: 5000,
    ai_trial_allowed: true,
    ai_billable_enabled: false,
    ai_contextual_mode_enabled: false,
    ai_daily_user_limit: 25,
    ai_credit_costs: {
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
    },
    trial_duration_hours: Number(env.TRIAL_DURATION_HOURS || 168),
    max_exchange_rate_age_hours: Number(env.MAX_EXCHANGE_RATE_AGE_HOURS || 48),
    quotation_validity_minutes: Number(env.QUOTATION_VALIDITY_MINUTES || 15),
    currency_display_mode: 'ghs_ghana_compliance',
    referral_program_enabled: false,
    credit_topups_enabled: false,
    team_plans_enabled: false,
    google_calendar_enabled: true,
  };

  const settingCheck = await db
    .prepare('SELECT COUNT(*) as cnt FROM system_settings')
    .first<{cnt: number}>();
  if (!settingCheck || settingCheck.cnt < Object.keys(defaultSettings).length) {
    const stmtSql =
      'INSERT OR IGNORE INTO system_settings (key, value_json, updated_at) VALUES (?, ?, ?)';
    await db.batch(
      Object.entries(defaultSettings).map(([k, v]) =>
        db.prepare(stmtSql).bind(k, JSON.stringify(v), now)
      )
    );
  }

  const aiProvidersCount = await db
    .prepare('SELECT COUNT(*) as cnt FROM ai_providers')
    .first<{cnt: number}>();
  if (!aiProvidersCount || aiProvidersCount.cnt === 0) {
    const provSql = `
      INSERT OR IGNORE INTO ai_providers (
        id, display_name, is_enabled, routing_priority, is_free_tier_only, allow_paid_models,
        health_status, last_health_at, last_error_category, last_error_message,
        rate_limit_rpm, rate_limit_rpd, token_limit_tpm, token_limit_tpd,
        daily_neuron_limit, monthly_budget_usd, max_attempts, timeout_ms, config_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const breakerSql = `
      INSERT OR IGNORE INTO ai_circuit_breakers (
        provider_id, state, failure_count, consecutive_successes,
        last_failure_at, open_until, retry_after_until, last_error_category, updated_at
      ) VALUES (?, 'closed', 0, 0, NULL, NULL, NULL, NULL, ?)
    `;
    const modelSql = `
      INSERT OR IGNORE INTO ai_models (
        id, provider_id, model_id, display_name, capabilities_json,
        context_window, max_input_tokens, max_output_tokens,
        supports_structured_output, supports_streaming, is_free_tier,
        is_commercial_use_allowed, privacy_tier, regional_availability,
        rpm_limit, tpm_limit, estimated_input_cost_per_1m, estimated_output_cost_per_1m,
        is_enabled, routing_priority, feature_tags_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const privSql = `
      INSERT OR IGNORE INTO ai_provider_privacy_policies (
        provider_id, terms_summary, commercial_use_permitted, data_retention_policy,
        trains_on_data, regional_restrictions, age_restriction_min, privacy_settings_notes,
        approved_classifications_json, is_reviewed_approved, reviewed_by, reviewed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const routeSql = `
      INSERT OR IGNORE INTO ai_feature_routes (
        operation_type, preferred_provider_id, preferred_model_id,
        allow_fallback, max_output_tokens, credit_cost, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `;

    const stmts = [
      ...buildDefaultProviders(now).map((p) =>
        db
          .prepare(provSql)
          .bind(
            p.id,
            p.displayName,
            p.isEnabled ? 1 : 0,
            p.routingPriority,
            p.isFreeTierOnly ? 1 : 0,
            p.allowPaidModels ? 1 : 0,
            p.healthStatus,
            p.lastHealthAt,
            p.lastErrorCategory,
            p.lastErrorMessage,
            p.rateLimitRpm,
            p.rateLimitRpd,
            p.tokenLimitTpm,
            p.tokenLimitTpd,
            p.dailyNeuronLimit,
            p.monthlyBudgetUsd,
            p.maxAttempts,
            p.timeoutMs,
            JSON.stringify(p.configJson),
            p.updatedAt
          )
      ),
      ...buildDefaultProviders(now).map((p) => db.prepare(breakerSql).bind(p.id, now)),
      ...buildDefaultModels(now).map((m) =>
        db
          .prepare(modelSql)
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
      ),
      ...buildDefaultPrivacyPolicies(now).map((pol) =>
        db
          .prepare(privSql)
          .bind(
            pol.providerId,
            pol.termsSummary,
            pol.commercialUsePermitted ? 1 : 0,
            pol.dataRetentionPolicy,
            pol.trainsOnData ? 1 : 0,
            pol.regionalRestrictions,
            pol.ageRestrictionMin,
            pol.privacySettingsNotes,
            JSON.stringify(pol.approvedClassifications),
            pol.isReviewedApproved ? 1 : 0,
            pol.reviewedBy,
            pol.reviewedAt,
            pol.updatedAt
          )
      ),
      ...buildDefaultFeatureRoutes(now).map((r) =>
        db
          .prepare(routeSql)
          .bind(
            r.operationType,
            r.preferredProviderId,
            r.preferredModelId,
            r.allowFallback ? 1 : 0,
            r.maxOutputTokens,
            r.creditCost,
            r.updatedAt
          )
      ),
    ];
    await db.batch(stmts);
  } else {
    const modelCheck = await db.prepare('SELECT COUNT(*) as cnt FROM ai_models').first<{cnt: number}>();
    const defaults = buildDefaultModels(now);
    if (!modelCheck || modelCheck.cnt < defaults.length) {
      const modelSql = `
        INSERT OR IGNORE INTO ai_models (
          id, provider_id, model_id, display_name, capabilities_json,
          context_window, max_input_tokens, max_output_tokens,
          supports_structured_output, supports_streaming, is_free_tier,
          is_commercial_use_allowed, privacy_tier, regional_availability,
          rpm_limit, tpm_limit, estimated_input_cost_per_1m, estimated_output_cost_per_1m,
          is_enabled, routing_priority, feature_tags_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;
      await db.batch(
        defaults.map((m) =>
          db
            .prepare(modelSql)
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
        )
      );
    }
  }

  const cmsCheck = await db.prepare('SELECT COUNT(*) as cnt FROM cms_content').first<{cnt: number}>();
  if (!cmsCheck || cmsCheck.cnt === 0) {
    const cmsSql =
      "INSERT OR IGNORE INTO cms_content (key, title, body_html, status, updated_by, updated_at) VALUES (?, ?, ?, 'published', 'system', ?)";
    await db.batch([
      db.prepare(cmsSql).bind(
        'hero',
        'Plan your day. Capture your ideas. Make things happen.',
        'NexaDay combines daily task execution, an instant Idea Vault, structured project roadmaps, goal tracking, habit streaks, and intelligent planning in one offline-ready workspace.',
        now
      ),
      db.prepare(cmsSql).bind(
        'about',
        'Built by NexaFlow Technologies for focused builders across Ghana, Africa, and the world.',
        'NexaDay bridges the gap between spontaneous inspiration and disciplined daily execution. Capture an idea in three seconds, validate its feasibility, convert it directly into a project with milestones and tasks, and track every hour of progress.',
        now
      ),
      db.prepare(cmsSql).bind(
        'announcement',
        '7-Day Free Trial Open',
        'Start your full 7-day NexaDay trial today with zero credit card or Mobile Money details required.',
        now
      ),
    ]);
  }

  const blogCheck = await db.prepare('SELECT COUNT(*) as cnt FROM blog_posts').first<{cnt: number}>();
  if (!blogCheck || blogCheck.cnt === 0) {
    const blogSql =
      "INSERT OR IGNORE INTO blog_posts (id, slug, title, excerpt, body_html, status, published_at, updated_at) VALUES (?, ?, ?, ?, ?, 'published', ?, ?)";
    await db.batch([
      db.prepare(blogSql).bind(
        'post_idea_workflow_v1',
        'from-spontaneous-idea-to-shipped-project',
        'From Spontaneous Idea to Shipped Project: Inside the NexaDay Workflow',
        'How capturing raw thoughts in seconds and moving them through a structured validation pipeline keeps great ideas from disappearing.',
        '<p>Most promising ideas are lost in transit—while walking, commuting, or switching between meetings. NexaDay solves this with a three-second Idea Vault capture drawer that saves offline drafts automatically.</p><p>Once captured, ideas move through clear stages: Under Consideration, Researching, Validating, Planning, and In Development—before converting directly into tracked projects, goals, and scheduled tasks.</p>',
        now,
        now
      ),
      db.prepare(blogSql).bind(
        'post_usd_ghs_pricing_v1',
        'why-usd-base-pricing-with-live-ghs-conversion-matters',
        'Transparent Subscription Pricing: USD Base Plans with Live GHS Conversion',
        'How NexaDay maintains consistent global plan tiers while converting dynamically to Ghanaian cedis at checkout.',
        '<p>NexaDay anchors its Plus ($5/month) and Pro ($10/month) plans in USD and converts to GHS at checkout using the latest approved USD/GHS exchange rate locked for 15 minutes.</p><p>You always see the exact Ghana cedi amount before authorizing Mobile Money or card payment via Paystack.</p>',
        now,
        now
      ),
    ]);
  }

  const tplCheck = await db.prepare('SELECT COUNT(*) as cnt FROM templates').first<{cnt: number}>();
  if (!tplCheck || tplCheck.cnt === 0) {
    const tplSql =
      'INSERT OR IGNORE INTO templates (id, title, category, description, usd_cents, included_in_plan, payload_json, is_published, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)';
    await db.batch([
      db.prepare(tplSql).bind(
        'tpl_daily_exec',
        'Morning Execution & Top-3 Priority Routine',
        'Daily productivity',
        'A structured daily workflow with morning planning, Top 3 priority blocks, midday review, and evening shutdown.',
        0,
        'trial',
        JSON.stringify({
          tasks: [
            {title: 'Review Top 3 Priorities for Today', priority: 'high', estimatedMinutes: 15, category: 'Planning'},
            {title: '90-Minute Deep Work Block #1', priority: 'critical', estimatedMinutes: 90, category: 'Deep Work'},
            {title: 'Process Inbox & Messages Batch', priority: 'medium', estimatedMinutes: 25, category: 'Admin'},
            {title: 'Evening Shutdown & Tomorrow Plan', priority: 'medium', estimatedMinutes: 15, category: 'Planning'},
          ],
          habits: [{title: 'Morning 10-Minute Daily Plan', category: 'Productivity'}],
        }),
        now
      ),
      db.prepare(tplSql).bind(
        'tpl_startup_launch',
        'SaaS & Startup MVP Validation Sprint',
        'Startup development',
        'Validate customer pain points, map your core value proposition, build an MVP scope, and schedule launch milestones.',
        0,
        'plus',
        JSON.stringify({
          project: {
            name: 'MVP Validation & Launch Sprint',
            objectives: 'Validate problem-solution fit with 10 target customer interviews and ship v1 prototype.',
            milestones: [
              {title: 'Problem & Audience Definition', completed: false},
              {title: '10 Customer Discovery Interviews', completed: false},
              {title: 'Core Prototype Build', completed: false},
              {title: 'First Beta Cohort Onboarding', completed: false},
            ],
          },
          tasks: [
            {title: 'Draft 5 non-leading discovery interview questions', priority: 'high', estimatedMinutes: 45, category: 'Research'},
            {title: 'Define MVP core workflow & non-goals', priority: 'high', estimatedMinutes: 60, category: 'Product'},
            {title: 'Set up landing page & trial signup flow', priority: 'medium', estimatedMinutes: 90, category: 'Launch'},
          ],
        }),
        now
      ),
      db.prepare(tplSql).bind(
        'tpl_dissertation_plan',
        'Academic Research & Dissertation Milestone Planner',
        'Academic research',
        'Organize literature review, methodology, data collection, analysis, and chapter drafting with clear deadlines.',
        0,
        'plus',
        JSON.stringify({
          project: {
            name: 'Academic Research & Dissertation Roadmap',
            objectives: 'Complete proposal defense, literature synthesis, empirical analysis, and final thesis submission.',
            milestones: [
              {title: 'Research Questions & Hypotheses Approved', completed: false},
              {title: 'Literature Review Synthesis Matrix', completed: false},
              {title: 'Data Collection & Analysis', completed: false},
              {title: 'Final Draft & Proofreading', completed: false},
            ],
          },
          tasks: [
            {title: 'Compile 15 peer-reviewed sources for Chapter 2', priority: 'high', estimatedMinutes: 120, category: 'Academic'},
            {title: 'Outline research methodology & sampling plan', priority: 'high', estimatedMinutes: 60, category: 'Academic'},
          ],
        }),
        now
      ),
    ]);
  }

  seededInIsolate = true;
}

export async function writeAuditLog(
  db: D1Database,
  actorUserId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  reason = '',
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor_user_id, action, resource_type, resource_id, reason, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId('aud'),
      actorUserId,
      action,
      resourceType,
      resourceId,
      reason,
      JSON.stringify(metadata),
      new Date().toISOString()
    )
    .run();
}

export async function trackAnalyticsEvent(
  db: D1Database,
  eventName: string,
  userId: string | null = null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO analytics_events (id, user_id, event_name, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(generateId('evt'), userId, eventName, JSON.stringify(metadata), new Date().toISOString())
    .run();
}

export async function getSystemSetting<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  const row = await db
    .prepare('SELECT value_json FROM system_settings WHERE key = ?')
    .bind(key)
    .first<{value_json: string}>();
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export async function setSystemSetting(db: D1Database, key: string, value: unknown): Promise<void> {
  await db
    .prepare(
      `INSERT INTO system_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .bind(key, JSON.stringify(value), new Date().toISOString())
    .run();
}
