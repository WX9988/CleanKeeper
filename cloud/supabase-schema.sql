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

CREATE OR REPLACE FUNCTION public.rpc_check_rate_limit(
  p_scope TEXT,
  p_bucket_key TEXT,
  p_window_sec INTEGER,
  p_max_hits INTEGER
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  DELETE FROM public.rate_limit_events WHERE created_at < now() - interval '24 hours';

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
SET search_path = public
AS $$
DECLARE
  v_last TIMESTAMPTZ;
  v_hour_count INTEGER;
  v_ip_count INTEGER;
  v_elapsed INTEGER;
  v_log_id BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_q:' || p_app_id || ':' || p_email));

  SELECT created_at INTO v_last
  FROM public.otp_send_logs
  WHERE app_id = p_app_id AND email = p_email AND status IN ('reserved', 'sent')
  ORDER BY created_at DESC LIMIT 1;

  IF v_last IS NOT NULL THEN
    v_elapsed := FLOOR(EXTRACT(EPOCH FROM (now() - v_last)))::INTEGER;
    IF v_elapsed < GREATEST(15, p_cooldown_sec) THEN
      RETURN jsonb_build_object('ok', false, 'status', 429, 'retry_after', GREATEST(15, p_cooldown_sec) - v_elapsed, 'error', format('发送过于频繁，请 %s 秒后再试', GREATEST(15, p_cooldown_sec) - v_elapsed));
    END IF;
  END IF;

  SELECT count(*) INTO v_hour_count
  FROM public.otp_send_logs
  WHERE app_id = p_app_id AND email = p_email AND status IN ('reserved', 'sent') AND created_at >= now() - interval '1 hour';

  IF v_hour_count >= GREATEST(1, p_hourly_limit) THEN
    RETURN jsonb_build_object('ok', false, 'status', 429, 'error', format('该邮箱每小时最多发送 %s 次验证码，请稍后再试', GREATEST(1, p_hourly_limit)));
  END IF;

  IF COALESCE(p_remote_ip, '') <> '' THEN
    SELECT count(*) INTO v_ip_count
    FROM public.otp_send_logs
    WHERE remote_ip = p_remote_ip AND status IN ('reserved', 'sent') AND created_at >= now() - interval '1 hour';
    IF v_ip_count >= GREATEST(5, p_ip_hourly_limit) THEN
      RETURN jsonb_build_object('ok', false, 'status', 429, 'error', '当前网络请求验证码过于频繁，请稍后再试');
    END IF;
  END IF;

  INSERT INTO public.otp_send_logs (app_id, email, purpose, remote_ip, status)
  VALUES (p_app_id, p_email, p_purpose, COALESCE(p_remote_ip, ''), 'reserved')
  RETURNING id INTO v_log_id;

  RETURN jsonb_build_object('ok', true, 'log_id', v_log_id);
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
SET search_path = public, extensions
AS $$
DECLARE
  v_otp public.app_otps%ROWTYPE;
  v_expected TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_v:' || p_app_id || ':' || p_email || ':' || p_purpose));

  SELECT * INTO v_otp
  FROM public.app_otps
  WHERE app_id = p_app_id AND email = p_email AND purpose = p_purpose AND consumed_at IS NULL
  ORDER BY created_at DESC LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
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

  UPDATE public.app_otps SET consumed_at = now() WHERE id = v_otp.id AND consumed_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '验证码已被使用');
  END IF;

  RETURN jsonb_build_object('ok', true, 'otp_id', v_otp.id);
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
SET search_path = public
AS $$
DECLARE
  v_code TEXT := UPPER(TRIM(COALESCE(p_code, '')));
  v_idem TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
  v_existing_order public.app_orders%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_key public.app_license_keys%ROWTYPE;
  v_after_tier TEXT;
  v_after_type TEXT;
  v_after_exp TIMESTAMPTZ;
  v_base TIMESTAMPTZ;
  v_order_no TEXT;
  v_cash_cents INTEGER;
BEGIN
  IF v_idem IS NOT NULL AND NOT p_dry_run THEN
    SELECT * INTO v_existing_order
    FROM public.app_orders
    WHERE app_id = p_app_id AND idempotency_key = v_idem
    LIMIT 1;
    IF FOUND THEN
      SELECT * INTO v_user FROM public.app_users WHERE id = p_user_id AND app_id = p_app_id;
      RETURN jsonb_build_object(
        'ok', true, 'idempotent', true, 'order_no', v_existing_order.order_no,
        'message', format('已兑换「%s」', v_existing_order.plan_name),
        'membership', jsonb_build_object('tier', v_user.membership_tier, 'type', v_user.membership_type, 'active', v_user.membership_type = 'lifetime' OR (v_user.membership_type = 'timed' AND v_user.membership_expires_at > now()), 'expiresAt', v_user.membership_expires_at)
      );
    END IF;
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

  IF v_key.plan_code = 'free' OR (v_key.entitlement_type = 'timed' AND v_key.duration_days <= 0) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '该卡密配置异常，请联系管理员');
  END IF;

  IF v_user.membership_type = 'lifetime' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '你已是终身会员，无需再兑换卡密（卡密未被消耗）');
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

  v_cash_cents := CASE WHEN v_key.is_gift THEN 0 ELSE COALESCE(v_key.price_cents, 0) END;

  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'ok', true, 'dry_run', true,
      'code', v_key.code, 'plan_name', v_key.plan_name, 'is_gift', v_key.is_gift,
      'cash_revenue_cents', v_cash_cents, 'duration_days', v_key.duration_days,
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
    order_no, app_id, user_id, user_email, plan_code, plan_name,
    amount_cents, currency, channel, status, license_code, license_key_id,
    is_gift, entitlement_days, entitlement_type, idempotency_key, note
  ) VALUES (
    v_order_no, p_app_id, v_user.id, v_user.email, v_key.plan_code, v_key.plan_name,
    v_cash_cents, COALESCE(v_key.currency, 'CNY'), CASE WHEN v_key.is_gift THEN 'gift_key' ELSE 'license_key' END,
    'paid', v_key.code, v_key.id, v_key.is_gift, v_key.duration_days, v_key.entitlement_type,
    v_idem, COALESCE(NULLIF(v_key.batch_note, ''), CASE WHEN v_key.is_gift THEN '赠卡兑换（零现金实收）' ELSE '卡密兑换' END)
  );

  INSERT INTO public.entitlement_ledger (
    app_id, user_id, source_type, source_id, delta_days,
    before_tier, before_type, before_expires_at,
    after_tier, after_type, after_expires_at, actor, note
  ) VALUES (
    p_app_id, v_user.id, 'license_redeem', v_order_no, v_key.duration_days,
    v_user.membership_tier, v_user.membership_type, v_user.membership_expires_at,
    v_after_tier, v_after_type, v_after_exp, p_actor, format('兑换卡密 %s (%s)', v_key.code, v_key.plan_name)
  );

  RETURN jsonb_build_object(
    'ok', true, 'order_no', v_order_no,
    'message', format('兑换成功！已开通「%s」', v_key.plan_name),
    'membership', jsonb_build_object('tier', v_after_tier, 'type', v_after_type, 'active', true, 'expiresAt', v_after_exp)
  );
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
SET search_path = public
AS $$
DECLARE
  v_user public.app_users%ROWTYPE;
  v_idem TEXT := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
  v_existing_order public.app_orders%ROWTYPE;
  v_after_tier TEXT;
  v_after_type TEXT;
  v_after_exp TIMESTAMPTZ;
  v_order_no TEXT := '';
BEGIN
  IF p_create_order AND v_idem IS NOT NULL THEN
    SELECT * INTO v_existing_order FROM public.app_orders WHERE app_id = p_app_id AND idempotency_key = v_idem LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'idempotent', true, 'order_no', v_existing_order.order_no);
    END IF;
  END IF;

  SELECT * INTO v_user FROM public.app_users WHERE id = p_user_id AND app_id = p_app_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '未找到目标用户或应用不匹配');
  END IF;

  IF p_type NOT IN ('free', 'timed', 'lifetime') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '无效的会员类型');
  END IF;

  IF v_user.membership_type = 'lifetime' AND p_type <> 'lifetime' AND NOT p_force_downgrade THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该用户已是终身会员，降级需显式确认');
  END IF;

  IF p_type = 'free' THEN
    v_after_tier := 'free';
    v_after_type := 'free';
    v_after_exp := NULL;
  ELSIF p_type = 'lifetime' THEN
    v_after_tier := 'lifetime';
    v_after_type := 'lifetime';
    v_after_exp := NULL;
  ELSE
    IF COALESCE(p_grant_days, 0) <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '限时会员必须指定大于 0 的有效天数');
    END IF;
    v_after_tier := COALESCE(NULLIF(TRIM(p_tier), ''), 'pro');
    IF v_after_tier = 'free' THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', '限时会员不能使用保留等级 free');
    END IF;
    v_after_type := 'timed';
    v_after_exp := GREATEST(now(), COALESCE(v_user.membership_expires_at, now())) + make_interval(days => p_grant_days);
  END IF;

  UPDATE public.app_users
  SET membership_tier = v_after_tier, membership_type = v_after_type, membership_expires_at = v_after_exp
  WHERE id = v_user.id;

  IF p_create_order THEN
    v_order_no := 'ORD' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS') || UPPER(SUBSTR(md5(gen_random_uuid()::text), 1, 6));
    INSERT INTO public.app_orders (
      order_no, app_id, user_id, user_email, plan_code, plan_name,
      amount_cents, currency, channel, status, is_gift,
      entitlement_days, entitlement_type, external_ref, idempotency_key, note
    ) VALUES (
      v_order_no, p_app_id, v_user.id, v_user.email, v_after_tier, COALESCE(NULLIF(p_plan_name, ''), '人工开通会员'),
      GREATEST(0, COALESCE(p_amount_cents, 0)), COALESCE(NULLIF(p_currency, ''), 'CNY'), COALESCE(NULLIF(p_channel, ''), 'manual_grant'),
      'paid', (COALESCE(p_amount_cents, 0) = 0),
      CASE WHEN v_after_type = 'timed' THEN p_grant_days ELSE 0 END, v_after_type,
      COALESCE(p_external_ref, ''), v_idem, COALESCE(p_note, '')
    );
  END IF;

  INSERT INTO public.entitlement_ledger (
    app_id, user_id, source_type, source_id, delta_days,
    before_tier, before_type, before_expires_at,
    after_tier, after_type, after_expires_at, actor, note
  ) VALUES (
    p_app_id, v_user.id, CASE WHEN p_create_order THEN 'manual_order' ELSE 'admin_grant' END, v_order_no,
    CASE WHEN v_after_type = 'timed' THEN p_grant_days ELSE 0 END,
    v_user.membership_tier, v_user.membership_type, v_user.membership_expires_at,
    v_after_tier, v_after_type, v_after_exp, p_actor, COALESCE(p_note, '')
  );

  INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
  VALUES (p_actor, CASE WHEN p_create_order THEN 'order.create' ELSE 'user.membership' END, p_app_id, v_user.email, format('会员 %s -> %s (%s)', v_user.membership_type, v_after_type, COALESCE(p_note, '后台调整')));

  RETURN jsonb_build_object(
    'ok', true, 'order_no', v_order_no,
    'membership', jsonb_build_object('tier', v_after_tier, 'type', v_after_type, 'expiresAt', v_after_exp)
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
SET search_path = public
AS $$
DECLARE
  v_ord public.app_orders%ROWTYPE;
  v_user public.app_users%ROWTYPE;
  v_after_tier TEXT;
  v_after_type TEXT;
  v_after_exp TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_ord FROM public.app_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', '订单不存在');
  END IF;
  IF v_ord.status = 'refunded' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', '该订单已登记退款，请勿重复操作');
  END IF;

  UPDATE public.app_orders
  SET status = 'refunded', refunded_at = now(), reversed_entitlement = p_reverse_entitlement,
      note = CASE WHEN COALESCE(p_reason, '') <> '' THEN TRIM(BOTH ' | ' FROM COALESCE(note, '') || ' | 退款原因: ' || p_reason) ELSE note END
  WHERE id = v_ord.id;

  IF p_reverse_entitlement AND v_ord.user_id IS NOT NULL THEN
    SELECT * INTO v_user FROM public.app_users WHERE id = v_ord.user_id FOR UPDATE;
    IF FOUND THEN
      v_after_tier := v_user.membership_tier;
      v_after_type := v_user.membership_type;
      v_after_exp := v_user.membership_expires_at;

      IF v_ord.entitlement_type = 'lifetime' AND v_user.membership_type = 'lifetime' THEN
        v_after_tier := 'free';
        v_after_type := 'free';
        v_after_exp := NULL;
      ELSIF v_ord.entitlement_type = 'timed' AND v_ord.entitlement_days > 0 AND v_user.membership_type = 'timed' AND v_user.membership_expires_at IS NOT NULL THEN
        v_after_exp := v_user.membership_expires_at - make_interval(days => v_ord.entitlement_days);
        IF v_after_exp <= now() THEN
          v_after_tier := 'free';
          v_after_type := 'free';
          v_after_exp := NULL;
        END IF;
      END IF;

      UPDATE public.app_users
      SET membership_tier = v_after_tier, membership_type = v_after_type, membership_expires_at = v_after_exp
      WHERE id = v_user.id;

      INSERT INTO public.entitlement_ledger (
        app_id, user_id, source_type, source_id, delta_days,
        before_tier, before_type, before_expires_at,
        after_tier, after_type, after_expires_at, actor, note
      ) VALUES (
        v_ord.app_id, v_user.id, 'refund_reversal', v_ord.order_no, -COALESCE(v_ord.entitlement_days, 0),
        v_user.membership_tier, v_user.membership_type, v_user.membership_expires_at,
        v_after_tier, v_after_type, v_after_exp, p_actor, format('线下退款冲正 (%s)', COALESCE(NULLIF(p_reason, ''), v_ord.order_no))
      );
    END IF;
  END IF;

  INSERT INTO public.admin_audit_logs (admin_email, action, target_app_id, target_ref, detail)
  VALUES (p_actor, 'order.refund', v_ord.app_id, v_ord.order_no, format('登记线下退款%s %s', CASE WHEN p_reverse_entitlement THEN '并扣回权益' ELSE '（保留权益）' END, COALESCE(p_reason, '')));

  RETURN jsonb_build_object('ok', true, 'order_no', v_ord.order_no, 'reversed_entitlement', p_reverse_entitlement);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_check_rate_limit(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_reserve_otp_quota(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_verify_and_consume_otp(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_redeem_license_atomic(TEXT, UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_grant_membership_atomic(TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_admin_refund_order_atomic(UUID, BOOLEAN, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_check_rate_limit(TEXT, TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_reserve_otp_quota(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_verify_and_consume_otp(TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_redeem_license_atomic(TEXT, UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_grant_membership_atomic(TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, BOOLEAN, BOOLEAN, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_admin_refund_order_atomic(UUID, BOOLEAN, TEXT, TEXT) TO service_role;
