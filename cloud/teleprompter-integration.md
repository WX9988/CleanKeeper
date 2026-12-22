# 免费提词器等其他软件共用同一套统一账号中心

CleanKeeper 与你的「免费直播提词器」以及其他未来开源工具，**可以直接共用同一个 Supabase 项目 + Cloudflare Turnstile + 管理后台**，实现「一账通 + 分应用统计」。

## 接入步骤（只需改 1 个标识 `appId`）

1. 将以下两个核心文件复制到你的提词器项目中（或按相同 REST 接口调用）：
   - `electron/core/cloudConfig.ts`
   - `electron/core/emailGuard.ts`
2. 在提词器项目的 `assets/cloud-config.json` 中填入**同一组密钥**，只把 `appId` 改成 `"teleprompter"`：

```json
{
  "appId": "teleprompter",
  "supabaseUrl": "你的 Supabase Project URL",
  "supabaseAnonKey": "你的 Supabase Anon Public Key",
  "turnstileSiteKey": "你的 Cloudflare Turnstile Site Key",
  "turnstileVerifyUrl": "https://你的官网域名/verify/"
}
```

## 接入后的效果
- **账号互通**：在提词器注册过的用户，下载 CleanKeeper 直接用原邮箱+密码即可登录，反之亦然。
- **同一套高级邮件与人机验证**：共用 Cloudflare Turnstile 防批量注册、防临时邮箱、以及 Apple 风格 6 位验证码邮件。
- **独立数据统计**：打开同一个 `/admin` 数据后台，顶部可直接切换查看 **全部汇总 / CleanKeeper / 免费直播提词器** 的用户数、新增、日活与版本分布。
- **新增第 3 款软件**：只需在 Supabase SQL 编辑器执行一行注册即可在后台多出一个独立标签：

```sql
insert into public.app_registry (app_id, app_name, description)
values ('my-new-app', '新工具名称', '简介')
on conflict (app_id) do nothing;
```
