# CleanKeeper 0 元上线与云端统一账号配置指南

> 全部使用大厂永久免费额度（GitHub + Supabase + Cloudflare + 邮件通道），**完全不碰你的代理服务器**，且 **CleanKeeper** 与 **免费直播提词器** 共用同一套账号与后台。

---

## 第一步：注册 GitHub 并建仓库（约 2 分钟 · 自动打包 Win / Mac 安装包）
1. 打开 https://github.com 注册免费账号（用你的常用邮箱）。
2. 点击右上角 `+` → **New repository**：
   - Repository name 填 `CleanKeeper`
   - 选择 **Public**（开源项目使用 GitHub Actions 打包 Windows/macOS 永久免费）
   - 点 **Create repository**。
3. 记下你的仓库名，格式为：`你的用户名/CleanKeeper`。

---

## 第二步：注册 Supabase 统一数据库与邮箱验证（约 4 分钟 · 免费 5 万月活）
1. 打开 https://supabase.com → 点 **Start your project**（可直接用刚注册的 GitHub 一键登录）。
2. 点 **New project**：
   - Name 填 `cleankeeper-hub`
   - Region 选 **Singapore (ap-southeast-1)** 或 **Tokyo (ap-northeast-1)**（国内连接更快）
   - 设置一个数据库密码并创建。
3. **一键建表**：左侧菜单点 **SQL Editor** → **New query** → 把项目里 [supabase-schema.sql](./supabase-schema.sql) 全部内容复制粘贴进去 → 点 **Run**。
4. **把你设为唯一后台管理员**（在 SQL Editor 再执行这一行，换成你的邮箱）：
   ```sql
   insert into public.admin_emails (email) values ('你的管理员邮箱@gmail.com') on conflict do nothing;
   ```
5. **换上高质感验证邮件模板**：
   - 左侧点 **Authentication → Emails (Templates)**：
   - **Confirm signup**（注册验证码）：
     - 标题（Subject）填：`[CleanKeeper] 你的邮箱验证码：{{ .Token }}`
     - 正文粘贴 [signup-otp.html](./email-templates/signup-otp.html) 全部内容 → Save。
   - **Reset password**（重置密码验证码）：
     - 标题（Subject）填：`[CleanKeeper] 重置密码验证码：{{ .Token }}`
     - 正文粘贴 [reset-password-otp.html](./email-templates/reset-password-otp.html) 全部内容 → Save。
6. **配置自定义发信（重要，突破免费测试每小时 2 封限制）**：
   - 在 **Project Settings → Auth → SMTP Settings** 开启 Custom SMTP：
     - **零域名最快方案（0 元）**：用你的 QQ 邮箱或网易 163 邮箱，开启 POP3/SMTP 拿到「授权码」，填入 `smtp.qq.com`（端口 465）即可发信。
     - **最专业防进垃圾箱方案（推荐）**：去 https://resend.com 免费注册（每月 3,000 封免费），绑定一个 ¥10~30 的自有域名后填入 Resend SMTP 密钥。
7. **取出两把公开密钥**：左侧点 **Project Settings → API**：
   - 复制 **Project URL**（形如 `https://xxxxxx.supabase.co`）
   - 复制 **anon public** key（形如 `eyJhbGci...`）

---

## 第三步：注册 Cloudflare 托管官网 + 开启最前沿无感人机验证（约 3 分钟 · 永久免费）
1. 打开 https://dash.cloudflare.com 注册免费账号。
2. **部署官网与管理后台（Cloudflare Pages）**：
   - 左侧点 **Workers & Pages → Create → Pages → Upload assets**（或绑定 GitHub 仓库并将输出目录设为 `website`）。
   - 直接把本地 `D:\Projects\CleanKeeper\website` 整个文件夹拖上去部署，立刻获得一个全球 HTTPS 网址（如 `https://cleankeeper.pages.dev`，有域名也可直接绑定自定义域名）。
3. **开启 Turnstile 无感人机验证**：
   - 左侧点 **Turnstile → Add widget**：
   - Widget name 填 `CleanKeeper Auth`
   - Hostname 填你的 Pages 域名（如 `cleankeeper.pages.dev`）
   - Widget Mode 选 **Managed（推荐，大部分真人无感通过）** → 点 Create。
   - 记下两把密钥：
     - **Site Key**（公开，放进客户端与网站）
     - **Secret Key**（私密，**只**填进 Supabase 后台：**Authentication → Attack Protection → Enable Captcha protection → 选择 Cloudflare Turnstile → 粘贴 Secret Key → Save**！）

---

## 第四步：把 4 个公开配置发给我，我一键绑定并发布 `v1.0.0`
注册完成后，只需把下面 4 个公开值发给我（**不要发密码或 Secret Key**）：
1. GitHub 仓库名（如 `你的用户名/CleanKeeper`）
2. Supabase Project URL
3. Supabase Anon Key
4. Cloudflare Turnstile Site Key + 你的 Pages 官网地址

收到后我会自动帮你写入 [assets/cloud-config.json](../assets/cloud-config.json)、[website/config.js](../website/config.js) 和 [package.json](../package.json)，推送代码到 GitHub 触发双端 `.exe` / `.dmg` 自动构建并点亮全链路！
