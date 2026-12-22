create extension if not exists pgcrypto;

create table if not exists public.admin_emails (
  email text primary key,
  created_at timestamptz not null default now()
);

create table if not exists public.app_configs (
  app_id text primary key,
  app_name text not null,
  brand_subtitle text not null default '',
  sender_name text not null default '',
  sender_email text not null default '',
  resend_api_key text not null default '',
  signup_subject text not null default '',
  signup_html text not null default '',
  reset_subject text not null default '',
  reset_html text not null default '',
  otp_cooldown_sec int not null default 60,
  otp_hourly_limit int not null default 5,
  turnstile_enabled boolean not null default true,
  allow_disposable_email boolean not null default false,
  latest_version text not null default '1.0.0',
  win_download_url text not null default '',
  mac_download_url text not null default '',
  release_notes text not null default '',
  community_title text not null default '高质量 AI 资源交流社群',
  community_slogan text not null default '一起迈向无限可能的 AI 时代',
  community_qr_url text not null default '',
  announcement_enabled boolean not null default false,
  announcement_title text not null default '',
  announcement_body text not null default '',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  app_id text not null references public.app_configs(app_id) on delete cascade,
  email text not null,
  display_name text not null default '',
  avatar_id text not null default 'dario',
  password_salt text not null,
  password_hash text not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz not null default now(),
  unique (app_id, email)
);

create table if not exists public.app_otps (
  id bigserial primary key,
  app_id text not null references public.app_configs(app_id) on delete cascade,
  email text not null,
  purpose text not null check (purpose in ('signup', 'reset')),
  code_salt text not null,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.app_telemetry (
  id bigserial primary key,
  app_id text not null references public.app_configs(app_id) on delete cascade,
  install_id text not null,
  event_name text not null check (event_name in ('app_open', 'signup', 'login')),
  platform text not null default 'unknown',
  app_version text not null default '1.0.0',
  user_email text,
  created_at timestamptz not null default now()
);

create index if not exists idx_app_users_app_created on public.app_users (app_id, created_at desc);
create index if not exists idx_app_otps_lookup on public.app_otps (app_id, email, purpose, created_at desc);
create index if not exists idx_app_telemetry_app_time on public.app_telemetry (app_id, created_at desc);
create index if not exists idx_app_telemetry_install_time on public.app_telemetry (install_id, created_at desc);

insert into public.app_configs (
  app_id,
  app_name,
  brand_subtitle,
  sender_name,
  signup_subject,
  reset_subject,
  latest_version,
  community_title,
  community_slogan,
  community_qr_url
)
values
  (
    'cleankeeper',
    'CleanKeeper',
    '开源跨平台网络纯净守护与防封熔断工具',
    'CleanKeeper 安全验证',
    '[CleanKeeper] 你的邮箱验证码：{{CODE}}',
    '[CleanKeeper] 重置密码验证码：{{CODE}}',
    '1.0.0',
    '高质量 AI 资源交流社群',
    '一起迈向无限可能的 AI 时代',
    '/assets/community-qr.png'
  ),
  (
    'lingxi',
    '灵犀提词',
    '免费开源桌面直播与口播提词器',
    '灵犀提词 安全验证',
    '[灵犀提词] 你的邮箱验证码：{{CODE}}',
    '[灵犀提词] 重置密码验证码：{{CODE}}',
    '1.0.0',
    '直播与口播创作者交流社群',
    '让每一次镜头表达都从容自然',
    ''
  )
on conflict (app_id) do nothing;

alter table public.admin_emails enable row level security;
alter table public.app_configs enable row level security;
alter table public.app_users enable row level security;
alter table public.app_otps enable row level security;
alter table public.app_telemetry enable row level security;

drop policy if exists "Deny direct public access to admin_emails" on public.admin_emails;
create policy "Deny direct public access to admin_emails" on public.admin_emails for all to anon, authenticated using (false);

drop policy if exists "Deny direct public access to app_configs" on public.app_configs;
create policy "Deny direct public access to app_configs" on public.app_configs for all to anon, authenticated using (false);

drop policy if exists "Deny direct public access to app_users" on public.app_users;
create policy "Deny direct public access to app_users" on public.app_users for all to anon, authenticated using (false);

drop policy if exists "Deny direct public access to app_otps" on public.app_otps;
create policy "Deny direct public access to app_otps" on public.app_otps for all to anon, authenticated using (false);

drop policy if exists "Deny direct public access to app_telemetry" on public.app_telemetry;
create policy "Deny direct public access to app_telemetry" on public.app_telemetry for all to anon, authenticated using (false);
