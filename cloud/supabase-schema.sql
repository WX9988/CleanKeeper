CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.hub_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  admin_email TEXT NOT NULL,
  admin_password_salt TEXT NOT NULL,
  admin_password_hash TEXT NOT NULL,
  admin_jwt_secret TEXT NOT NULL,
  admin_token_version INTEGER NOT NULL DEFAULT 1,
  turnstile_site_key TEXT NOT NULL DEFAULT '',
  turnstile_secret_key TEXT NOT NULL DEFAULT '',
  default_sender_email TEXT NOT NULL DEFAULT '',
  default_resend_api_key TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_configs (
  app_id TEXT PRIMARY KEY,
  app_name TEXT NOT NULL,
  brand_subtitle TEXT NOT NULL DEFAULT '',
  app_icon_url TEXT NOT NULL DEFAULT '',
  github_repo TEXT NOT NULL DEFAULT '',
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  billing_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  billing_currency TEXT NOT NULL DEFAULT 'CNY',
  sender_name TEXT NOT NULL DEFAULT '',
  sender_email TEXT NOT NULL DEFAULT '',
  resend_api_key TEXT NOT NULL DEFAULT '',
  signup_subject TEXT NOT NULL DEFAULT '[CleanKeeper] 邮箱安全验证',
  signup_html TEXT NOT NULL DEFAULT '',
  reset_subject TEXT NOT NULL DEFAULT '[CleanKeeper] 重置登录密码验证',
  reset_html TEXT NOT NULL DEFAULT '',
  otp_cooldown_sec INTEGER NOT NULL DEFAULT 60,
  otp_hourly_limit INTEGER NOT NULL DEFAULT 5,
  turnstile_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  allow_disposable_email BOOLEAN NOT NULL DEFAULT FALSE,
  latest_version TEXT NOT NULL DEFAULT '1.0.0',
  win_download_url TEXT NOT NULL DEFAULT '',
  mac_download_url TEXT NOT NULL DEFAULT '',
  release_notes TEXT NOT NULL DEFAULT '',
  community_title TEXT NOT NULL DEFAULT '',
  community_slogan TEXT NOT NULL DEFAULT '',
  community_qr_url TEXT NOT NULL DEFAULT '',
  announcement_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  announcement_title TEXT NOT NULL DEFAULT '',
  announcement_body TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  avatar_id TEXT NOT NULL DEFAULT 'dario',
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1,
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT '',
  membership_tier TEXT NOT NULL DEFAULT 'free',
  membership_type TEXT NOT NULL DEFAULT 'free',
  membership_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_id, email),
  CONSTRAINT chk_app_users_membership_type CHECK (membership_type IN ('free', 'timed', 'lifetime') AND (membership_type <> 'timed' OR membership_expires_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  session_version INTEGER NOT NULL DEFAULT 1,
  device_id TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_otps (
  id BIGSERIAL PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  consumed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.otp_send_logs (
  id BIGSERIAL PRIMARY KEY,
  app_id TEXT NOT NULL,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  remote_ip TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'reserved',
  provider_message_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rate_limit_events (
  id BIGSERIAL PRIMARY KEY,
  scope TEXT NOT NULL,
  bucket_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_telemetry (
  id BIGSERIAL PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE CASCADE,
  install_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'unknown',
  app_version TEXT NOT NULL DEFAULT '1.0.0',
  user_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL,
  name TEXT NOT NULL,
  entitlement_type TEXT NOT NULL DEFAULT 'timed',
  price_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  duration_days INTEGER NOT NULL DEFAULT 30,
  features JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_id, plan_code),
  CONSTRAINT chk_app_plans_valid CHECK (plan_code <> 'free' AND entitlement_type IN ('timed', 'lifetime') AND ((entitlement_type = 'lifetime' AND duration_days = 0) OR (entitlement_type = 'timed' AND duration_days > 0)))
);

CREATE TABLE IF NOT EXISTS public.app_license_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  plan_code TEXT NOT NULL DEFAULT 'pro',
  plan_name TEXT NOT NULL DEFAULT '专业会员',
  entitlement_type TEXT NOT NULL DEFAULT 'timed',
  duration_days INTEGER NOT NULL DEFAULT 30,
  price_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  is_gift BOOLEAN NOT NULL DEFAULT FALSE,
  batch_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unused',
  redeemed_by_email TEXT,
  redeemed_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  redeemed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_app_license_keys_valid CHECK (plan_code <> 'free' AND status IN ('unused', 'redeemed', 'revoked') AND entitlement_type IN ('timed', 'lifetime') AND ((entitlement_type = 'lifetime' AND duration_days = 0) OR (entitlement_type = 'timed' AND duration_days > 0)))
);

CREATE TABLE IF NOT EXISTS public.app_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no TEXT NOT NULL UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  user_email TEXT NOT NULL,
  plan_code TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  channel TEXT NOT NULL DEFAULT 'license_key',
  status TEXT NOT NULL DEFAULT 'paid',
  is_gift BOOLEAN NOT NULL DEFAULT FALSE,
  entitlement_days INTEGER NOT NULL DEFAULT 0,
  entitlement_type TEXT NOT NULL DEFAULT 'timed',
  license_code TEXT,
  license_key_id UUID REFERENCES public.app_license_keys(id) ON DELETE SET NULL,
  external_ref TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT,
  refunded_at TIMESTAMPTZ,
  reversed_entitlement BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.entitlement_ledger (
  id BIGSERIAL PRIMARY KEY,
  app_id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT '',
  delta_days INTEGER NOT NULL DEFAULT 0,
  before_tier TEXT NOT NULL,
  before_type TEXT NOT NULL,
  before_expires_at TIMESTAMPTZ,
  after_tier TEXT NOT NULL,
  after_type TEXT NOT NULL,
  after_expires_at TIMESTAMPTZ,
  actor TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  admin_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_app_id TEXT NOT NULL DEFAULT '',
  target_ref TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_app_orders_license_key_id ON public.app_orders (license_key_id) WHERE license_key_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_orders_app_idempotency ON public.app_orders (app_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON public.user_sessions (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_otp_send_logs_email ON public.otp_send_logs (app_id, email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rate_limit_scope_bucket ON public.rate_limit_events (scope, bucket_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_user ON public.entitlement_ledger (user_id, created_at DESC);

ALTER TABLE public.hub_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_send_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_telemetry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_license_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entitlement_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
