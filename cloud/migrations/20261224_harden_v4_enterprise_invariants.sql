-- Minimum prerequisite: 20261223_harden_sessions_atomic_billing_and_security.sql (c90a8bc)
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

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

CREATE INDEX IF NOT EXISTS idx_admin_sessions_exp ON public.admin_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created ON public.idempotency_keys (created_at);

ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_sessions FROM anon, authenticated;
REVOKE ALL ON TABLE public.idempotency_keys FROM anon, authenticated;

ALTER TABLE public.hub_settings
  ADD COLUMN IF NOT EXISTS proxy_secret TEXT NOT NULL DEFAULT '';

ALTER TABLE public.app_configs
  ADD COLUMN IF NOT EXISTS login_subject TEXT NOT NULL DEFAULT '[{{APP_NAME}}] 邮箱登录安全验证',
  ADD COLUMN IF NOT EXISTS login_html TEXT NOT NULL DEFAULT '';

ALTER TABLE public.app_otps ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_app_otps_lookup ON public.app_otps (app_id, email, purpose, created_at DESC, id DESC);

UPDATE public.app_users
SET membership_expires_at = NULL
WHERE membership_type = 'free' AND membership_tier = 'free' AND membership_expires_at IS NOT NULL;

ALTER TABLE public.app_users DROP CONSTRAINT IF EXISTS chk_app_users_membership_v4;
ALTER TABLE public.app_users ADD CONSTRAINT chk_app_users_membership_v4 CHECK (
  (membership_type = 'free' AND membership_tier = 'free' AND membership_expires_at IS NULL)
  OR (membership_type = 'lifetime' AND membership_tier <> 'free' AND membership_expires_at IS NULL)
  OR (membership_type = 'timed' AND membership_tier NOT IN ('free', 'lifetime') AND membership_expires_at IS NOT NULL)
);

ALTER TABLE public.app_plans DROP CONSTRAINT IF EXISTS chk_app_plans_v4;
ALTER TABLE public.app_plans ADD CONSTRAINT chk_app_plans_v4 CHECK (
  entitlement_type <> 'timed' OR plan_code <> 'lifetime'
);

ALTER TABLE public.app_license_keys
  ADD COLUMN IF NOT EXISTS plan_id UUID REFERENCES public.app_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS book_revenue_on_redeem BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS sale_ref TEXT NOT NULL DEFAULT '';

ALTER TABLE public.app_license_keys DROP CONSTRAINT IF EXISTS chk_app_license_keys_v4;
ALTER TABLE public.app_license_keys ADD CONSTRAINT chk_app_license_keys_v4 CHECK (
  entitlement_type <> 'timed' OR plan_code <> 'lifetime'
);

ALTER TABLE public.app_orders
  ADD COLUMN IF NOT EXISTS plan_id UUID REFERENCES public.app_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS face_value_cents INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS list_price_cents INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_cash_receipt BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS requested_reverse BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reversal_status TEXT NOT NULL DEFAULT '';

UPDATE public.app_orders SET face_value_cents = amount_cents WHERE face_value_cents = 0 AND amount_cents > 0;
UPDATE public.app_orders SET list_price_cents = face_value_cents WHERE list_price_cents = 0 AND face_value_cents > 0;
UPDATE public.app_orders SET is_cash_receipt = TRUE
WHERE channel IN ('wechat', 'alipay', 'stripe') AND is_gift = FALSE AND amount_cents > 0 AND is_cash_receipt = FALSE;

ALTER TABLE public.app_orders DROP CONSTRAINT IF EXISTS chk_app_orders_status;
ALTER TABLE public.app_orders ADD CONSTRAINT chk_app_orders_status CHECK (
  status IN ('paid', 'refunded', 'pending', 'cancelled')
);

DROP INDEX IF EXISTS public.uq_app_orders_app_idempotency;

CREATE UNIQUE INDEX IF NOT EXISTS uq_app_orders_user_idempotency
  ON public.app_orders (app_id, user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL AND user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_orders_channel_extref
  ON public.app_orders (app_id, channel, external_ref)
  WHERE external_ref <> '';

ALTER TABLE public.entitlement_ledger
  ADD COLUMN IF NOT EXISTS order_id UUID REFERENCES public.app_orders(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS grant_tier TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS grant_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_override BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversed_by_order_id UUID;

DO $$
DECLARE
  v_spec RECORD;
  v_con RECORD;
  v_has_restrict BOOLEAN;
BEGIN
  FOR v_spec IN
    SELECT * FROM (VALUES
      ('app_users', 'app_id', 'app_configs', 'app_id'),
      ('user_sessions', 'app_id', 'app_configs', 'app_id'),
      ('app_otps', 'app_id', 'app_configs', 'app_id'),
      ('app_telemetry', 'app_id', 'app_configs', 'app_id'),
      ('app_plans', 'app_id', 'app_configs', 'app_id'),
      ('app_license_keys', 'app_id', 'app_configs', 'app_id'),
      ('app_orders', 'app_id', 'app_configs', 'app_id'),
      ('app_orders', 'user_id', 'app_users', 'id'),
      ('entitlement_ledger', 'user_id', 'app_users', 'id'),
      ('entitlement_ledger', 'order_id', 'app_orders', 'id')
    ) AS t(tbl, col, ref_tbl, ref_col)
  LOOP
    v_has_restrict := FALSE;
    FOR v_con IN
      SELECT c.conname, c.confdeltype
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f'
        AND c.conrelid = ('public.' || v_spec.tbl)::regclass
        AND array_length(c.conkey, 1) = 1
        AND a.attname = v_spec.col
    LOOP
      IF v_con.confdeltype = 'r' THEN
        v_has_restrict := TRUE;
      ELSE
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', v_spec.tbl, v_con.conname);
      END IF;
    END LOOP;
    IF NOT v_has_restrict THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(%I) ON DELETE RESTRICT',
        v_spec.tbl, v_spec.tbl || '_' || v_spec.col || '_fkey', v_spec.col, v_spec.ref_tbl, v_spec.ref_col
      );
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_order ON public.entitlement_ledger (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_replay ON public.entitlement_ledger (user_id, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_rate_limit_created_at ON public.rate_limit_events (created_at);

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

UPDATE public.entitlement_ledger l
SET order_id = o.id
FROM public.app_orders o
WHERE l.order_id IS NULL
  AND l.source_id = o.order_no
  AND l.app_id = o.app_id;

UPDATE public.entitlement_ledger
SET grant_type = after_type,
    grant_tier = after_tier
WHERE (grant_type = '' OR grant_tier = '')
  AND source_type IN ('license_redeem', 'manual_order', 'admin_grant', 'user_create_grant', 'admin_reset_free', 'admin_force_replace', 'legacy_opening_balance');

UPDATE public.entitlement_ledger
SET is_override = TRUE
WHERE is_override = FALSE
  AND source_type IN ('admin_grant', 'manual_order', 'admin_force_replace')
  AND (
    (before_type = 'lifetime' AND after_type = 'timed')
    OR (before_type = 'timed' AND after_type = 'timed' AND before_expires_at IS NOT NULL AND before_expires_at > created_at AND before_tier <> after_tier)
  );

UPDATE public.entitlement_ledger g
SET is_reversed = TRUE,
    reversed_at = COALESCE(r.created_at, o.refunded_at, now()),
    reversed_by_order_id = o.id
FROM public.app_orders o
JOIN public.entitlement_ledger r
  ON r.user_id = o.user_id
 AND r.source_type = 'refund_reversal'
 AND (r.order_id = o.id OR r.source_id = o.order_no)
WHERE g.user_id = o.user_id
  AND (g.order_id = o.id OR g.source_id = o.order_no)
  AND g.source_type IN ('license_redeem', 'manual_order', 'admin_force_replace')
  AND g.is_reversed = FALSE
  AND o.status = 'refunded'
  AND (
    r.before_tier IS DISTINCT FROM r.after_tier
    OR r.before_type IS DISTINCT FROM r.after_type
    OR r.before_expires_at IS DISTINCT FROM r.after_expires_at
  );

UPDATE public.app_orders o
SET requested_reverse = CASE
      WHEN EXISTS (
        SELECT 1 FROM public.entitlement_ledger r
        WHERE r.user_id = o.user_id AND r.source_type = 'refund_reversal' AND (r.order_id = o.id OR r.source_id = o.order_no)
      ) OR o.reversed_entitlement THEN TRUE
      ELSE FALSE
    END,
    reversed_entitlement = EXISTS (
      SELECT 1 FROM public.entitlement_ledger r
      WHERE r.user_id = o.user_id AND r.source_type = 'refund_reversal' AND (r.order_id = o.id OR r.source_id = o.order_no)
        AND (r.before_tier IS DISTINCT FROM r.after_tier OR r.before_type IS DISTINCT FROM r.after_type OR r.before_expires_at IS DISTINCT FROM r.after_expires_at)
    ),
    reversal_status = CASE
      WHEN EXISTS (
        SELECT 1 FROM public.entitlement_ledger r
        WHERE r.user_id = o.user_id AND r.source_type = 'refund_reversal' AND (r.order_id = o.id OR r.source_id = o.order_no)
          AND (r.before_tier IS DISTINCT FROM r.after_tier OR r.before_type IS DISTINCT FROM r.after_type OR r.before_expires_at IS DISTINCT FROM r.after_expires_at)
      ) THEN 'reversed'
      WHEN o.reversed_entitlement THEN 'no_change'
      ELSE 'not_requested'
    END
WHERE o.status = 'refunded' AND o.reversal_status = '';

INSERT INTO public.entitlement_ledger (
  app_id, user_id, source_type, source_id, delta_days, grant_tier, grant_type, is_override,
  before_tier, before_type, before_expires_at,
  after_tier, after_type, after_expires_at, actor, note, created_at
)
SELECT
  u.app_id, u.id, 'legacy_opening_balance', '',
  CASE WHEN u.membership_type = 'timed' THEN GREATEST(1, CEIL(EXTRACT(EPOCH FROM (u.membership_expires_at - now())) / 86400.0)::INTEGER) ELSE 0 END,
  u.membership_tier, u.membership_type, TRUE,
  'free', 'free', NULL,
  u.membership_tier, u.membership_type, u.membership_expires_at,
  'system:v4_migration', '升级迁移建立的期初存量权益基准', COALESCE(u.created_at, now())
FROM public.app_users u
WHERE (
    u.membership_type = 'lifetime'
    OR (u.membership_type = 'timed' AND u.membership_expires_at IS NOT NULL AND u.membership_expires_at > now())
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.entitlement_ledger l
    WHERE l.user_id = u.id
      AND l.is_reversed = FALSE
      AND l.source_type IN (
        'legacy_opening_balance', 'license_redeem', 'manual_order',
        'admin_grant', 'user_create_grant', 'admin_reset_free', 'admin_force_replace'
      )
  );

INSERT INTO public.idempotency_keys (app_id, actor_scope, operation, idem_key, request_hash, response_json, created_at)
SELECT
  o.app_id,
  'admin:' || LOWER(TRIM(g.actor)),
  'admin_order',
  o.idempotency_key,
  encode(extensions.digest(
    o.app_id || '|' || o.user_id::text || '|' || LOWER(TRIM(o.entitlement_type)) || '|' ||
    CASE
      WHEN LOWER(TRIM(o.entitlement_type)) = 'free' THEN 'free'
      WHEN LOWER(TRIM(o.entitlement_type)) = 'lifetime' THEN 'lifetime'
      ELSE COALESCE(NULLIF(LOWER(TRIM(o.plan_code)), ''), 'pro')
    END || '|' ||
    CASE WHEN LOWER(TRIM(o.entitlement_type)) = 'timed' THEN COALESCE(o.entitlement_days, 0)::text ELSE '0' END || '|' ||
    'true|' || GREATEST(0, COALESCE(o.amount_cents, 0))::text || '|' ||
    UPPER(COALESCE(NULLIF(TRIM(o.currency), ''), 'CNY')) || '|' ||
    COALESCE(NULLIF(TRIM(o.channel), ''), 'manual_grant') || '|' ||
    COALESCE(NULLIF(TRIM(o.plan_name), ''), '人工开通会员') || '|' ||
    TRIM(COALESCE(o.external_ref, '')) || '|' ||
    COALESCE(o.plan_id::text, '') || '|' ||
    COALESCE(g.is_override, FALSE)::text || '|false',
    'sha256'
  ), 'hex'),
  jsonb_build_object(
    'ok', true, 'order_no', o.order_no,
    'membership', jsonb_build_object('tier', g.after_tier, 'type', g.after_type, 'expiresAt', g.after_expires_at)
  ),
  o.created_at
FROM public.app_orders o
JOIN public.entitlement_ledger g
  ON g.user_id = o.user_id
 AND (g.order_id = o.id OR g.source_id = o.order_no)
 AND g.source_type = 'manual_order'
WHERE o.user_id IS NOT NULL
  AND o.idempotency_key IS NOT NULL
  AND TRIM(o.idempotency_key) <> ''
  AND o.idempotency_key NOT LIKE 'admin:%'
  AND o.idempotency_key NOT LIKE 'user:%'
  AND o.idempotency_key NOT LIKE 'actor:%'
  AND TRIM(COALESCE(g.actor, '')) <> ''
ON CONFLICT (app_id, actor_scope, operation, idem_key) DO NOTHING;

INSERT INTO public.idempotency_keys (app_id, actor_scope, operation, idem_key, request_hash, response_json, created_at)
SELECT
  o.app_id,
  CASE WHEN COALESCE(NULLIF(TRIM(g.actor), ''), 'self') = 'self' THEN 'user:' || o.user_id::text ELSE 'actor:' || LOWER(TRIM(g.actor)) END,
  'redeem',
  o.idempotency_key,
  encode(extensions.digest(o.app_id || '|' || o.user_id::text || '|' || UPPER(TRIM(k.code)), 'sha256'), 'hex'),
  jsonb_build_object(
    'ok', true, 'order_no', o.order_no,
    'message', format('兑换成功！已开通「%s」', o.plan_name),
    'membership', jsonb_build_object('tier', g.after_tier, 'type', g.after_type, 'active', true, 'expiresAt', g.after_expires_at)
  ),
  o.created_at
FROM public.app_orders o
JOIN public.entitlement_ledger g
  ON g.user_id = o.user_id
 AND (g.order_id = o.id OR g.source_id = o.order_no)
 AND g.source_type = 'license_redeem'
JOIN public.app_license_keys k
  ON k.id = o.license_key_id
WHERE o.user_id IS NOT NULL
  AND o.idempotency_key IS NOT NULL
  AND TRIM(o.idempotency_key) <> ''
  AND o.idempotency_key NOT LIKE 'admin:%'
  AND o.idempotency_key NOT LIKE 'user:%'
  AND o.idempotency_key NOT LIKE 'actor:%'
ON CONFLICT (app_id, actor_scope, operation, idem_key) DO NOTHING;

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
