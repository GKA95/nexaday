-- Idempotent default seed data for Cloudflare D1
INSERT OR IGNORE INTO plans (
  id, code, name, version, usd_monthly_cents, usd_annual_cents,
  project_limit, goal_limit, habit_limit, storage_limit_mb,
  ai_credits_allocation, trial_duration_hours, features_json, is_active, created_at
) VALUES
(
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
  '["Unlimited text tasks & spontaneous ideas","Notes & private daily journal","5 active projects · 5 active goals · 10 active habits","Smart daily planner, calendar & focus timer","Offline workspace & cloud sync","10 total AI credits (generic assistance)","10 MB cloud account storage"]',
  1,
  '2026-01-01T00:00:00.000Z'
),
(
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
  '["Unlimited text tasks, ideas, notes & journal entries","25 active projects · 20 active goals · 30 active habits","Full daily planner, calendar & Google Calendar sync","Advanced productivity analytics & dashboard layouts","Offline sync & automatic cloud backup","100 monthly AI credits (daily planning, task & idea frameworks)","50 MB cloud account storage · Standard support"]',
  1,
  '2026-01-01T00:00:00.000Z'
),
(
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
  '["All NexaDay Plus features included","100 active projects · 100 active goals · 100 active habits","300 monthly AI credits for advanced frameworks & roadmaps","Advanced research, business validation & productivity coaching templates","Comprehensive productivity reports & priority templates","100 MB cloud account storage · Priority customer support"]',
  1,
  '2026-01-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO cms_content (key, title, body_html, status, updated_by, updated_at) VALUES
(
  'hero',
  'Plan your day. Capture your ideas. Make things happen.',
  'NexaDay combines daily task execution, an instant Idea Vault, structured project roadmaps, goal tracking, habit streaks, and intelligent planning in one offline-ready workspace.',
  'published',
  'system',
  '2026-01-01T00:00:00.000Z'
),
(
  'about',
  'Built by NexaFlow Technologies for focused builders across Ghana, Africa, and the world.',
  'NexaDay bridges the gap between spontaneous inspiration and disciplined daily execution. Capture an idea in three seconds, validate its feasibility, convert it directly into a project with milestones and tasks, and track every hour of progress.',
  'published',
  'system',
  '2026-01-01T00:00:00.000Z'
),
(
  'announcement',
  '7-Day Free Trial Open',
  'Start your full 7-day NexaDay trial today with zero credit card or Mobile Money details required.',
  'published',
  'system',
  '2026-01-01T00:00:00.000Z'
);
