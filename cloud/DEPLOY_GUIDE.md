# CleanKeeper 0 元多软件统一云端中台部署与初始化指南（v4 架构）

> 本架构全部采用免费额度（GitHub Actions + Supabase Postgres / Edge Functions + Cloudflare Workers Assets + Resend），敏感密钥仅存放在云端 RLS 隔离表和环境变量中，客户端与前端零密钥。

## 1. 架构拓扑与关键安全边界

- **边缘网关与静态托管**：`cloud/cf-worker.mjs`（Cloudflare Worker + `ASSETS` 绑定 `website/`）
  - 清洗客户端伪造头（`x-forwarded-for`、`x-real-ip`、`x-client-ip`、`x-ck-client-ip`、`x-ck-proxy-secret`），仅透传 Cloudflare 边缘真实 `cf-connecting-ip` 至 `X-CK-Client-IP` 并附带 `X-CK-Proxy-Secret`。
  - `/api/admin/*` 响应限制 CORS 为后台同源，不对外开放通配符跨域。
- **核心业务网关**：`cloud/hub/{index.ts,admin.ts,utils.ts}`（Supabase Edge Function `hub`，部署参数 `verify_jwt: false`，由应用层校验用户/管理员可撤销会话与 `HUB_PROXY_SECRET`；生产环境缺失 `HUB_PROXY_SECRET` 时直接返回 `503` 拒绝就绪）。
- **数据库**：Supabase PostgreSQL 17（15 张中台表全量开启 RLS 且显式收回 `PUBLIC`/`anon`/`authenticated` 表与序列权限，显式授予 `service_role` 最小运行权限；10 条核心关联外键统一为 `ON DELETE RESTRICT`；19 个 `SECURITY DEFINER` 函数中，16 个 `rpc_*` 原子业务 RPC 与 1 个权益重放辅助函数 `fn_replay_user_entitlement` 固定 `search_path = public, extensions, pg_temp` 且仅授权 `service_role`，另 2 个删除保护触发器函数固定 `search_path = public, pg_temp` 并收回非特权角色权限）。

## 2. 数据库初始化与迁移基线

### 2.1 空库全新部署
在 Supabase **SQL Editor** 直接完整执行 [`cloud/supabase-schema.sql`](./supabase-schema.sql)（单事务建表、约束、触发器、19 个 `SECURITY DEFINER` 函数——含 16 个 `rpc_*` 原子业务 RPC、1 个权益重放辅助函数与 2 个删除保护触发器函数——及精确角色授权）。

### 2.2 已有旧库增量升级
按已执行的迁移版本依次推进（已在 `c90a8bc` 基线上的项目**直接执行第 2 步**，不要重复执行第 1 步）：
1. （仅 13 表初始库）`cloud/migrations/20261223_harden_sessions_atomic_billing_and_security.sql`
2. （`c90a8bc` 及以上）`cloud/migrations/20261224_harden_v4_enterprise_invariants.sql`（单事务执行：统一 10 条 `ON DELETE RESTRICT` 外键并移除旧索引 `uq_app_orders_app_idempotency`，回填历史 `refund_reversal` 对应原发放的 `is_reversed = true`、为无流水存量有效会员建立 `legacy_opening_balance` 期初基准、迁移历史可信订单请求键至 `idempotency_keys`，并补齐 `service_role` 最小表/序列/函数权限）

> **账务与归档策略**：
> - 退款扣回前系统先回放全部有效流水并与账户当前权益核验，存在无法解释的历史差额时中止事务并返回 `409 needs_manual_review`，绝不误清存量权益。
> - 应用归档后：禁止新注册、登录、卡密兑换与录入新付费订单；用户退出登录不受归档影响，可随时按令牌摘要撤销云端会话。

### 2.3 安全初始化首位管理员与默认应用（严禁提交密码到 Git）
在本地终端用 Node.js 生成随机盐、JWT 密钥及 PBKDF2-SHA256（100,000 轮）摘要，再在 Supabase SQL Editor 插入：

```bash
node -e "
const c = require('crypto');
const pass = process.env.INIT_ADMIN_PASS;
if (!pass || pass.length < 12) throw new Error('Set INIT_ADMIN_PASS (>=12 chars)');
const salt = c.randomBytes(16).toString('hex');
const hash = c.pbkdf2Sync(pass, salt, 100000, 32, 'sha256').toString('hex');
const jwtSecret = c.randomBytes(32).toString('hex');
console.log({ salt, hash, jwtSecret });
"
```

将输出值填入下方 SQL（不要把明文或真实哈希写入仓库）：

```sql
INSERT INTO public.hub_settings (
  id, admin_email, admin_password_salt, admin_password_hash, admin_jwt_secret
) VALUES (
  1, 'admin@yourdomain.com', '<GENERATED_SALT>', '<GENERATED_HASH>', '<GENERATED_JWT_SECRET>'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.app_configs (app_id, app_name, brand_subtitle, latest_version)
VALUES ('cleankeeper', 'CleanKeeper', '网络纯净守护', '1.0.0')
ON CONFLICT (app_id) DO NOTHING;
```

## 3. Supabase Edge Function 与环境变量配置

1. 在 Supabase Secrets（Edge Function Secrets）中设置：
   - `HUB_PROXY_SECRET`：32 字节随机密钥（与 Cloudflare Worker Secret 保持一致，防绕过 Worker 直连源站伪造来源 IP）
   - `REQUIRE_PROXY_SECRET`：`true`（强制缺失密钥时直接拒绝服务就绪）
   - `ALLOWED_ADMIN_ORIGINS`：管理后台允许的源（如 `https://hub.kyxqai.com,https://cleankeeper.kyxqai.com,https://ck.kyxqai.com,https://cleankeeper-hub.cleankeeper-wx.workers.dev`）
   - `ALLOWED_TURNSTILE_HOSTS`：允许的 Turnstile 桥接页主机名（逗号分隔，如 `hub.kyxqai.com,cleankeeper.kyxqai.com,ck.kyxqai.com,cleankeeper-hub.cleankeeper-wx.workers.dev`，服务端强制要求 `hostname` 与 `action=otp_auth` 存在且匹配）
2. 部署 `cloud/hub/{index.ts,admin.ts,utils.ts}` 为 Edge Function `hub`（`verify_jwt = false`）。

## 4. Cloudflare Worker + 静态资源部署

1. 在 Cloudflare Worker 绑定：
   - 自定义域名：统一云端中台入口 `https://hub.kyxqai.com`（含 `/admin/` 与 `/verify/`）、CleanKeeper 专属官网入口 `https://cleankeeper.kyxqai.com`（同时保留 `https://ck.kyxqai.com` 兼容）
   - Static Assets 目录：`website/`（包含官网首页、`/admin/` 控制台、`/verify/` Turnstile 桥接页）
   - Secret：`HUB_PROXY_SECRET`（与 Supabase Edge 一致）
2. 上传 `cloud/cf-worker.mjs` 作为 Worker 入口。
3. 在管理后台 `/admin/` 的 **全局与接入台** 配置：
   - Cloudflare Turnstile Site Key / Secret Key（Managed 模式）
   - Resend API Key 与发件邮箱（绑定自有域名后直接改为 `noreply@yourdomain.com`）

## 5. 上线前核对清单

- [ ] 核对 `pg_proc` 中所有 `rpc_*` 函数对 `anon`/`authenticated` 可执行数均为 `0`，仅 `service_role` 可执行。
- [ ] 核对桌面端 [`assets/cloud-config.json`](../assets/cloud-config.json) 仅保留公开字段（`appId`、`hubUrl`、`turnstileSiteKey`、`turnstileVerifyUrl`），无任何后端密钥。
- [ ] 使用真实邮箱测试：注册发码 → 换发旧码失效 → 登录 → 找回改密并验证旧会话立即 `401` → 退出登录并验证云端会话撤销。
- [ ] 使用后台测试：登录 → 单端退出后旧 JWT 立即 `401` → 全端注销后所有设备失效 → 商业化应用卡密预演/核销/按源重算退款。
