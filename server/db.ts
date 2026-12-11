import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {generateId} from './security.ts';
import {
  buildDefaultFeatureRoutes,
  buildDefaultModels,
  buildDefaultPrivacyPolicies,
  buildDefaultProviders,
} from './ai/seed-defaults.ts';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath =
    process.env.SQLITE_PATH || path.resolve(process.cwd(), 'data', 'nexaday.db');
  const dir = path.dirname(dbPath);
  if (dbPath !== ':memory:' && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, {recursive: true});
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  const migrationPath = path.resolve(
    process.cwd(),
    'cloudflare',
    'migrations',
    '0001_init.sql'
  );
  const schemaSql = fs.readFileSync(migrationPath, 'utf8');
  db.exec(schemaSql);

  const multiLlmPath = path.resolve(
    process.cwd(),
    'cloudflare',
    'migrations',
    '0003_multi_llm.sql'
  );
  if (fs.existsSync(multiLlmPath)) {
    db.exec(fs.readFileSync(multiLlmPath, 'utf8'));
  }

  const userColumns = db.prepare("PRAGMA table_info('users')").all() as Array<{name: string}>;
  if (!userColumns.some((col) => col.name === 'password_hash')) {
    db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT;');
  }

  const calColumns = db
    .prepare("PRAGMA table_info('calendar_events')")
    .all() as Array<{name: string}>;
  if (!calColumns.some((col) => col.name === 'location')) {
    db.exec("ALTER TABLE calendar_events ADD COLUMN location TEXT NOT NULL DEFAULT '';");
  }

  seedDefaults(db);
  dbInstance = db;
  return db;
}

export function closeDbForTests() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function seedDefaults(db: DatabaseSync) {
  const now = new Date().toISOString();

  // 1. Seed canonical USD-only subscription plans (0, 500/5000, 1000/10000 USD cents)
  const existingPlans = db.prepare('SELECT COUNT(*) as cnt FROM plans').get() as {cnt: number};
  if (existingPlans.cnt === 0) {
    const insertPlan = db.prepare(`
      INSERT INTO plans (
        id, code, name, version, usd_monthly_cents, usd_annual_cents,
        project_limit, goal_limit, habit_limit, storage_limit_mb,
        ai_credits_allocation, trial_duration_hours, features_json, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertPlan.run(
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
    );

    insertPlan.run(
      'plan_plus_v1',
      'plus',
      'NexaDay Plus',
      1,
      500, // USD 5.00 / month
      5000, // USD 50.00 / year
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
    );

    insertPlan.run(
      'plan_pro_v1',
      'pro',
      'NexaDay Pro',
      1,
      1000, // USD 10.00 / month
      10000, // USD 100.00 / year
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
    );
  }

  // 2. Seed default system settings
  const upsertSetting = db.prepare(`
    INSERT OR IGNORE INTO system_settings (key, value_json, updated_at) VALUES (?, ?, ?)
  `);
  const defaultSettings: Record<string, unknown> = {
    ai_mode: process.env.AI_MODE || 'multi_llm_free',
    ai_enabled: true,
    ai_emergency_shutdown: false,
    ai_model: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
    ai_free_only: (process.env.AI_FREE_ONLY ?? 'true') !== 'false',
    ai_paid_fallback_enabled: (process.env.AI_PAID_FALLBACK_ENABLED ?? 'false') === 'true',
    ai_monthly_paid_budget_usd: Number(process.env.AI_MONTHLY_PAID_BUDGET_USD ?? 0),
    ai_daily_global_request_cap: Number(process.env.AI_DAILY_GLOBAL_REQUEST_CAP ?? 5000),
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
    trial_duration_hours: 168,
    max_exchange_rate_age_hours: 48,
    quotation_validity_minutes: 15,
    currency_display_mode: 'ghs_ghana_compliance',
    referral_program_enabled: false,
    credit_topups_enabled: false,
    team_plans_enabled: false,
    google_calendar_enabled: true,
  };
  for (const [k, v] of Object.entries(defaultSettings)) {
    upsertSetting.run(k, JSON.stringify(v), now);
  }

  // 2b. Seed Multi-LLM providers, approved free models, privacy policies, circuit breakers & feature routes
  const upsertProvider = db.prepare(`
    INSERT OR IGNORE INTO ai_providers (
      id, display_name, is_enabled, routing_priority, is_free_tier_only, allow_paid_models,
      health_status, last_health_at, last_error_category, last_error_message,
      rate_limit_rpm, rate_limit_rpd, token_limit_tpm, token_limit_tpd,
      daily_neuron_limit, monthly_budget_usd, max_attempts, timeout_ms, config_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const upsertBreaker = db.prepare(`
    INSERT OR IGNORE INTO ai_circuit_breakers (
      provider_id, state, failure_count, consecutive_successes,
      last_failure_at, open_until, retry_after_until, last_error_category, updated_at
    ) VALUES (?, 'closed', 0, 0, NULL, NULL, NULL, NULL, ?)
  `);
  for (const p of buildDefaultProviders(now)) {
    upsertProvider.run(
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
    );
    upsertBreaker.run(p.id, now);
  }

  const upsertModel = db.prepare(`
    INSERT OR IGNORE INTO ai_models (
      id, provider_id, model_id, display_name, capabilities_json,
      context_window, max_input_tokens, max_output_tokens,
      supports_structured_output, supports_streaming, is_free_tier,
      is_commercial_use_allowed, privacy_tier, regional_availability,
      rpm_limit, tpm_limit, estimated_input_cost_per_1m, estimated_output_cost_per_1m,
      is_enabled, routing_priority, feature_tags_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const m of buildDefaultModels(now)) {
    upsertModel.run(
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
    );
  }

  const upsertPrivacy = db.prepare(`
    INSERT OR IGNORE INTO ai_provider_privacy_policies (
      provider_id, terms_summary, commercial_use_permitted, data_retention_policy,
      trains_on_data, regional_restrictions, age_restriction_min, privacy_settings_notes,
      approved_classifications_json, is_reviewed_approved, reviewed_by, reviewed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const pol of buildDefaultPrivacyPolicies(now)) {
    upsertPrivacy.run(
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
    );
  }

  const upsertRoute = db.prepare(`
    INSERT OR IGNORE INTO ai_feature_routes (
      operation_type, preferred_provider_id, preferred_model_id,
      allow_fallback, max_output_tokens, credit_cost, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const r of buildDefaultFeatureRoutes(now)) {
    upsertRoute.run(
      r.operationType,
      r.preferredProviderId,
      r.preferredModelId,
      r.allowFallback ? 1 : 0,
      r.maxOutputTokens,
      r.creditCost,
      r.updatedAt
    );
  }

  // 3. Seed published CMS content blocks (editable from /management)
  const upsertCms = db.prepare(`
    INSERT OR IGNORE INTO cms_content (key, title, body_html, status, updated_by, updated_at)
    VALUES (?, ?, ?, 'published', 'system', ?)
  `);
  upsertCms.run(
    'hero',
    'Plan your day. Capture your ideas. Make things happen.',
    'NexaDay combines daily task execution, an instant Idea Vault, structured project roadmaps, goal tracking, habit streaks, and intelligent planning in one offline-ready workspace.',
    now
  );
  upsertCms.run(
    'about',
    'Built by NexaFlow Technologies for focused builders across Ghana, Africa, and the world.',
    'NexaDay bridges the gap between spontaneous inspiration and disciplined daily execution. Capture an idea in three seconds, validate its feasibility, convert it directly into a project with milestones and tasks, and track every hour of progress.',
    now
  );
  upsertCms.run(
    'announcement',
    '7-Day Free Trial Open',
    'Start your full 7-day NexaDay trial today with zero credit card or Mobile Money details required.',
    now
  );

  // 4. Seed initial blog posts (educational product guides, not fake testimonials)
  const existingBlog = db.prepare('SELECT COUNT(*) as cnt FROM blog_posts').get() as {cnt: number};
  if (existingBlog.cnt === 0) {
    const insertBlog = db.prepare(`
      INSERT INTO blog_posts (id, slug, title, excerpt, body_html, status, published_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'published', ?, ?)
    `);
    insertBlog.run(
      generateId('post'),
      'from-spontaneous-idea-to-shipped-project',
      'From Spontaneous Idea to Shipped Project: Inside the NexaDay Workflow',
      'How capturing raw thoughts in seconds and moving them through a structured validation pipeline keeps great ideas from disappearing.',
      '<p>Most promising ideas are lost in transit—while walking, commuting, or switching between meetings. NexaDay solves this with a three-second Idea Vault capture drawer that saves offline drafts automatically.</p><p>Once captured, ideas move through clear stages: Under Consideration, Researching, Validating, Planning, and In Development—before converting directly into tracked projects, goals, and scheduled tasks.</p>',
      now,
      now
    );
    insertBlog.run(
      generateId('post'),
      'why-usd-base-pricing-with-live-ghs-conversion-matters',
      'Transparent Subscription Pricing: USD Base Plans with Live GHS Conversion',
      'How NexaDay maintains consistent global plan tiers while converting dynamically to Ghanaian cedis at checkout.',
      '<p>NexaDay anchors its Plus ($5/month) and Pro ($10/month) plans in USD and converts to GHS at checkout using the latest approved USD/GHS exchange rate locked for 15 minutes.</p><p>You always see the exact Ghana cedi amount before authorizing Mobile Money or card payment via Paystack.</p>',
      now,
      now
    );
  }

  // 5. Seed starter productivity templates (owner-curated marketplace)
  const existingTemplates = db.prepare('SELECT COUNT(*) as cnt FROM templates').get() as {cnt: number};
  if (existingTemplates.cnt === 0) {
    const insertTpl = db.prepare(`
      INSERT INTO templates (id, title, category, description, usd_cents, included_in_plan, payload_json, is_published, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertTpl.run(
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
    );
    insertTpl.run(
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
    );
    insertTpl.run(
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
    );
  }
}

export function writeAuditLog(
  actorUserId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  reason = '',
  metadata: Record<string, unknown> = {}
) {
  const db = getDb();
  db.prepare(`
    INSERT INTO audit_logs (id, actor_user_id, action, resource_type, resource_id, reason, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    generateId('aud'),
    actorUserId,
    action,
    resourceType,
    resourceId,
    reason,
    JSON.stringify(metadata),
    new Date().toISOString()
  );
}

export function trackAnalyticsEvent(
  eventName: string,
  userId: string | null = null,
  metadata: Record<string, unknown> = {}
) {
  const db = getDb();
  db.prepare(`
    INSERT INTO analytics_events (id, user_id, event_name, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(generateId('evt'), userId, eventName, JSON.stringify(metadata), new Date().toISOString());
}

export function getSystemSetting<T>(key: string, fallback: T): T {
  const db = getDb();
  const row = db
    .prepare('SELECT value_json FROM system_settings WHERE key = ?')
    .get(key) as {value_json: string} | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setSystemSetting(key: string, value: unknown) {
  const db = getDb();
  db.prepare(`
    INSERT INTO system_settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), new Date().toISOString());
}
