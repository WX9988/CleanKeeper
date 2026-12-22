# CleanKeeper

> 开源、免费的跨平台网络纯净守护与防封熔断工具（Windows & macOS）

CleanKeeper 专为需要稳定纯净海外网络环境的 AI 客户端与开发者工具打造（如 Claude Desktop、Orca、Claude Code CLI、Cursor、ChatGPT 等），将 **8 项实时隔离防线、三层冷启动防泄露锁、毫秒级防封熔断** 与 **11 项专业网络诊断工具** 融于一个简约清爽的桌面客户端中。

- **官网与下载**：https://cleankeeper-hub.cleankeeper-wx.workers.dev
- **开源协议**：MIT License · 全部开源 · 永久免费

---

## 核心特性

1. **8 项实时隔离防线（Cage 隔离理念）**
   - 出口禁区隔离、出口 IP 一键锁定防漂移、零直连隧道核查、网卡/路由变动 1.5s 毫秒级熔断、公网 IPv6 旁路实测、DNS 泄露隔离、时区指纹一致性核查、代理变量与进程树扫描。
2. **默认「仅断应用网」不关软件窗口**
   - 检测到代理掉线或 IP 漂移时，默认仅从应用层切断受保护软件的联网，不关闭窗口、不丢工作内容；微信、飞书、剪映等归入「免熔断」白名单永不误关。
   - 解除熔断前自动核验网络恢复与网卡稳定性（同时支持应急强制解除）。
3. **三层「冷启动防泄露锁」**
   - 开机静默自启 + 自动守护
   - 应用内「▶ 安全启动」先检后启门禁
   - 可选系统级「🔒 离线断网锁」（未通过 CleanKeeper 体检前彻底阻断联网，支持一键全解锁且卸载自动清理规则）
4. **一站式专业网络诊断**
   - 内嵌 IP 查询与分流、Claude AI 专项检测、IP 评分、网络连通测试、DNS 泄露、WebRTC 泄露、Cloudflare 节点、全球 Ping、服务状态、WHOIS 查询与 IP 信息卡片。
5. **代理软件同款系统托盘体验**
   - 托盘图标自带绿/红动态状态角标，悬停查看实时 IP/评分/延迟，右键直接切守护、锁 IP、换熔断方式与静默后台运行。

---

## 本地开发

```bash
npm install
npm run typecheck
npm run build
npm run dev
```

## 双端打包发布

项目已内置 GitHub Actions 自动化构建流（`.github/workflows/release.yml`），推送 `v*` 标签后将自动并行编译 Windows 安装包（`.exe`）与 macOS 安装包（`.dmg`）并发布至 GitHub Releases。
