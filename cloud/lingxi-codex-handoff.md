# 给 Codex 的「灵犀提词」接入统一中台文档

直接把下面这一段发给 Codex，它就能在 2 分钟内把 **灵犀提词** 接入我们部署好的统一多软件中台（**独立发件邮箱、独立灵犀品牌邮件模板、独立用户表、独立防刷限频、独立版本更新、独立社群二维码与公告热更新**）：

---

## 直接复制发给 Codex 的指令

> 请把「灵犀提词」的邮箱验证登录、活跃上报、版本检查与社群二维码/公告热更新接入我们已部署的统一多软件中台。
> - `app_id` 固定填：`"lingxi"`
> - 中台域名 `HUB_URL`：`https://cleankeeper-hub.cleankeeper-wx.workers.dev`
> - Turnstile 公钥 `TURNSTILE_SITE_KEY`：`0x4AAAAAAG8YpS6CvXmwtqX3`
> - 全部使用以下 HTTP JSON 接口（CORS 已全开放，独立隔离，不与 CleanKeeper 串号）：
>
> 1. **拉取灵犀独立热更新配置（启动时调用）**：
>    `GET {HUB_URL}/api/app-config?app_id=lingxi`
>    返回 `{ ok: true, config: { latest_version, win_download_url, mac_download_url, release_notes, community_title, community_slogan, community_qr_url, announcement_enabled, announcement_title, announcement_body, turnstile_enabled, turnstile_site_key, otp_cooldown_sec } }`
>
> 2. **人机验证桥接页**（在登录/注册页内嵌）：
>    `{HUB_URL}/verify/?sitekey={turnstile_site_key}`
>    验证通过后会向控制台输出 `__CK_TURNSTILE__:<token>` 并向父窗口 `postMessage({ type: '__CK_TURNSTILE__', token }, '*')`。
>
> 3. **发送注册 6 位验证码（自动发灵犀品牌邮件）**：
>    `POST {HUB_URL}/api/auth/send-otp`
>    Body: `{ app_id: "lingxi", email, captcha_token }`
>
> 4. **验证注册**：
>    `POST {HUB_URL}/api/auth/register`
>    Body: `{ app_id: "lingxi", email, password, code, display_name, avatar_id, install_id, platform, app_version }`
>
> 5. **邮箱登录**：
>    `POST {HUB_URL}/api/auth/login`
>    Body: `{ app_id: "lingxi", email, password, install_id, platform, app_version }`
>
> 6. **忘记密码（发送重置码 & 重置密码）**：
>    `POST {HUB_URL}/api/auth/send-reset-otp` → `{ app_id: "lingxi", email, captcha_token }`
>    `POST {HUB_URL}/api/auth/reset-password` → `{ app_id: "lingxi", email, code, new_password }`
>
> 7. **启动活跃心跳**：
>    `POST {HUB_URL}/api/telemetry` → `{ app_id: "lingxi", install_id, event_name: "app_open", platform, app_version, user_email }`
