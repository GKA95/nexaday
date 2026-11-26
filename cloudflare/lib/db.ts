import type {D1Database, Env} from '../types.ts';
import {generateId} from './security.ts';

let seededInIsolate = false;

export async function ensureD1Seeded(db: D1Database, env: Env): Promise<void> {
  if (seededInIsolate) return;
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
    ai_mode: env.AI_MODE || 'free_gemini_generic',
    ai_enabled: true,
    ai_emergency_shutdown: false,
    ai_model: env.GEMINI_MODEL || 'gemini-4-hydrogen',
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
