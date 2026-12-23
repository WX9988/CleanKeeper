# 多软件统一云端中台 v3 标准接入契约（适用于灵犀提词与后续全部新软件）

> **重要**：所有敏感密钥（Resend、Turnstile Secret、数据库 Service Role）仅托管在云端 Supabase RLS 受保护表中，客户端禁止内置任何后端密钥。

## 1. 基础接入参数

| 参数 | 值 |
| --- | --- |
| `HUB_BASE_URL` | `https://cleankeeper-hub.cleankeeper-wx.workers.dev` |
| `APP_ID`（灵犀） | `lingxi`（其他新软件填后台创建的唯一英文 ID） |
| `TURNSTILE_SITE_KEY` | `0x4AAAAAAG8YpS6CvXmwtqX3`（建议优先读取 `/api/app-config` 动态下发值） |
| Turnstile 桥接页 | `https://cleankeeper-hub.cleankeeper-wx.workers.dev/verify/?sitekey=<SITE_KEY>` |

## 2. 完整标准接口契约（v3）

### 2.1 拉取公开配置与套餐
`GET /api/app-config?app_id=<APP_ID>`
- 返回：`latest_version`、`win_download_url`、`mac_download_url`、`release_notes`、`turnstile_enabled`、`turnstile_site_key`、`otp_cooldown_sec`、`otp_ttl_sec`（600 秒）、`billing_enabled`、`plans`、`community_*`、`announcement_*`、`capabilities`。
- **灵犀更新提醒**：若灵犀现有更新器强制校验同站 ZIP + SHA-256 清单，接入前需在客户端适配上述直链或由单独静态清单托管。

### 2.2 发送 6 位邮箱验证码（支持注册 / 验证码登录 / 重置密码）
`POST /api/auth/send-otp`
```json
{ "app_id": "lingxi", "email": "user@example.com", "purpose": "signup", "captcha_token": "<TURNSTILE_TOKEN>" }
```
- `purpose` 可选：`"signup"` | `"login"` | `"reset"`（亦兼容旧路径 `POST /api/auth/send-reset-otp`）。
- 成功返回：`{ "ok": true, "sent": true, "cooldownSec": 60, "ttlSec": 600, "message": "..." }`。

### 2.3 账号注册 / 密码登录 / 验证码登录 / 重置密码（均签发顶层可撤销会话 `token`）
- **注册**：`POST /api/auth/register`
  `{ "app_id", "email", "password", "code", "display_name", "avatar_id", "install_id", "platform", "app_version" }`
- **密码登录**：`POST /api/auth/login`
  `{ "app_id", "email", "password", "install_id", "platform", "app_version" }`
- **验证码登录**：`POST /api/auth/login-otp`
  `{ "app_id", "email", "code", "install_id", "platform", "app_version" }`
- **忘记密码重置**（同时吊销该账号全部旧会话）：`POST /api/auth/reset-password`
  `{ "app_id", "email", "code", "new_password" }`（亦兼容字段名 `password`）

以上四个接口成功后统一返回顶层可撤销会话令牌：
```json
{
  "ok": true,
  "token": "ck_u_<64-hex>",
  "sessionExpiresAt": "2027-01-21T00:00:00.000Z",
  "session": {
    "userId": "uuid",
    "email": "user@example.com",
    "displayName": "昵称",
    "avatarId": "dario",
    "isGuest": false,
    "membershipTier": "free",
    "membershipType": "free",
    "membershipActive": false,
    "membershipExpiresAt": null
  }
}
```
> 客户端必须将 `token` 存入系统安全存储（如 Windows DPAPI / macOS Keychain / Electron `safeStorage`），不得信任本地明文缓存跳过云端复核。

### 2.4 会话复核 / 资料修改 / 退出注销（强校验 `Authorization: Bearer <token>`）
- **复核会话（可用于 300 秒心跳，封禁或改密后立刻返回 `401`/`403`）**：
  `GET /api/auth/me?app_id=<APP_ID>`
  返回：`{ "ok": true, "signed": true, "session": { ... }, "membership": { "tier", "type", "active", "expiresAt" } }`
- **云端同步修改昵称/头像**：
  `PATCH /api/auth/profile` `{ "display_name": "...", "avatar_id": "..." }`
- **退出并吊销当前会话**：
  `POST /api/auth/logout`

### 2.5 会员状态查询与卡密原子兑换（强校验 `Authorization: Bearer <token>`，严禁传邮箱）
- **查本人会员**：`GET /api/membership/status?app_id=<APP_ID>`
- **兑换激活码**（数据库行锁事务防并发双花，强烈建议带 `X-Idempotency-Key`）：
  `POST /api/membership/redeem`
  Header: `Authorization: Bearer <token>`、`X-Idempotency-Key: <uuid>`
  Body: `{ "app_id": "lingxi", "code": "PRO-XXXX-XXXX-XXXX" }`

### 2.6 匿名启动遥测（仅统计活跃设备，不上传邮箱）
`POST /api/telemetry`
`{ "app_id": "lingxi", "install_id": "<device-uuid>", "platform": "win32", "app_version": "2.0.3" }`
