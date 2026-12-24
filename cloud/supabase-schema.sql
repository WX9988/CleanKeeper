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
  proxy_secret TEXT NOT NULL DEFAULT '',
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
  signup_subject TEXT NOT NULL DEFAULT '[{{APP_NAME}}] 邮箱安全验证',
  signup_html TEXT NOT NULL DEFAULT '',
  login_subject TEXT NOT NULL DEFAULT '[{{APP_NAME}}] 邮箱登录安全验证',
  login_html TEXT NOT NULL DEFAULT '',
  reset_subject TEXT NOT NULL DEFAULT '[{{APP_NAME}}] 重置登录密码验证',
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
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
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
  CONSTRAINT chk_app_users_membership_type CHECK (
    membership_type IN ('free', 'timed', 'lifetime')
    AND (
      (membership_type = 'free' AND membership_tier = 'free' AND membership_expires_at IS NULL)
      OR (membership_type = 'lifetime' AND membership_tier <> 'free' AND membership_expires_at IS NULL)
      OR (membership_type = 'timed' AND membership_tier NOT IN ('free', 'lifetime') AND membership_expires_at IS NOT NULL)
    )
  )
);

CREATE TABLE IF NOT EXISTS public.user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE,
  session_version INTEGER NOT NULL DEFAULT 1,
  device_id TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_version INTEGER NOT NULL DEFAULT 1,
  remote_ip TEXT NOT NULL DEFAULT '',
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  app_id TEXT NOT NULL,
  actor_scope TEXT NOT NULL,
  operation TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (app_id, actor_scope, operation, idem_key)
);

CREATE TABLE IF NOT EXISTS public.app_otps (
  id BIGSERIAL PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  consumed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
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
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
  install_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'unknown',
  app_version TEXT NOT NULL DEFAULT '1.0.0',
  user_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.app_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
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
  CONSTRAINT chk_app_plans_valid CHECK (
    plan_code <> 'free'
    AND entitlement_type IN ('timed', 'lifetime')
    AND (
      (entitlement_type = 'lifetime' AND duration_days = 0)
      OR (entitlement_type = 'timed' AND plan_code <> 'lifetime' AND duration_days > 0)
    )
  )
);

CREATE TABLE IF NOT EXISTS public.app_license_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
  plan_id UUID REFERENCES public.app_plans(id) ON DELETE SET NULL,
  code TEXT NOT NULL UNIQUE,
  plan_code TEXT NOT NULL DEFAULT 'pro',
  plan_name TEXT NOT NULL DEFAULT '专业会员',
  entitlement_type TEXT NOT NULL DEFAULT 'timed',
  duration_days INTEGER NOT NULL DEFAULT 30,
  price_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'CNY',
  is_gift BOOLEAN NOT NULL DEFAULT FALSE,
  book_revenue_on_redeem BOOLEAN NOT NULL DEFAULT FALSE,
  sale_ref TEXT NOT NULL DEFAULT '',
  batch_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unused',
  redeemed_by_email TEXT,
  redeemed_by_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  redeemed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_app_license_keys_valid CHECK (
    plan_code <> 'free'
    AND status IN ('unused', 'redeemed', 'revoked')
    AND entitlement_type IN ('timed', 'lifetime')
    AND (
      (entitlement_type = 'lifetime' AND duration_days = 0)
      OR (entitlement_type = 'timed' AND plan_code <> 'lifetime' AND duration_days > 0)
    )
  )
);

CREATE TABLE IF NOT EXISTS public.app_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no TEXT NOT NULL UNIQUE,
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
  user_id UUID REFERENCES public.app_users(id) ON DELETE RESTRICT,
  user_email TEXT NOT NULL,
  plan_id UUID REFERENCES public.app_plans(id) ON DELETE SET NULL,
  plan_code TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  face_value_cents INTEGER NOT NULL DEFAULT 0,
  list_price_cents INTEGER NOT NULL DEFAULT 0,
  discount_reason TEXT NOT NULL DEFAULT '',
  is_cash_receipt BOOLEAN NOT NULL DEFAULT FALSE,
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
  requested_reverse BOOLEAN NOT NULL DEFAULT FALSE,
  reversed_entitlement BOOLEAN NOT NULL DEFAULT FALSE,
  reversal_status TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_app_orders_status CHECK (status IN ('paid', 'refunded', 'pending', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS public.entitlement_ledger (
  id BIGSERIAL PRIMARY KEY,
  app_id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  order_id UUID REFERENCES public.app_orders(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT '',
  delta_days INTEGER NOT NULL DEFAULT 0,
  grant_tier TEXT NOT NULL DEFAULT '',
  grant_type TEXT NOT NULL DEFAULT '',
  is_override BOOLEAN NOT NULL DEFAULT FALSE,
  is_reversed BOOLEAN NOT NULL DEFAULT FALSE,
  reversed_at TIMESTAMPTZ,
  reversed_by_order_id UUID,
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
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_orders_user_idempotency ON public.app_orders (app_id, user_id, idempotency_key) WHERE idempotency_key IS NOT NULL AND user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_orders_channel_extref ON public.app_orders (app_id, channel, external_ref) WHERE external_ref <> '';
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON public.user_sessions (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_user_sessions_exp ON public.user_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_exp ON public.admin_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created ON public.idempotency_keys (created_at);
CREATE INDEX IF NOT EXISTS idx_app_otps_lookup ON public.app_otps (app_id, email, purpose, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_otp_send_logs_email ON public.otp_send_logs (app_id, email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_otp_send_logs_ip ON public.otp_send_logs (remote_ip, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rate_limit_scope_bucket ON public.rate_limit_events (scope, bucket_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rate_limit_created_at ON public.rate_limit_events (created_at);
CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_user ON public.entitlement_ledger (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_order ON public.entitlement_ledger (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_replay ON public.entitlement_ledger (user_id, created_at ASC, id ASC);

ALTER TABLE public.hub_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_send_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_telemetry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_license_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entitlement_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.hub_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_configs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_users FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.user_sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.admin_sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.idempotency_keys FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_otps FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.otp_send_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.rate_limit_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_telemetry FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_plans FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_license_keys FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_orders FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.entitlement_ledger FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.admin_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hub_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_configs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_users TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.idempotency_keys TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_otps TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.otp_send_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rate_limit_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_telemetry TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_plans TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_license_keys TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_orders TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.entitlement_ledger TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_audit_logs TO service_role;
REVOKE ALL ON SEQUENCE public.app_otps_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.otp_send_logs_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.rate_limit_events_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.app_telemetry_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.entitlement_ledger_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.admin_audit_logs_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.app_otps_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.otp_send_logs_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.rate_limit_events_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.app_telemetry_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.entitlement_ledger_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.admin_audit_logs_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.trg_restrict_app_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_users WHERE app_id = OLD.app_id)
     OR EXISTS (SELECT 1 FROM public.app_orders WHERE app_id = OLD.app_id)
     OR EXISTS (SELECT 1 FROM public.app_license_keys WHERE app_id = OLD.app_id)
     OR EXISTS (SELECT 1 FROM public.app_plans WHERE app_id = OLD.app_id)
     OR EXISTS (SELECT 1 FROM public.entitlement_ledger WHERE app_id = OLD.app_id) THEN
    RAISE EXCEPTION 'cannot delete app_configs % while related users, orders, licenses, plans, or ledger rows exist', OLD.app_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_restrict_user_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.entitlement_ledger WHERE user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.app_orders WHERE user_id = OLD.id) THEN
    RAISE EXCEPTION 'cannot delete app_users % while entitlement_ledger or app_orders records exist', OLD.id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_app_configs_restrict_delete ON public.app_configs;
CREATE TRIGGER trg_app_configs_restrict_delete
  BEFORE DELETE ON public.app_configs
  FOR EACH ROW EXECUTE FUNCTION public.trg_restrict_app_delete();

DROP TRIGGER IF EXISTS trg_app_users_restrict_delete ON public.app_users;
CREATE TRIGGER trg_app_users_restrict_delete
  BEFORE DELETE ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION public.trg_restrict_user_delete();

CREATE OR REPLACE FUNCTION public.rpc_check_rate_limit(
  p_scope TEXT,
  p_bucket_key TEXT,
  p_window_sec INTEGER,
  p_max_hits INTEGER
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_count INTEGER;
  v_cutoff TIMESTAMPTZ := now() - make_interval(secs => GREATEST(1, p_window_sec));
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('rl:' || p_scope || ':' || p_bucket_key));
  SELECT count(*) INTO v_count
  FROM public.rate_limit_events
  WHERE scope = p_scope AND bucket_key = p_bucket_key AND created_at >= v_cutoff;

  IF v_count >= GREATEST(1, p_max_hits) THEN
    RETURN jsonb_build_object('ok', false, 'remaining', 0);
  END IF;

  INSERT INTO public.rate_limit_events (scope, bucket_key) VALUES (p_scope, p_bucket_key);

  RETURN jsonb_build_object('ok', true, 'remaining', GREATEST(0, p_max_hits - v_count - 1));
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_reserve_otp_quota(
  p_app_id TEXT,
  p_email TEXT,
  p_purpose TEXT,
  p_remote_ip TEXT,
  p_cooldown_sec INTEGER,
  p_hourly_limit INTEGER,
  p_ip_hourly_limit INTEGER DEFAULT 30
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_ip TEXT := TRIM(COALESCE(p_remote_ip, ''));
  v_last TIMESTAMPTZ;
  v_hour_count INTEGER;
  v_ip_count INTEGER;
  v_elapsed INTEGER;
  v_log_id BIGINT;
BEGIN
  IF v_ip <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtext('otp_ip:' || v_ip));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('otp_email:' || p_app_id || ':' || p_email));

  SELECT created_at INTO v_last
  FROM public.otp_send_logs
  WHERE app_id = p_app_id AND email = p_email AND status IN ('reserved', 'sent', 'unknown')
  ORDER BY created_at DESC LIMIT 1;

  IF v_last IS NOT NULL THEN
    v_elapsed := FLOOR(EXTRACT(EPOCH FROM (now() - v_last)))::INTEGER;
    IF v_elapsed < GREATEST(15, p_cooldown_sec) THEN
      RETURN jsonb_build_object(
        'ok', false, 'status', 429,
        'retry_after', GREATEST(15, p_cooldown_sec) - v_elapsed,
        'error', format('发送过于频繁，请 %s 秒后再试', GREATEST(15, p_cooldown_sec) - v_elapsed)
      );
    END IF;
  END IF;

  SELECT count(*) INTO v_hour_count
  FROM public.otp_send_logs
  WHERE app_id = p_app_id AND email = p_email
    AND status IN ('reserved', 'sent', 'unknown')
    AND created_at >= now() - interval '1 hour';

  IF v_hour_count >= GREATEST(1, p_hourly_limit) THEN
    RETURN jsonb_build_object(
      'ok', false, 'status', 429,
      'error', format('该邮箱每小时最多发送 %s 次验证码，请稍后再试', GREATEST(1, p_hourly_limit))
    );
  END IF;

  IF v_ip <> '' THEN
    SELECT count(*) INTO v_ip_count
    FROM public.otp_send_logs
    WHERE remote_ip = v_ip
      AND status IN ('reserved', 'sent', 'unknown')
      AND created_at >= now() - interval '1 hour';
    IF v_ip_count >= GREATEST(1, p_ip_hourly_limit) THEN
      RETURN jsonb_build_object('ok', false, 'status', 429, 'error', '当前网络请求验证码过于频繁，请稍后再试');
    END IF;
  END IF;

  INSERT INTO public.otp_send_logs (app_id, email, purpose, remote_ip, status)
  VALUES (p_app_id, p_email, p_purpose, v_ip, 'reserved')
  RETURNING id INTO v_log_id;

  RETURN jsonb_build_object('ok', true, 'log_id', v_log_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_issue_otp_challenge(
  p_app_id TEXT,
  p_email TEXT,
  p_purpose TEXT,
  p_code_salt TEXT,
  p_code_hash TEXT,
  p_expires_at TIMESTAMPTZ
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_otp_id BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_v:' || p_app_id || ':' || p_email || ':' || p_purpose));

  UPDATE public.app_otps
  SET revoked_at = now()
  WHERE app_id = p_app_id
    AND email = p_email
    AND purpose = p_purpose
    AND consumed_at IS NULL
    AND revoked_at IS NULL;

  INSERT INTO public.app_otps (app_id, email, purpose, code_salt, code_hash, expires_at)
  VALUES (p_app_id, p_email, p_purpose, p_code_salt, p_code_hash, p_expires_at)
  RETURNING id INTO v_otp_id;

  RETURN jsonb_build_object('ok', true, 'otp_id', v_otp_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_verify_and_consume_otp(
  p_app_id TEXT,
  p_email TEXT,
  p_purpose TEXT,
  p_code TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_otp public.app_otps%ROWTYPE;
  v_expected TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_v:' || p_app_id || ':' || p_email || ':' || p_purpose));

  SELECT * INTO v_otp
  FROM public.app_otps
  WHERE app_id = p_app_id AND email = p_email AND purpose = p_purpose
  ORDER BY created_at DESC, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR v_otp.consumed_at IS NOT NULL OR v_otp.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码无效或已使用，请重新获取');
  END IF;

  IF v_otp.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码已过期，请重新获取');
  END IF;

  IF v_otp.attempts >= COALESCE(v_otp.max_attempts, 5) THEN
    RETURN jsonb_build_object('ok', false, 'status', 429, 'error', '验证码错误次数过多，请重新获取');
  END IF;

  v_expected := encode(extensions.digest(v_otp.code_salt || ':' || p_code, 'sha256'), 'hex');
  IF v_expected <> v_otp.code_hash THEN
    UPDATE public.app_otps SET attempts = attempts + 1 WHERE id = v_otp.id;
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '邮箱验证码错误，请核对后重试', 'attempts', v_otp.attempts + 1);
  END IF;

  UPDATE public.app_otps
  SET consumed_at = now()
  WHERE id = v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '验证码已被使用');
  END IF;

  UPDATE public.app_otps
  SET revoked_at = now()
  WHERE app_id = p_app_id AND email = p_email AND purpose = p_purpose
    AND id <> v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'otp_id', v_otp.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_register_with_otp_atomic(
  p_app_id TEXT,
  p_email TEXT,
  p_code TEXT,
  p_display_name TEXT,
  p_avatar_id TEXT,
  p_password_salt TEXT,
  p_password_hash TEXT,
  p_session_token_hash TEXT,
  p_session_expires_at TIMESTAMPTZ,
  p_device_id TEXT DEFAULT '',
  p_platform TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_otp public.app_otps%ROWTYPE;
  v_expected TEXT;
  v_user public.app_users%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_v:' || p_app_id || ':' || p_email || ':signup'));

  IF EXISTS (SELECT 1 FROM public.app_users WHERE app_id = p_app_id AND email = p_email) THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该邮箱已注册，请直接登录');
  END IF;

  SELECT * INTO v_otp
  FROM public.app_otps
  WHERE app_id = p_app_id AND email = p_email AND purpose = 'signup'
  ORDER BY created_at DESC, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR v_otp.consumed_at IS NOT NULL OR v_otp.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码无效或已使用，请重新获取');
  END IF;
  IF v_otp.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码已过期，请重新获取');
  END IF;
  IF v_otp.attempts >= COALESCE(v_otp.max_attempts, 5) THEN
    RETURN jsonb_build_object('ok', false, 'status', 429, 'error', '验证码错误次数过多，请重新获取');
  END IF;

  v_expected := encode(extensions.digest(v_otp.code_salt || ':' || p_code, 'sha256'), 'hex');
  IF v_expected <> v_otp.code_hash THEN
    UPDATE public.app_otps SET attempts = attempts + 1 WHERE id = v_otp.id;
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '邮箱验证码错误，请核对后重试', 'attempts', v_otp.attempts + 1);
  END IF;

  UPDATE public.app_otps SET consumed_at = now()
  WHERE id = v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '验证码已被使用');
  END IF;

  UPDATE public.app_otps SET revoked_at = now()
  WHERE app_id = p_app_id AND email = p_email AND purpose = 'signup'
    AND id <> v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;

  INSERT INTO public.app_users (
    app_id, email, display_name, avatar_id, password_salt, password_hash,
    membership_tier, membership_type, membership_expires_at
  ) VALUES (
    p_app_id, p_email, p_display_name, p_avatar_id, p_password_salt, p_password_hash,
    'free', 'free', NULL
  ) RETURNING * INTO v_user;

  INSERT INTO public.user_sessions (
    user_id, app_id, token_hash, session_version, device_id, platform, expires_at
  ) VALUES (
    v_user.id, p_app_id, p_session_token_hash, v_user.session_version,
    LEFT(COALESCE(p_device_id, ''), 128), LEFT(COALESCE(p_platform, ''), 32), p_session_expires_at
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user', jsonb_build_object(
      'id', v_user.id, 'app_id', v_user.app_id, 'email', v_user.email,
      'display_name', v_user.display_name, 'avatar_id', v_user.avatar_id,
      'membership_tier', v_user.membership_tier, 'membership_type', v_user.membership_type,
      'membership_expires_at', v_user.membership_expires_at, 'last_login_at', v_user.last_login_at
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_login_with_otp_atomic(
  p_app_id TEXT,
  p_email TEXT,
  p_code TEXT,
  p_session_token_hash TEXT,
  p_session_expires_at TIMESTAMPTZ,
  p_device_id TEXT DEFAULT '',
  p_platform TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_otp public.app_otps%ROWTYPE;
  v_expected TEXT;
  v_user public.app_users%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_v:' || p_app_id || ':' || p_email || ':login'));

  SELECT * INTO v_user
  FROM public.app_users
  WHERE app_id = p_app_id AND email = p_email
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '该邮箱尚未注册');
  END IF;
  IF v_user.is_banned THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', '该账号已被管理员停用');
  END IF;

  SELECT * INTO v_otp
  FROM public.app_otps
  WHERE app_id = p_app_id AND email = p_email AND purpose = 'login'
  ORDER BY created_at DESC, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR v_otp.consumed_at IS NOT NULL OR v_otp.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码无效或已使用，请重新获取');
  END IF;
  IF v_otp.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码已过期，请重新获取');
  END IF;
  IF v_otp.attempts >= COALESCE(v_otp.max_attempts, 5) THEN
    RETURN jsonb_build_object('ok', false, 'status', 429, 'error', '验证码错误次数过多，请重新获取');
  END IF;

  v_expected := encode(extensions.digest(v_otp.code_salt || ':' || p_code, 'sha256'), 'hex');
  IF v_expected <> v_otp.code_hash THEN
    UPDATE public.app_otps SET attempts = attempts + 1 WHERE id = v_otp.id;
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '邮箱验证码错误，请核对后重试', 'attempts', v_otp.attempts + 1);
  END IF;

  UPDATE public.app_otps SET consumed_at = now()
  WHERE id = v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '验证码已被使用');
  END IF;

  UPDATE public.app_otps SET revoked_at = now()
  WHERE app_id = p_app_id AND email = p_email AND purpose = 'login'
    AND id <> v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;

  UPDATE public.app_users
  SET last_login_at = now()
  WHERE id = v_user.id AND is_banned = FALSE
  RETURNING * INTO v_user;

  INSERT INTO public.user_sessions (
    user_id, app_id, token_hash, session_version, device_id, platform, expires_at
  ) VALUES (
    v_user.id, p_app_id, p_session_token_hash, v_user.session_version,
    LEFT(COALESCE(p_device_id, ''), 128), LEFT(COALESCE(p_platform, ''), 32), p_session_expires_at
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user', jsonb_build_object(
      'id', v_user.id, 'app_id', v_user.app_id, 'email', v_user.email,
      'display_name', v_user.display_name, 'avatar_id', v_user.avatar_id,
      'membership_tier', v_user.membership_tier, 'membership_type', v_user.membership_type,
      'membership_expires_at', v_user.membership_expires_at, 'last_login_at', v_user.last_login_at
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_reset_password_with_otp_atomic(
  p_app_id TEXT,
  p_email TEXT,
  p_code TEXT,
  p_new_salt TEXT,
  p_new_hash TEXT,
  p_session_token_hash TEXT,
  p_session_expires_at TIMESTAMPTZ,
  p_device_id TEXT DEFAULT '',
  p_platform TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_otp public.app_otps%ROWTYPE;
  v_expected TEXT;
  v_user public.app_users%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_v:' || p_app_id || ':' || p_email || ':reset'));

  SELECT * INTO v_user
  FROM public.app_users
  WHERE app_id = p_app_id AND email = p_email
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '未找到该账号');
  END IF;
  IF v_user.is_banned THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', '该账号已被停用，无法重置密码');
  END IF;

  SELECT * INTO v_otp
  FROM public.app_otps
  WHERE app_id = p_app_id AND email = p_email AND purpose = 'reset'
  ORDER BY created_at DESC, id DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR v_otp.consumed_at IS NOT NULL OR v_otp.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码无效或已使用，请重新获取');
  END IF;
  IF v_otp.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '验证码已过期，请重新获取');
  END IF;
  IF v_otp.attempts >= COALESCE(v_otp.max_attempts, 5) THEN
    RETURN jsonb_build_object('ok', false, 'status', 429, 'error', '验证码错误次数过多，请重新获取');
  END IF;

  v_expected := encode(extensions.digest(v_otp.code_salt || ':' || p_code, 'sha256'), 'hex');
  IF v_expected <> v_otp.code_hash THEN
    UPDATE public.app_otps SET attempts = attempts + 1 WHERE id = v_otp.id;
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '邮箱验证码错误，请核对后重试', 'attempts', v_otp.attempts + 1);
  END IF;

  UPDATE public.app_otps SET consumed_at = now()
  WHERE id = v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '验证码已被使用');
  END IF;

  UPDATE public.app_otps SET revoked_at = now()
  WHERE app_id = p_app_id AND email = p_email AND purpose = 'reset'
    AND id <> v_otp.id AND consumed_at IS NULL AND revoked_at IS NULL;

  UPDATE public.app_users
  SET password_salt = p_new_salt,
      password_hash = p_new_hash,
      session_version = session_version + 1,
      last_login_at = now()
  WHERE id = v_user.id AND is_banned = FALSE
  RETURNING * INTO v_user;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', '账号状态已变更，无法重置密码');
  END IF;

  UPDATE public.user_sessions
  SET revoked_at = now()
  WHERE user_id = v_user.id AND revoked_at IS NULL;

  INSERT INTO public.user_sessions (
    user_id, app_id, token_hash, session_version, device_id, platform, expires_at
  ) VALUES (
    v_user.id, p_app_id, p_session_token_hash, v_user.session_version,
    LEFT(COALESCE(p_device_id, ''), 128), LEFT(COALESCE(p_platform, ''), 32), p_session_expires_at
  );

  RETURN jsonb_build_object(
    'ok', true,
    'user', jsonb_build_object(
      'id', v_user.id, 'app_id', v_user.app_id, 'email', v_user.email,
      'display_name', v_user.display_name, 'avatar_id', v_user.avatar_id,
      'membership_tier', v_user.membership_tier, 'membership_type', v_user.membership_type,
      'membership_expires_at', v_user.membership_expires_at, 'last_login_at', v_user.last_login_at
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_revoke_all_sessions(
  p_admin_email TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_next_ver INTEGER;
BEGIN
  UPDATE public.hub_settings
  SET admin_token_version = admin_token_version + 1, updated_at = now()
  WHERE id = 1
  RETURNING admin_token_version INTO v_next_ver;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 503, 'error', '中台设置未初始化');
  END IF;

  UPDATE public.admin_sessions
  SET revoked_at = now()
  WHERE revoked_at IS NULL;

  INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
  VALUES (LEFT(p_admin_email, 160), 'admin.logout_all', '', LEFT(p_admin_email, 160), format('原子吊销全部管理员会话 (v%s)', v_next_ver));

  RETURN jsonb_build_object('ok', true, 'token_version', v_next_ver);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_change_password(
  p_admin_email TEXT,
  p_expected_hash TEXT,
  p_new_salt TEXT,
  p_new_hash TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_row public.hub_settings%ROWTYPE;
  v_next_ver INTEGER;
BEGIN
  SELECT * INTO v_row FROM public.hub_settings WHERE id = 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 503, 'error', '中台设置未初始化');
  END IF;
  IF v_row.admin_password_hash <> p_expected_hash THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '密码已被并发修改，请重新登录后再试');
  END IF;

  UPDATE public.hub_settings
  SET admin_password_salt = p_new_salt,
      admin_password_hash = p_new_hash,
      admin_token_version = admin_token_version + 1,
      updated_at = now()
  WHERE id = 1
  RETURNING admin_token_version INTO v_next_ver;

  UPDATE public.admin_sessions
  SET revoked_at = now()
  WHERE revoked_at IS NULL;

  INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
  VALUES (LEFT(p_admin_email, 160), 'password.change', '', LEFT(p_admin_email, 160), format('修改管理员密码并原子吊销全部会话 (v%s)', v_next_ver));

  RETURN jsonb_build_object('ok', true, 'token_version', v_next_ver);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_update_user_security(
  p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_admin_note TEXT DEFAULT NULL,
  p_is_banned BOOLEAN DEFAULT NULL,
  p_ban_reason TEXT DEFAULT NULL,
  p_new_salt TEXT DEFAULT NULL,
  p_new_hash TEXT DEFAULT NULL,
  p_actor TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_user public.app_users%ROWTYPE;
  v_revoke BOOLEAN := FALSE;
  v_changes TEXT := '';
BEGIN
  SELECT * INTO v_user FROM public.app_users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '未找到该用户');
  END IF;

  IF p_is_banned IS TRUE OR (p_new_hash IS NOT NULL AND p_new_hash <> '') THEN
    v_revoke := TRUE;
  END IF;

  IF p_display_name IS NOT NULL THEN v_changes := v_changes || '修改昵称、'; END IF;
  IF p_admin_note IS NOT NULL THEN v_changes := v_changes || '更新备注、'; END IF;
  IF p_is_banned IS NOT NULL THEN v_changes := v_changes || CASE WHEN p_is_banned THEN '封禁账号、' ELSE '解除封禁、' END; END IF;
  IF p_new_hash IS NOT NULL AND p_new_hash <> '' THEN v_changes := v_changes || '强制重置密码、'; END IF;

  UPDATE public.app_users
  SET display_name = COALESCE(p_display_name, display_name),
      admin_note = COALESCE(p_admin_note, admin_note),
      is_banned = COALESCE(p_is_banned, is_banned),
      ban_reason = CASE
        WHEN p_is_banned IS TRUE THEN LEFT(COALESCE(p_ban_reason, ''), 200)
        WHEN p_is_banned IS FALSE THEN ''
        ELSE ban_reason
      END,
      password_salt = CASE WHEN p_new_hash IS NOT NULL AND p_new_hash <> '' THEN p_new_salt ELSE password_salt END,
      password_hash = CASE WHEN p_new_hash IS NOT NULL AND p_new_hash <> '' THEN p_new_hash ELSE password_hash END,
      session_version = CASE WHEN v_revoke THEN session_version + 1 ELSE session_version END
  WHERE id = v_user.id
  RETURNING * INTO v_user;

  IF v_revoke THEN
    UPDATE public.user_sessions
    SET revoked_at = now()
    WHERE user_id = v_user.id AND revoked_at IS NULL;
  END IF;

  INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
  VALUES (LEFT(p_actor, 160), 'user.update', v_user.app_id, v_user.email, COALESCE(NULLIF(TRIM(TRAILING '、' FROM v_changes), ''), '更新资料'));

  RETURN jsonb_build_object(
    'ok', true,
    'user', jsonb_build_object(
      'id', v_user.id, 'app_id', v_user.app_id, 'email', v_user.email,
      'display_name', v_user.display_name, 'avatar_id', v_user.avatar_id,
      'is_banned', v_user.is_banned, 'ban_reason', v_user.ban_reason, 'admin_note', v_user.admin_note,
      'membership_tier', v_user.membership_tier, 'membership_type', v_user.membership_type,
      'membership_expires_at', v_user.membership_expires_at,
      'created_at', v_user.created_at, 'last_login_at', v_user.last_login_at
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_create_user_atomic(
  p_app_id TEXT,
  p_email TEXT,
  p_display_name TEXT,
  p_password_salt TEXT,
  p_password_hash TEXT,
  p_admin_note TEXT,
  p_mem_type TEXT,
  p_mem_tier TEXT,
  p_grant_days INTEGER,
  p_actor TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_type TEXT := LOWER(TRIM(COALESCE(p_mem_type, 'free')));
  v_tier TEXT := LOWER(TRIM(COALESCE(p_mem_tier, 'free')));
  v_days INTEGER := GREATEST(0, COALESCE(p_grant_days, 0));
  v_exp TIMESTAMPTZ := NULL;
  v_user public.app_users%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_configs WHERE app_id = p_app_id AND is_archived = FALSE) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '请选择有效且未归档的所属应用');
  END IF;

  IF v_type NOT IN ('free', 'timed', 'lifetime') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '无效的会员类型');
  END IF;

  IF v_type = 'free' THEN
    v_tier := 'free';
    v_days := 0;
  ELSIF v_type = 'lifetime' THEN
    v_tier := 'lifetime';
    v_days := 0;
  ELSE
    IF v_days <= 0 OR v_tier IN ('', 'free', 'lifetime') THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '限时会员需指定大于 0 的天数与有效等级（不可为 free / lifetime）');
    END IF;
    v_exp := now() + make_interval(days => v_days);
  END IF;

  IF EXISTS (SELECT 1 FROM public.app_users WHERE app_id = p_app_id AND email = p_email) THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该邮箱在此应用已存在');
  END IF;

  INSERT INTO public.app_users (
    app_id, email, display_name, avatar_id, password_salt, password_hash,
    admin_note, membership_tier, membership_type, membership_expires_at
  ) VALUES (
    p_app_id, p_email, p_display_name, 'dario', p_password_salt, p_password_hash,
    COALESCE(p_admin_note, ''), v_tier, v_type, v_exp
  ) RETURNING * INTO v_user;

  IF v_type <> 'free' THEN
    INSERT INTO public.entitlement_ledger (
      app_id, user_id, source_type, source_id, delta_days, grant_tier, grant_type,
      before_tier, before_type, before_expires_at,
      after_tier, after_type, after_expires_at, actor, note
    ) VALUES (
      p_app_id, v_user.id, 'user_create_grant', '', v_days, v_tier, v_type,
      'free', 'free', NULL, v_tier, v_type, v_exp, p_actor, '新建账号初始授予会员'
    );
  END IF;

  INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
  VALUES (LEFT(p_actor, 160), 'user.create', p_app_id, p_email, format('手动创建账号 (%s/%s)', v_type, v_tier));

  RETURN jsonb_build_object(
    'ok', true,
    'user', jsonb_build_object(
      'id', v_user.id, 'app_id', v_user.app_id, 'email', v_user.email,
      'display_name', v_user.display_name, 'avatar_id', v_user.avatar_id,
      'is_banned', v_user.is_banned, 'ban_reason', v_user.ban_reason, 'admin_note', v_user.admin_note,
      'membership_tier', v_user.membership_tier, 'membership_type', v_user.membership_type,
      'membership_expires_at', v_user.membership_expires_at,
      'created_at', v_user.created_at, 'last_login_at', v_user.last_login_at
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_replay_user_entitlement(p_user_id UUID)
RETURNS TABLE(tier TEXT, mtype TEXT, expires_at TIMESTAMPTZ, active_events INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_ev RECORD;
  v_cur_tier TEXT := 'free';
  v_cur_type TEXT := 'free';
  v_cur_exp TIMESTAMPTZ := NULL;
  v_cnt INTEGER := 0;
  v_gtype TEXT;
  v_gtier TEXT;
BEGIN
  FOR v_ev IN
    SELECT source_type, grant_tier, grant_type, after_tier, after_type, after_expires_at,
           delta_days, is_override, created_at
    FROM public.entitlement_ledger
    WHERE user_id = p_user_id
      AND is_reversed = FALSE
      AND source_type IN (
        'legacy_opening_balance', 'license_redeem', 'manual_order',
        'admin_grant', 'user_create_grant', 'admin_reset_free', 'admin_force_replace'
      )
    ORDER BY created_at ASC, id ASC
  LOOP
    v_cnt := v_cnt + 1;
    v_gtype := COALESCE(NULLIF(v_ev.grant_type, ''), v_ev.after_type);
    v_gtier := COALESCE(NULLIF(v_ev.grant_tier, ''), NULLIF(v_ev.after_tier, ''), 'pro');

    IF v_ev.source_type = 'admin_reset_free' OR v_gtype = 'free' THEN
      v_cur_tier := 'free';
      v_cur_type := 'free';
      v_cur_exp := NULL;
    ELSIF v_ev.source_type = 'legacy_opening_balance' THEN
      IF v_gtype = 'lifetime' THEN
        v_cur_tier := 'lifetime';
        v_cur_type := 'lifetime';
        v_cur_exp := NULL;
      ELSIF v_gtype = 'timed' AND v_ev.after_expires_at IS NOT NULL THEN
        v_cur_tier := CASE WHEN v_gtier IN ('free', 'lifetime') THEN 'pro' ELSE v_gtier END;
        v_cur_type := 'timed';
        v_cur_exp := v_ev.after_expires_at;
      END IF;
    ELSIF v_ev.source_type = 'admin_force_replace' OR COALESCE(v_ev.is_override, FALSE) THEN
      IF v_gtype = 'lifetime' THEN
        v_cur_tier := 'lifetime';
        v_cur_type := 'lifetime';
        v_cur_exp := NULL;
      ELSIF v_gtype = 'timed' THEN
        v_cur_tier := CASE WHEN v_gtier IN ('free', 'lifetime') THEN 'pro' ELSE v_gtier END;
        v_cur_type := 'timed';
        IF v_ev.after_expires_at IS NOT NULL THEN
          v_cur_exp := v_ev.after_expires_at;
        ELSIF COALESCE(v_ev.delta_days, 0) > 0 THEN
          v_cur_exp := v_ev.created_at + make_interval(days => v_ev.delta_days);
        ELSE
          v_cur_tier := 'free';
          v_cur_type := 'free';
          v_cur_exp := NULL;
        END IF;
      END IF;
    ELSIF v_gtype = 'lifetime' THEN
      v_cur_tier := 'lifetime';
      v_cur_type := 'lifetime';
      v_cur_exp := NULL;
    ELSIF v_gtype = 'timed' AND COALESCE(v_ev.delta_days, 0) > 0 THEN
      IF v_cur_type <> 'lifetime' THEN
        v_cur_exp := GREATEST(v_ev.created_at, COALESCE(v_cur_exp, v_ev.created_at)) + make_interval(days => v_ev.delta_days);
        v_cur_tier := CASE WHEN v_gtier IN ('free', 'lifetime') THEN 'pro' ELSE v_gtier END;
        v_cur_type := 'timed';
      END IF;
    END IF;
  END LOOP;

  IF v_cur_type = 'timed' AND (v_cur_exp IS NULL OR v_cur_exp <= now()) THEN
    v_cur_tier := 'free';
    v_cur_type := 'free';
    v_cur_exp := NULL;
  END IF;

  RETURN QUERY SELECT v_cur_tier, v_cur_type, v_cur_exp, v_cnt;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_redeem_license_atomic(
  p_app_id TEXT,
  p_user_id UUID,
  p_code TEXT,
  p_idempotency_key TEXT DEFAULT '',
  p_actor TEXT DEFAULT 'self',
  p_dry_run BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_code TEXT := UPPER(TRIM(COALESCE(p_code, '')));
  v_idem TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
  v_actor_scope TEXT := CASE
    WHEN COALESCE(NULLIF(TRIM(p_actor), ''), 'self') = 'self' THEN 'user:' || p_user_id::text
    ELSE 'actor:' || LOWER(TRIM(p_actor))
  END;
  v_scoped_idem TEXT := CASE WHEN v_idem IS NOT NULL THEN v_actor_scope || ':' || v_idem ELSE NULL END;
  v_req_hash TEXT := encode(extensions.digest(p_app_id || '|' || p_user_id::text || '|' || v_code, 'sha256'), 'hex');
  v_idem_row public.idempotency_keys%ROWTYPE;
  v_app public.app_configs%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_key public.app_license_keys%ROWTYPE;
  v_after_tier TEXT;
  v_after_type TEXT;
  v_after_exp TIMESTAMPTZ;
  v_base TIMESTAMPTZ;
  v_order_no TEXT;
  v_order_id UUID;
  v_is_cash BOOLEAN;
  v_cash_cents INTEGER;
  v_masked_code TEXT;
  v_result JSONB;
BEGIN
  IF v_idem IS NOT NULL AND NOT p_dry_run THEN
    PERFORM pg_advisory_xact_lock(hashtext('idem:' || p_app_id || ':' || v_actor_scope || ':redeem:' || v_idem));
    SELECT * INTO v_idem_row
    FROM public.idempotency_keys
    WHERE app_id = p_app_id AND actor_scope = v_actor_scope AND operation = 'redeem' AND idem_key = v_idem;
    IF FOUND THEN
      IF v_idem_row.request_hash <> v_req_hash THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '请求去重键已用于不同参数，拒绝重复提交');
      END IF;
      RETURN v_idem_row.response_json || jsonb_build_object('idempotent', true);
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.app_orders o
      WHERE o.app_id = p_app_id AND o.user_id = p_user_id AND o.idempotency_key = v_idem
        AND NOT EXISTS (
          SELECT 1 FROM public.idempotency_keys ik
          WHERE ik.app_id = p_app_id AND ik.operation = 'redeem' AND ik.idem_key = v_idem
        )
    ) THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'needs_manual_review', true,
        'error', '检测到历史版本遗留同请求键且无法自动确认原主体与参数，已拒绝自动重放，请人工核对原订单');
    END IF;
  END IF;

  SELECT * INTO v_app FROM public.app_configs WHERE app_id = p_app_id FOR SHARE;
  IF NOT FOUND OR v_app.is_archived THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', '该应用不存在或已归档停用，暂停卡密兑换');
  END IF;

  SELECT * INTO v_user
  FROM public.app_users
  WHERE id = p_user_id AND app_id = p_app_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '账号不存在或不属于当前软件');
  END IF;

  IF v_user.is_banned THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', '该账号已被停用，无法兑换激活码');
  END IF;

  SELECT * INTO v_key
  FROM public.app_license_keys
  WHERE app_id = p_app_id AND code = v_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '激活码无效或不属于当前软件');
  END IF;

  IF v_key.status <> 'unused' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', CASE WHEN v_key.status = 'redeemed' THEN '该激活码已被使用' ELSE '该激活码已作废' END);
  END IF;

  IF v_key.plan_code = 'free'
     OR (v_key.entitlement_type = 'timed' AND (v_key.duration_days <= 0 OR v_key.plan_code = 'lifetime')) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '该卡密配置异常，请联系管理员');
  END IF;

  IF v_user.membership_type = 'lifetime' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '你已是终身会员，无需再兑换卡密（卡密未被消耗）');
  END IF;

  IF v_key.entitlement_type = 'timed'
     AND v_user.membership_type = 'timed'
     AND v_user.membership_expires_at > now()
     AND v_user.membership_tier <> v_key.plan_code THEN
    RETURN jsonb_build_object(
      'ok', false, 'status', 409,
      'error', format('当前有效会员为「%s」，暂不支持直接叠加不同档位「%s」的限时卡密（卡密未被消耗）', v_user.membership_tier, v_key.plan_code)
    );
  END IF;

  IF v_key.entitlement_type = 'lifetime' THEN
    v_after_tier := 'lifetime';
    v_after_type := 'lifetime';
    v_after_exp := NULL;
  ELSE
    v_base := GREATEST(now(), COALESCE(v_user.membership_expires_at, now()));
    v_after_tier := v_key.plan_code;
    v_after_type := 'timed';
    v_after_exp := v_base + make_interval(days => v_key.duration_days);
  END IF;

  v_is_cash := (NOT v_key.is_gift) AND COALESCE(v_key.book_revenue_on_redeem, FALSE) AND COALESCE(v_key.price_cents, 0) > 0;
  v_cash_cents := CASE WHEN v_is_cash THEN COALESCE(v_key.price_cents, 0) ELSE 0 END;
  v_masked_code := CASE WHEN LENGTH(v_key.code) > 8 THEN LEFT(v_key.code, 4) || '****' || RIGHT(v_key.code, 4) ELSE '****' END;

  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'ok', true, 'dry_run', true,
      'code_masked', v_masked_code, 'plan_name', v_key.plan_name, 'is_gift', v_key.is_gift,
      'face_value_cents', COALESCE(v_key.price_cents, 0), 'cash_revenue_cents', v_cash_cents,
      'duration_days', v_key.duration_days,
      'before', jsonb_build_object('tier', v_user.membership_tier, 'type', v_user.membership_type, 'expiresAt', v_user.membership_expires_at),
      'after', jsonb_build_object('tier', v_after_tier, 'type', v_after_type, 'expiresAt', v_after_exp)
    );
  END IF;

  UPDATE public.app_license_keys
  SET status = 'redeemed', redeemed_by_email = v_user.email, redeemed_by_user_id = v_user.id, redeemed_at = now()
  WHERE id = v_key.id AND status = 'unused';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该激活码已被使用');
  END IF;

  UPDATE public.app_users
  SET membership_tier = v_after_tier, membership_type = v_after_type, membership_expires_at = v_after_exp
  WHERE id = v_user.id;

  v_order_no := 'ORD' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || UPPER(SUBSTR(md5(gen_random_uuid()::text), 1, 6));

  INSERT INTO public.app_orders (
    order_no, app_id, user_id, user_email, plan_id, plan_code, plan_name,
    amount_cents, face_value_cents, list_price_cents, is_cash_receipt, currency, channel, status,
    license_code, license_key_id, is_gift, entitlement_days, entitlement_type, idempotency_key, note
  ) VALUES (
    v_order_no, p_app_id, v_user.id, v_user.email, v_key.plan_id, v_key.plan_code, v_key.plan_name,
    v_cash_cents, COALESCE(v_key.price_cents, 0), COALESCE(v_key.price_cents, 0), v_is_cash, COALESCE(v_key.currency, 'CNY'),
    CASE WHEN v_key.is_gift THEN 'gift_key' WHEN v_is_cash THEN 'license_key' ELSE 'prepaid_key' END,
    'paid', v_masked_code, v_key.id, v_key.is_gift, v_key.duration_days, v_key.entitlement_type,
    v_scoped_idem, COALESCE(NULLIF(v_key.batch_note, ''), CASE WHEN v_key.is_gift THEN '赠卡兑换（零现金实收）' WHEN v_is_cash THEN '卡密兑换入账' ELSE '卡密权益履约（收款另计）' END)
  ) RETURNING id INTO v_order_id;

  INSERT INTO public.entitlement_ledger (
    app_id, user_id, order_id, source_type, source_id, delta_days, grant_tier, grant_type, is_override,
    before_tier, before_type, before_expires_at,
    after_tier, after_type, after_expires_at, actor, note
  ) VALUES (
    p_app_id, v_user.id, v_order_id, 'license_redeem', v_order_no, v_key.duration_days, v_after_tier, v_after_type, FALSE,
    v_user.membership_tier, v_user.membership_type, v_user.membership_expires_at,
    v_after_tier, v_after_type, v_after_exp, p_actor, format('兑换卡密 %s (%s)', v_masked_code, v_key.plan_name)
  );

  v_result := jsonb_build_object(
    'ok', true, 'order_no', v_order_no,
    'message', format('兑换成功！已开通「%s」', v_key.plan_name),
    'membership', jsonb_build_object('tier', v_after_tier, 'type', v_after_type, 'active', true, 'expiresAt', v_after_exp)
  );

  IF v_idem IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (app_id, actor_scope, operation, idem_key, request_hash, response_json)
    VALUES (p_app_id, v_actor_scope, 'redeem', v_idem, v_req_hash, v_result);
  END IF;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_grant_membership_v4(
  p_app_id TEXT,
  p_user_id UUID,
  p_tier TEXT,
  p_type TEXT,
  p_grant_days INTEGER,
  p_actor TEXT,
  p_note TEXT DEFAULT '',
  p_force_downgrade BOOLEAN DEFAULT FALSE,
  p_create_order BOOLEAN DEFAULT FALSE,
  p_amount_cents INTEGER DEFAULT 0,
  p_currency TEXT DEFAULT 'CNY',
  p_channel TEXT DEFAULT 'manual_grant',
  p_plan_name TEXT DEFAULT '人工开通会员',
  p_external_ref TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT '',
  p_plan_id UUID DEFAULT NULL,
  p_allow_banned BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_app public.app_configs%ROWTYPE;
  v_plan public.app_plans%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_idem TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
  v_ext_ref TEXT := TRIM(COALESCE(p_external_ref, ''));
  v_channel TEXT := COALESCE(NULLIF(TRIM(p_channel), ''), 'manual_grant');
  v_op TEXT := CASE WHEN p_create_order THEN 'admin_order' ELSE 'admin_grant' END;
  v_actor_scope TEXT := 'admin:' || LOWER(TRIM(COALESCE(p_actor, '')));
  v_scoped_idem TEXT := CASE WHEN v_idem IS NOT NULL THEN v_actor_scope || ':' || v_idem ELSE NULL END;
  v_eff_type TEXT := LOWER(TRIM(COALESCE(p_type, '')));
  v_eff_tier TEXT := LOWER(TRIM(COALESCE(p_tier, '')));
  v_eff_days INTEGER := COALESCE(p_grant_days, 0);
  v_eff_amount INTEGER := GREATEST(0, COALESCE(p_amount_cents, 0));
  v_eff_currency TEXT := UPPER(COALESCE(NULLIF(TRIM(p_currency), ''), 'CNY'));
  v_eff_plan_name TEXT := COALESCE(NULLIF(TRIM(p_plan_name), ''), '人工开通会员');
  v_hash_tier TEXT;
  v_hash_days INTEGER;
  v_req_hash TEXT;
  v_idem_row public.idempotency_keys%ROWTYPE;
  v_after_tier TEXT;
  v_after_type TEXT;
  v_after_exp TIMESTAMPTZ;
  v_is_override BOOLEAN := FALSE;
  v_list_price INTEGER := 0;
  v_discount_reason TEXT := '';
  v_order_no TEXT := '';
  v_order_id UUID := NULL;
  v_is_cash BOOLEAN := FALSE;
  v_constraint TEXT := '';
  v_result JSONB;
BEGIN
  v_hash_tier := CASE
    WHEN v_eff_type = 'free' THEN 'free'
    WHEN v_eff_type = 'lifetime' THEN 'lifetime'
    ELSE COALESCE(NULLIF(v_eff_tier, ''), 'pro')
  END;
  v_hash_days := CASE WHEN v_eff_type = 'timed' THEN v_eff_days ELSE 0 END;

  v_req_hash := encode(extensions.digest(
    p_app_id || '|' || p_user_id::text || '|' || v_eff_type || '|' || v_hash_tier || '|' ||
    v_hash_days::text || '|' || p_create_order::text || '|' || v_eff_amount::text || '|' ||
    v_eff_currency || '|' || v_channel || '|' || v_eff_plan_name || '|' || v_ext_ref || '|' ||
    COALESCE(p_plan_id::text, '') || '|' || COALESCE(p_force_downgrade, FALSE)::text || '|' ||
    COALESCE(p_allow_banned, FALSE)::text,
    'sha256'
  ), 'hex');

  IF v_idem IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('idem:' || p_app_id || ':' || v_actor_scope || ':' || v_op || ':' || v_idem));
    SELECT * INTO v_idem_row
    FROM public.idempotency_keys
    WHERE app_id = p_app_id AND actor_scope = v_actor_scope AND operation = v_op AND idem_key = v_idem;
    IF FOUND THEN
      IF v_idem_row.request_hash <> v_req_hash THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '请求去重键已用于不同参数，拒绝重复提交');
      END IF;
      RETURN v_idem_row.response_json || jsonb_build_object('idempotent', true);
    END IF;
    IF p_create_order AND EXISTS (
      SELECT 1 FROM public.app_orders o
      WHERE o.app_id = p_app_id AND o.user_id = p_user_id AND o.idempotency_key = v_idem
        AND NOT EXISTS (
          SELECT 1 FROM public.idempotency_keys ik
          WHERE ik.app_id = p_app_id AND ik.operation = v_op AND ik.idem_key = v_idem
        )
    ) THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'needs_manual_review', true,
        'error', '检测到历史版本遗留同请求键且无法自动确认原操作主体与参数，已拒绝自动重放，请人工核对原订单');
    END IF;
  END IF;

  SELECT * INTO v_app FROM public.app_configs WHERE app_id = p_app_id FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '所属软件不存在');
  END IF;

  IF p_create_order AND v_app.is_archived THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '该应用已归档停用，禁止录入新订单');
  END IF;

  v_list_price := v_eff_amount;
  IF p_plan_id IS NOT NULL THEN
    SELECT * INTO v_plan FROM public.app_plans WHERE id = p_plan_id AND app_id = p_app_id FOR SHARE;
    IF NOT FOUND OR NOT v_plan.is_active THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '所选套餐不存在或已下架');
    END IF;
    v_eff_type := v_plan.entitlement_type;
    v_eff_tier := v_plan.plan_code;
    v_eff_days := v_plan.duration_days;
    v_eff_plan_name := v_plan.name;
    v_eff_currency := v_plan.currency;
    v_list_price := v_plan.price_cents;
    IF p_create_order AND v_channel <> 'manual_grant' AND v_eff_amount <> v_plan.price_cents THEN
      IF TRIM(COALESCE(p_note, '')) = '' THEN
        RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '实收金额与所选套餐标价不一致时，必须在备注中说明授权折扣或调价原因');
      END IF;
      v_discount_reason := LEFT(TRIM(p_note), 200);
    END IF;
  END IF;

  IF p_create_order AND v_channel = 'manual_grant' AND v_eff_amount > 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '人工赠送渠道金额必须为 0；实际收款请选择对应支付渠道并填写完整凭证号');
  END IF;

  IF p_create_order AND v_eff_amount > 0 AND NOT v_app.billing_enabled THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '该应用未开启商业化收费开关，无法录入实收付费订单');
  END IF;

  IF p_create_order AND v_eff_amount > 0 AND v_channel <> 'manual_grant' AND LENGTH(v_ext_ref) < 6 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '正金额现金实收订单必须填写完整的外部支付凭证单号（至少 6 位）');
  END IF;

  SELECT * INTO v_user FROM public.app_users WHERE id = p_user_id AND app_id = p_app_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '未找到目标用户或应用不匹配');
  END IF;

  IF p_create_order AND v_ext_ref <> '' THEN
    IF EXISTS (SELECT 1 FROM public.app_orders WHERE app_id = p_app_id AND channel = v_channel AND external_ref = v_ext_ref) THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该渠道的外部收款凭证号已入账，请勿重复录单');
    END IF;
  END IF;

  IF v_user.is_banned AND NOT p_allow_banned THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该账号已被封禁，默认禁止开通或调整会员');
  END IF;

  IF v_eff_type NOT IN ('free', 'timed', 'lifetime') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '无效的会员类型');
  END IF;

  IF v_user.membership_type = 'lifetime' AND v_eff_type <> 'lifetime' AND NOT p_force_downgrade THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该用户已是终身会员，降级需显式确认');
  END IF;

  IF v_eff_type = 'free' THEN
    v_after_tier := 'free';
    v_after_type := 'free';
    v_after_exp := NULL;
    v_eff_days := 0;
    v_is_override := TRUE;
  ELSIF v_eff_type = 'lifetime' THEN
    v_after_tier := 'lifetime';
    v_after_type := 'lifetime';
    v_after_exp := NULL;
    v_eff_days := 0;
  ELSE
    IF v_eff_days <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '限时会员必须指定大于 0 的有效天数');
    END IF;
    v_after_tier := COALESCE(NULLIF(v_eff_tier, ''), 'pro');
    IF v_after_tier IN ('free', 'lifetime') THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '限时会员不能使用保留等级 free 或 lifetime');
    END IF;
    IF v_user.membership_type = 'timed'
       AND v_user.membership_expires_at > now()
       AND v_user.membership_tier <> v_after_tier
       AND NOT p_force_downgrade THEN
      RETURN jsonb_build_object(
        'ok', false, 'status', 409,
        'error', format('目标用户当前有效档位为「%s」，跨档调整为「%s」需显式确认', v_user.membership_tier, v_after_tier)
      );
    END IF;
    IF p_force_downgrade AND (
      v_user.membership_type = 'lifetime'
      OR (v_user.membership_type = 'timed' AND v_user.membership_expires_at > now() AND v_user.membership_tier <> v_after_tier)
    ) THEN
      v_is_override := TRUE;
    END IF;
    v_after_type := 'timed';
    v_after_exp := GREATEST(now(), COALESCE(v_user.membership_expires_at, now())) + make_interval(days => v_eff_days);
  END IF;

  BEGIN
    UPDATE public.app_users
    SET membership_tier = v_after_tier, membership_type = v_after_type, membership_expires_at = v_after_exp
    WHERE id = v_user.id;

    IF p_create_order THEN
      v_is_cash := (v_eff_amount > 0 AND v_channel <> 'manual_grant');
      v_order_no := 'ORD' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || UPPER(SUBSTR(md5(gen_random_uuid()::text), 1, 6));
      INSERT INTO public.app_orders (
        order_no, app_id, user_id, user_email, plan_id, plan_code, plan_name,
        amount_cents, face_value_cents, list_price_cents, discount_reason, is_cash_receipt, currency, channel, status, is_gift,
        entitlement_days, entitlement_type, external_ref, idempotency_key, note
      ) VALUES (
        v_order_no, p_app_id, v_user.id, v_user.email, p_plan_id, v_after_tier, v_eff_plan_name,
        CASE WHEN v_is_cash THEN v_eff_amount ELSE 0 END, v_list_price, v_list_price, v_discount_reason, v_is_cash, v_eff_currency, v_channel,
        'paid', (NOT v_is_cash),
        CASE WHEN v_after_type = 'timed' THEN v_eff_days ELSE 0 END, v_after_type,
        v_ext_ref, v_scoped_idem, COALESCE(p_note, '')
      ) RETURNING id INTO v_order_id;
    END IF;

    INSERT INTO public.entitlement_ledger (
      app_id, user_id, order_id, source_type, source_id, delta_days, grant_tier, grant_type, is_override,
      before_tier, before_type, before_expires_at,
      after_tier, after_type, after_expires_at, actor, note
    ) VALUES (
      p_app_id, v_user.id, v_order_id,
      CASE
        WHEN v_after_type = 'free' THEN 'admin_reset_free'
        WHEN p_create_order THEN 'manual_order'
        WHEN v_is_override THEN 'admin_force_replace'
        ELSE 'admin_grant'
      END,
      v_order_no,
      CASE WHEN v_after_type = 'timed' THEN v_eff_days ELSE 0 END,
      v_after_tier, v_after_type, v_is_override,
      v_user.membership_tier, v_user.membership_type, v_user.membership_expires_at,
      v_after_tier, v_after_type, v_after_exp, p_actor, COALESCE(p_note, '')
    );

    INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
    VALUES (LEFT(p_actor, 160), CASE WHEN p_create_order THEN 'order.create' ELSE 'user.membership' END, p_app_id, v_user.email, format('会员 %s -> %s (%s)', v_user.membership_type, v_after_type, COALESCE(NULLIF(p_note, ''), '后台调整')));

    v_result := jsonb_build_object(
      'ok', true, 'order_no', v_order_no,
      'membership', jsonb_build_object('tier', v_after_tier, 'type', v_after_type, 'expiresAt', v_after_exp)
    );

    IF v_idem IS NOT NULL THEN
      INSERT INTO public.idempotency_keys (app_id, actor_scope, operation, idem_key, request_hash, response_json)
      VALUES (p_app_id, v_actor_scope, v_op, v_idem, v_req_hash, v_result);
    END IF;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'uq_app_orders_channel_extref' THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该渠道的外部收款凭证号已入账，请勿重复录单');
      END IF;
      RAISE;
  END;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_grant_membership_atomic(
  p_app_id TEXT,
  p_user_id UUID,
  p_tier TEXT,
  p_type TEXT,
  p_grant_days INTEGER,
  p_actor TEXT,
  p_note TEXT DEFAULT '',
  p_force_downgrade BOOLEAN DEFAULT FALSE,
  p_create_order BOOLEAN DEFAULT FALSE,
  p_amount_cents INTEGER DEFAULT 0,
  p_currency TEXT DEFAULT 'CNY',
  p_channel TEXT DEFAULT 'manual_grant',
  p_plan_name TEXT DEFAULT '人工开通会员',
  p_external_ref TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  RETURN public.rpc_admin_grant_membership_v4(
    p_app_id, p_user_id, p_tier, p_type, p_grant_days, p_actor, p_note,
    p_force_downgrade, p_create_order, p_amount_cents, p_currency, p_channel,
    p_plan_name, p_external_ref, p_idempotency_key, NULL, FALSE
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_refund_order_atomic(
  p_order_id UUID,
  p_reverse_entitlement BOOLEAN,
  p_actor TEXT,
  p_reason TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_target_user_id UUID;
  v_ord public.app_orders%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_user_found BOOLEAN := FALSE;
  v_grant public.entitlement_ledger%ROWTYPE;
  v_pre_rep RECORD;
  v_post_rep RECORD;
  v_user_eff_tier TEXT := 'free';
  v_user_eff_type TEXT := 'free';
  v_user_eff_exp TIMESTAMPTZ := NULL;
  v_cur_tier TEXT := 'free';
  v_cur_type TEXT := 'free';
  v_cur_exp TIMESTAMPTZ := NULL;
  v_changed BOOLEAN := FALSE;
  v_actual_delta INTEGER := 0;
  v_rev_status TEXT := 'not_requested';
  v_actual_reversed BOOLEAN := FALSE;
BEGIN
  SELECT user_id INTO v_target_user_id FROM public.app_orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '订单不存在');
  END IF;

  IF v_target_user_id IS NOT NULL THEN
    SELECT * INTO v_user FROM public.app_users WHERE id = v_target_user_id FOR UPDATE;
    v_user_found := FOUND;
    IF v_user_found THEN
      v_user_eff_tier := v_user.membership_tier;
      v_user_eff_type := v_user.membership_type;
      v_user_eff_exp := v_user.membership_expires_at;
      IF v_user_eff_type = 'timed' AND (v_user_eff_exp IS NULL OR v_user_eff_exp <= now()) THEN
        v_user_eff_tier := 'free';
        v_user_eff_type := 'free';
        v_user_eff_exp := NULL;
      END IF;
      v_cur_tier := v_user_eff_tier;
      v_cur_type := v_user_eff_type;
      v_cur_exp := v_user_eff_exp;
    END IF;
  END IF;

  SELECT * INTO v_ord FROM public.app_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '订单不存在');
  END IF;

  IF v_ord.status <> 'paid' THEN
    RETURN jsonb_build_object(
      'ok', false, 'status', 409,
      'error', CASE WHEN v_ord.status = 'refunded' THEN '该订单已登记退款，请勿重复操作' ELSE '仅已支付订单可登记退款' END
    );
  END IF;

  IF p_reverse_entitlement THEN
    IF NOT v_user_found THEN
      v_rev_status := 'user_missing';
      v_actual_reversed := FALSE;
    ELSE
      SELECT * INTO v_grant
      FROM public.entitlement_ledger
      WHERE user_id = v_user.id
        AND (order_id = v_ord.id OR source_id = v_ord.order_no)
        AND source_type IN ('license_redeem', 'manual_order', 'admin_force_replace')
        AND is_reversed = FALSE
      ORDER BY id DESC
      LIMIT 1
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN jsonb_build_object(
          'ok', false, 'status', 409, 'needs_manual_review', true,
          'error', '该历史订单缺少原始权益发放流水，无法安全自动扣回；请人工核对后改为仅登记退款'
        );
      END IF;

      SELECT * INTO v_pre_rep FROM public.fn_replay_user_entitlement(v_user.id);
      IF (v_pre_rep.tier IS DISTINCT FROM v_user_eff_tier)
         OR (v_pre_rep.mtype IS DISTINCT FROM v_user_eff_type)
         OR ((v_pre_rep.expires_at IS NULL) IS DISTINCT FROM (v_user_eff_exp IS NULL))
         OR (v_pre_rep.expires_at IS NOT NULL AND v_user_eff_exp IS NOT NULL AND ABS(EXTRACT(EPOCH FROM (v_pre_rep.expires_at - v_user_eff_exp))) >= 2) THEN
        RETURN jsonb_build_object(
          'ok', false, 'status', 409, 'needs_manual_review', true,
          'error', '账户当前权益与有效流水重算基准存在未解释差额，已中止自动扣回，请人工核对后处理'
        );
      END IF;

      UPDATE public.entitlement_ledger
      SET is_reversed = TRUE, reversed_at = now(), reversed_by_order_id = v_ord.id
      WHERE id = v_grant.id;

      SELECT * INTO v_post_rep FROM public.fn_replay_user_entitlement(v_user.id);
      v_cur_tier := v_post_rep.tier;
      v_cur_type := v_post_rep.mtype;
      v_cur_exp := v_post_rep.expires_at;

      v_changed := (v_user_eff_tier IS DISTINCT FROM v_cur_tier)
                OR (v_user_eff_type IS DISTINCT FROM v_cur_type)
                OR ((v_user_eff_exp IS NULL) IS DISTINCT FROM (v_cur_exp IS NULL))
                OR (v_user_eff_exp IS NOT NULL AND v_cur_exp IS NOT NULL AND ABS(EXTRACT(EPOCH FROM (v_user_eff_exp - v_cur_exp))) >= 1);

      IF v_changed THEN
        v_actual_reversed := TRUE;
        v_rev_status := 'reversed';
        IF v_user_eff_type = 'timed' AND v_cur_type = 'timed' AND v_user_eff_exp IS NOT NULL AND v_cur_exp IS NOT NULL THEN
          v_actual_delta := -GREATEST(0, ROUND(EXTRACT(EPOCH FROM (v_user_eff_exp - v_cur_exp)) / 86400.0)::INTEGER);
        ELSIF v_user_eff_type = 'timed' AND v_cur_type = 'free' AND v_user_eff_exp IS NOT NULL THEN
          v_actual_delta := -GREATEST(0, CEIL(EXTRACT(EPOCH FROM GREATEST(interval '0', v_user_eff_exp - now())) / 86400.0)::INTEGER);
        ELSE
          v_actual_delta := 0;
        END IF;

        UPDATE public.app_users
        SET membership_tier = v_cur_tier, membership_type = v_cur_type, membership_expires_at = v_cur_exp
        WHERE id = v_user.id;
      ELSE
        v_actual_reversed := FALSE;
        v_rev_status := 'no_change';
        v_actual_delta := 0;
      END IF;

      INSERT INTO public.entitlement_ledger (
        app_id, user_id, order_id, source_type, source_id, delta_days, grant_tier, grant_type,
        before_tier, before_type, before_expires_at,
        after_tier, after_type, after_expires_at, actor, note
      ) VALUES (
        v_ord.app_id, v_user.id, v_ord.id, 'refund_reversal', v_ord.order_no, v_actual_delta, v_cur_tier, v_cur_type,
        v_user.membership_tier, v_user.membership_type, v_user.membership_expires_at,
        v_cur_tier, v_cur_type, v_cur_exp, p_actor,
        format('线下退款按源重算 [%s] (%s)', v_rev_status, COALESCE(NULLIF(p_reason, ''), v_ord.order_no))
      );
    END IF;
  END IF;

  UPDATE public.app_orders
  SET status = 'refunded',
      refunded_at = now(),
      requested_reverse = p_reverse_entitlement,
      reversed_entitlement = v_actual_reversed,
      reversal_status = v_rev_status,
      note = CASE WHEN COALESCE(p_reason, '') <> '' THEN TRIM(BOTH ' | ' FROM COALESCE(note, '') || ' | 退款原因: ' || p_reason) ELSE note END
  WHERE id = v_ord.id;

  INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
  VALUES (
    LEFT(p_actor, 160), 'order.refund', v_ord.app_id, v_ord.order_no,
    format('登记线下退款 [申请扣回:%s 实际结果:%s] %s', p_reverse_entitlement, v_rev_status, COALESCE(p_reason, ''))
  );

  RETURN jsonb_build_object(
    'ok', true,
    'order_no', v_ord.order_no,
    'requested_reverse', p_reverse_entitlement,
    'reversed_entitlement', v_actual_reversed,
    'reversal_status', v_rev_status,
    'actual_delta_days', v_actual_delta,
    'after', CASE WHEN v_user_found THEN jsonb_build_object('tier', v_cur_tier, 'type', v_cur_type, 'expiresAt', v_cur_exp) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_financial_summary(
  p_app_id TEXT DEFAULT 'all',
  p_days INTEGER DEFAULT 14
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_app TEXT := LOWER(TRIM(COALESCE(p_app_id, 'all')));
  v_days INTEGER := GREATEST(1, LEAST(90, COALESCE(p_days, 14)));
  v_rev_by_cur JSONB;
  v_daily JSONB;
  v_total_orders BIGINT;
  v_paid_cash_orders BIGINT;
  v_refunded_orders BIGINT;
BEGIN
  SELECT
    count(*),
    count(*) FILTER (WHERE status = 'paid' AND is_cash_receipt = TRUE AND is_gift = FALSE AND amount_cents > 0),
    count(*) FILTER (WHERE status = 'refunded')
  INTO v_total_orders, v_paid_cash_orders, v_refunded_orders
  FROM public.app_orders
  WHERE v_app = 'all' OR app_id = v_app;

  SELECT COALESCE(jsonb_object_agg(cur, total_cents), '{}'::jsonb)
  INTO v_rev_by_cur
  FROM (
    SELECT UPPER(COALESCE(NULLIF(currency, ''), 'CNY')) AS cur, SUM(amount_cents)::BIGINT AS total_cents
    FROM public.app_orders
    WHERE (v_app = 'all' OR app_id = v_app)
      AND status = 'paid'
      AND is_cash_receipt = TRUE
      AND is_gift = FALSE
      AND amount_cents > 0
    GROUP BY 1
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', day_str, 'currency', cur, 'amount_cents', total_cents)), '[]'::jsonb)
  INTO v_daily
  FROM (
    SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day_str,
           UPPER(COALESCE(NULLIF(currency, ''), 'CNY')) AS cur,
           SUM(amount_cents)::BIGINT AS total_cents
    FROM public.app_orders
    WHERE (v_app = 'all' OR app_id = v_app)
      AND status = 'paid'
      AND is_cash_receipt = TRUE
      AND is_gift = FALSE
      AND amount_cents > 0
      AND created_at >= now() - make_interval(days => v_days)
    GROUP BY 1, 2
    ORDER BY 1 ASC
  ) d;

  RETURN jsonb_build_object(
    'ok', true,
    'revenue_by_currency', v_rev_by_cur,
    'total_orders_count', v_total_orders,
    'paid_cash_orders_count', v_paid_cash_orders,
    'refunded_orders_count', v_refunded_orders,
    'daily_revenue', v_daily
  );
END;
$$;

REVOKE ALL ON FUNCTION public.trg_restrict_app_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_restrict_user_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_replay_user_entitlement(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_check_rate_limit(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_reserve_otp_quota(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_issue_otp_challenge(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_verify_and_consume_otp(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_register_with_otp_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_login_with_otp_atomic(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_reset_password_with_otp_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_revoke_all_sessions(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_change_password(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_update_user_security(UUID, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_create_user_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_redeem_license_atomic(TEXT, UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_grant_membership_v4(TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_grant_membership_atomic(TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_refund_order_atomic(UUID, BOOLEAN, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_financial_summary(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fn_replay_user_entitlement(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_check_rate_limit(TEXT, TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_reserve_otp_quota(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_issue_otp_challenge(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_verify_and_consume_otp(TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_register_with_otp_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_login_with_otp_atomic(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_reset_password_with_otp_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_revoke_all_sessions(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_change_password(TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_update_user_security(UUID, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_create_user_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_redeem_license_atomic(TEXT, UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_grant_membership_v4(TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_grant_membership_atomic(TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_refund_order_atomic(UUID, BOOLEAN, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_financial_summary(TEXT, INTEGER) TO service_role;

CREATE TABLE IF NOT EXISTS public.app_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id TEXT NOT NULL REFERENCES public.app_configs(app_id) ON DELETE RESTRICT,
  user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  user_email TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'bug' CHECK (category IN ('bug', 'feature', 'compat', 'other')),
  content TEXT NOT NULL CHECK (char_length(TRIM(BOTH FROM content)) >= 5 AND char_length(content) <= 2000),
  contact TEXT NOT NULL DEFAULT '' CHECK (char_length(contact) <= 160),
  app_version TEXT NOT NULL DEFAULT '' CHECK (char_length(app_version) <= 32),
  platform TEXT NOT NULL DEFAULT '' CHECK (char_length(platform) <= 32),
  diagnostics JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'ignored')),
  admin_reply TEXT NOT NULL DEFAULT '' CHECK (char_length(admin_reply) <= 1000),
  remote_ip TEXT NOT NULL DEFAULT '' CHECK (char_length(remote_ip) <= 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hub_alert_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_key TEXT NOT NULL UNIQUE,
  alert_type TEXT NOT NULL CHECK (char_length(alert_type) >= 1 AND char_length(alert_type) <= 64),
  detail TEXT NOT NULL DEFAULT '' CHECK (char_length(detail) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_feedback_app_status_created ON public.app_feedback (app_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_feedback_created ON public.app_feedback (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hub_alert_logs_created ON public.hub_alert_logs (created_at DESC);

ALTER TABLE public.app_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hub_alert_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_feedback FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hub_alert_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_feedback TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hub_alert_logs TO service_role;
