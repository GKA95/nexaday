-- Multi-LLM AI Gateway, Provider Registry, Privacy Policies, Circuit Breakers, Quotas, Telemetry & Chat Persistence

CREATE TABLE IF NOT EXISTS ai_providers (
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
);

CREATE TABLE IF NOT EXISTS ai_models (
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
);

CREATE TABLE IF NOT EXISTS ai_provider_privacy_policies (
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
);

CREATE TABLE IF NOT EXISTS ai_circuit_breakers (
  provider_id TEXT PRIMARY KEY REFERENCES ai_providers(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'closed',
  failure_count INTEGER NOT NULL DEFAULT 0,
  consecutive_successes INTEGER NOT NULL DEFAULT 0,
  last_failure_at TEXT,
  open_until TEXT,
  retry_after_until TEXT,
  last_error_category TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_quota_usage (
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
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_quota_unique
  ON ai_quota_usage(provider_id, window_type, window_key);

CREATE TABLE IF NOT EXISTS ai_feature_routes (
  operation_type TEXT PRIMARY KEY,
  preferred_provider_id TEXT,
  preferred_model_id TEXT,
  allow_fallback INTEGER NOT NULL DEFAULT 1,
  max_output_tokens INTEGER NOT NULL DEFAULT 1400,
  credit_cost INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_requests (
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
);

CREATE TABLE IF NOT EXISTS ai_request_attempts (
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
);

CREATE TABLE IF NOT EXISTS ai_fallback_events (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES ai_requests(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  from_provider_id TEXT NOT NULL,
  to_provider_id TEXT NOT NULL,
  reason_category TEXT NOT NULL,
  reason_summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New Conversation',
  operation_type TEXT NOT NULL DEFAULT 'chat',
  allow_workspace_context INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_conversation_messages (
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
);

CREATE TABLE IF NOT EXISTS ai_response_cache (
  cache_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_type TEXT NOT NULL,
  privacy_classification TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  response_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_config_audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  changes_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_models_provider ON ai_models(provider_id, is_enabled, routing_priority);
CREATE INDEX IF NOT EXISTS idx_ai_requests_user ON ai_requests(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_requests_feature ON ai_requests(feature, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_attempts_req ON ai_request_attempts(request_id, attempt_number);
CREATE INDEX IF NOT EXISTS idx_ai_attempts_provider ON ai_request_attempts(provider_id, started_at);
CREATE INDEX IF NOT EXISTS idx_ai_fallback_created ON ai_fallback_events(created_at);
CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_conversation_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_cache_exp ON ai_response_cache(expires_at);
