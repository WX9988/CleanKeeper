# 多软件统一云端中台 v4 标准接入契约（适用于灵犀提词与后续全部新软件）

> **重要**：所有敏感密钥（Resend、Turnstile Secret、数据库 Service Role、`HUB_PROXY_SECRET`）仅托管在云端，客户端禁止内置任何后端密钥或旧直连数据库密钥。

## 1. 基础接入参数

| 参数 | 值 |
| --- | --- |
| `HUB_BASE_URL` | `https://cleankeeper-hub.cleankeeper-wx.workers.dev` |
| `APP_ID`（灵犀） | `lingxi`（其他新软件填后台创建的唯一英文 ID） |
| `TURNSTILE_SITE_KEY` | `0x4AAAAAAG8YpS6CvXmwtqX3`（建议优先读取 `/api/app-config` 动态下发值） |
| Turnstile 桥接页 | `https://cleankeeper-hub.cleankeeper-wx.workers.dev/verify/?sitekey=<SITE_KEY>&action=otp_auth` |

## 2. 完整标准接口契约（v4）

### 2.1 拉取公开配置与套餐
`GET /api/app-config?app_id=<APP_ID>`
- 返回：`app_id`、`app_name`、`latest_version`、`win_download_url`、`mac_download_url`、`release_notes`、`turnstile_enabled`、`turnstile_site_key`、`otp_cooldown_sec`、`otp_ttl_sec`（600 秒）、`billing_enabled`、`plans`、`community_*`、`announcement_*`、`capabilities`。
- **更新一致性策略**：中台 `/api/app-config` 的 `latest_version` 为权威发布版本（支持紧急回退）。灵犀若保留同站 ZIP + 文件大小 + SHA-256 完整性清单，请在独立发布清单中维护并校验，勿直接绕过完整性检查。

### 2.2 发送 6 位邮箱验证码（显式枚举三种用途，换发自动作废旧码）
`POST /api/auth/send-otp`
```json
{ "app_id": "lingxi", "email": "user@example.com", "purpose": "signup", "captcha_token": "<TURNSTILE_TOKEN>" }
```
- `purpose` 显式支持：`"signup"` | `"login"` | `"reset"`（未知值直接 `400` 拒绝；旧路径 `POST /api/auth/send-reset-otp` 映射到同一实现）。
- 换发同 `(app_id, email, purpose)` 新码时在数据库同事务永久作废旧码，校验严格只认最新一条挑战。
- 成功返回：`{ "ok": true, "sent": true, "mode": "cloud", "purpose": "signup", "cooldownSec": 60, "ttlSec": 600, "message": "..." }`。
- 超时等不确定发信结果返回 `504` `{ "ok": false, "outcome": "unknown", ... }`，保留验证码有效且不退回频控额度。

### 2.3 账号注册 / 密码登录 / 验证码登录 / 重置密码（单事务原子落库并签发可撤销 `token`）
- **注册**：`POST /api/auth/register`
  `{ "app_id", "email", "password", "code", "display_name", "avatar_id", "install_id", "platform", "app_version" }`
- **密码登录**：`POST /api/auth/login`
  `{ "app_id", "email", "password", "install_id", "platform", "app_version" }`
- **验证码登录**：`POST /api/auth/login-otp`
  `{ "app_id", "email", "code", "install_id", "platform", "app_version" }`
- **忘记密码重置**（单事务内完成核码 + 改密 + 原子 `session_version + 1` + 吊销全部旧会话 + 签发新会话）：`POST /api/auth/reset-password`
  `{ "app_id", "email", "code", "new_password" }`（亦兼容字段名 `password`）

以上四个接口成功后统一返回：
```json
{
  "ok": true,
  "token": "ck_u_<64-hex>",
  "sessionExpiresAt": "2027-01-21T00:00:00.000Z",
  "session": {
    "userId": "uuid",
    "appId": "lingxi",
    "email": "user@example.com",
    "displayName": "昵称",
    "avatarId": "dario",
    "isGuest": false,
    "membershipTier": "free",
    "membershipType": "free",
    "membershipActive": false,
    "membershipExpiresAt": null,
    "loggedInAt": "2026-12-23T00:00:00.000Z"
  }
}
```
> 客户端必须将 `token` 存入系统加密存储（Windows DPAPI / macOS Keychain / Electron `safeStorage`）；加密不可用时仅存内存，禁止以可逆 Base64 落盘；切号必须带登录代次守卫以丢弃旧账号迟到的校验响应。

### 2.4 会话复核 / 资料修改 / 退出注销（强校验 `Authorization: Bearer <token>`）
- **复核会话（封禁、改密或应用归档后立刻返回 `401`/`403`）**：
  `GET /api/auth/me?app_id=<APP_ID>`
  返回：`{ "ok": true, "signed": true, "session": { ..., "loggedInAt": "..." }, "membership": { "tier", "type", "active", "expiresAt" } }`
- **云端同步修改昵称/头像**：
  `PATCH /api/auth/profile` `{ "display_name": "...", "avatar_id": "..." }`
- **退出并吊销当前会话（严格核对数据库撤销写入，失败返回 `503`）**：
  `POST /api/auth/logout` → `{ "ok": true, "cloudRevoked": true }`

### 2.5 会员状态查询与卡密原子兑换（强校验 `Authorization: Bearer <token>`，严禁传邮箱）
- **查本人会员**：`GET /api/membership/status?app_id=<APP_ID>`
- **兑换激活码**（按 `(app_id, actor_scope, operation, idem_key)` + 请求参数摘要严格去重，跨用户零碰撞，参数不同返 `409`，并发同请求返回一致成功结果）：
  `POST /api/membership/redeem`
  Header: `Authorization: Bearer <token>`、`X-Idempotency-Key: <uuid>`
  Body: `{ "app_id": "lingxi", "code": "PRO-XXXX-XXXX-XXXX" }`

### 2.6 匿名启动遥测（限频保护，仅统计活跃设备，不上传邮箱）
`POST /api/telemetry`
`{ "app_id": "lingxi", "install_id": "<device-uuid>", "platform": "win32", "app_version": "2.0.3" }`
