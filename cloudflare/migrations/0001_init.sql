-- NexaDay Normalized Schema (Cloudflare D1 & Local SQLite Compatible)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  normalized_email TEXT NOT NULL UNIQUE,
  google_sub TEXT UNIQUE,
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
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT DEFAULT 'Web Browser',
  ip_address TEXT DEFAULT '',
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  totp_secret TEXT NOT NULL,
  totp_enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trial_identities (
  identity_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trial_start_at TEXT NOT NULL,
  trial_end_at TEXT NOT NULL,
  converted_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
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
);

CREATE TABLE IF NOT EXISTS subscriptions (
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
);

CREATE TABLE IF NOT EXISTS exchange_rates (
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
);

CREATE TABLE IF NOT EXISTS exchange_rate_failures (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  error_message TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  discount_type TEXT NOT NULL, -- 'percent' | 'fixed_usd_cents'
  discount_value INTEGER NOT NULL,
  plan_restriction TEXT,
  first_payment_only INTEGER NOT NULL DEFAULT 0,
  max_redemptions INTEGER,
  redemption_count INTEGER NOT NULL DEFAULT 0,
  per_user_limit INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_quotations (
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
);

CREATE TABLE IF NOT EXISTS payment_orders (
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
  status TEXT NOT NULL DEFAULT 'pending', -- pending | verified | failed | refunded
  paystack_access_code TEXT,
  provider_fee_pesewas INTEGER,
  verified_at TEXT,
  subscription_start_at TEXT,
  subscription_end_at TEXT,
  refund_status TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  reference TEXT NOT NULL,
  payload_hash TEXT NOT NULL UNIQUE,
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_credit_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL, -- 'trial' | 'subscription' | 'purchased' | 'promotional'
  delta INTEGER NOT NULL,
  status TEXT NOT NULL, -- 'committed' | 'reserved' | 'refunded' | 'expired'
  operation_id TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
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
);

CREATE TABLE IF NOT EXISTS ideas (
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
);

CREATE TABLE IF NOT EXISTS projects (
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
);

CREATE TABLE IF NOT EXISTS goals (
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
);

CREATE TABLE IF NOT EXISTS habits (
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
);

CREATE TABLE IF NOT EXISTS notes (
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
);

CREATE TABLE IF NOT EXISTS journal_entries (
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
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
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
);

CREATE TABLE IF NOT EXISTS focus_sessions (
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
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  action_url TEXT,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  usd_cents INTEGER NOT NULL DEFAULT 0,
  included_in_plan TEXT NOT NULL DEFAULT 'trial', -- 'trial' | 'plus' | 'pro' | 'paid_only'
  payload_json TEXT NOT NULL,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_user_id TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  is_internal_note INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cms_content (
  key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body_html TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blog_posts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  body_html TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  published_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  reason TEXT DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS analytics_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  event_name TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, deleted_at, due_date);
CREATE INDEX IF NOT EXISTS idx_ideas_user ON ideas(user_id, deleted_at, stage);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_goals_user ON goals(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_habits_user ON habits(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_journal_user ON journal_entries(user_id, deleted_at, entry_date);
CREATE INDEX IF NOT EXISTS idx_calendar_user ON calendar_events(user_id, deleted_at, start_at);
CREATE INDEX IF NOT EXISTS idx_orders_user ON payment_orders(user_id, status);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ai_credit_ledger(user_id, status);
