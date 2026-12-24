#!/usr/bin/env node

const JSON_MODE = process.argv.includes('--json');
const TIMEOUT_MS = 10000;
const GITHUB_REPO = 'WX9988/CleanKeeper';
const HUB_BASE = 'https://hub.kyxqai.com';

async function timedFetch(url, options = {}) {
  const start = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      ...options,
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'CleanKeeper-Hub-Patrol/1.0',
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    const latencyMs = Date.now() - start;
    return { ok: res.ok, status: res.status, latencyMs, text, error: null };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - start,
      text: '',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkPublicEndpoints() {
  const targets = [
    { key: 'website', name: 'CleanKeeper 官网', url: 'https://cleankeeper.kyxqai.com/' },
    {
      key: 'app_config',
      name: '中台 app-config',
      url: `${HUB_BASE}/api/app-config?app_id=cleankeeper`,
      expectJsonOk: true,
    },
    { key: 'verify_bridge', name: 'Turnstile 验证桥接页', url: `${HUB_BASE}/verify/` },
  ];

  const results = await Promise.all(
    targets.map(async (t) => {
      const r = await timedFetch(t.url);
      let healthy = r.ok && r.status === 200;
      let detail = '';
      if (t.expectJsonOk && healthy) {
        try {
          const parsed = JSON.parse(r.text);
          healthy = Boolean(parsed && parsed.ok === true && parsed.config);
          if (healthy) {
            detail = `v${parsed.config.latest_version || 'unknown'}`;
          } else {
            detail = '响应 JSON 未通过 ok 校验';
          }
        } catch {
          healthy = false;
          detail = '响应体非有效 JSON';
        }
      } else if (!healthy) {
        detail = r.error || `HTTP ${r.status}`;
      }
      return {
        key: t.key,
        name: t.name,
        url: t.url,
        ok: healthy,
        status: r.status,
        latencyMs: r.latencyMs,
        detail,
      };
    })
  );

  return results;
}

async function checkGitHub() {
  const headers = { Accept: 'application/vnd.github+json' };
  const ghToken = (process.env.GITHUB_TOKEN || '').trim();
  if (ghToken) headers.Authorization = `Bearer ${ghToken}`;

  const [relRes, repoRes, issuesRes] = await Promise.all([
    timedFetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, { headers }),
    timedFetch(`https://api.github.com/repos/${GITHUB_REPO}`, { headers }),
    timedFetch(`https://api.github.com/repos/${GITHUB_REPO}/issues?state=open&per_page=100`, { headers }),
  ]);

  let latestTag = null;
  let releaseAssetsCount = null;
  let releasePublishedAt = null;
  let releaseOk = false;
  let releaseError = null;

  if (relRes.ok) {
    try {
      const rel = JSON.parse(relRes.text);
      latestTag = rel.tag_name || null;
      releaseAssetsCount = Array.isArray(rel.assets) ? rel.assets.length : 0;
      releasePublishedAt = rel.published_at || null;
      releaseOk = Boolean(latestTag);
    } catch {
      releaseError = 'Release JSON 解析失败';
    }
  } else {
    releaseError = relRes.error || `HTTP ${relRes.status}`;
  }

  let openIssuesCount = null;
  let issuesOk = false;
  let issuesError = null;

  if (issuesRes.ok) {
    try {
      const list = JSON.parse(issuesRes.text);
      if (Array.isArray(list)) {
        openIssuesCount = list.filter((it) => !it.pull_request).length;
        issuesOk = true;
      }
    } catch {
      issuesError = 'Issues JSON 解析失败';
    }
  } else if (repoRes.ok) {
    try {
      const repo = JSON.parse(repoRes.text);
      openIssuesCount = Number(repo.open_issues_count) || 0;
      issuesOk = true;
    } catch {
      issuesError = 'Repo JSON 解析失败';
    }
  } else {
    issuesError = issuesRes.error || `HTTP ${issuesRes.status}`;
  }

  return {
    ok: releaseOk && issuesOk,
    repo: GITHUB_REPO,
    latestTag,
    releaseAssetsCount,
    releasePublishedAt,
    openIssuesCount,
    latencyMs: Math.max(relRes.latencyMs, issuesRes.latencyMs),
    error: [releaseError, issuesError].filter(Boolean).join('; ') || null,
  };
}

function buildCodeSigningAdvice(macDevices, winDevices) {
  const macReady = macDevices >= 20;
  const winReady = winDevices >= 50;
  if (macReady && winReady) {
    return 'Mac 与 Windows 活跃设备均已具规模，建议双端均接入正式代码签名（Apple Developer ID $99/年 + Windows EV/OV 证书）';
  }
  if (macReady) {
    return 'macOS 活跃设备已达 20+，建议优先申请 Apple Developer ID ($99/年) 进行公证签名以消除 Gatekeeper 拦截';
  }
  if (winReady) {
    return 'Windows 活跃设备已达 50+，建议评估接入 Windows 代码签名证书以降低 SmartScreen 误报';
  }
  return '当前双端仍处早期自然增长阶段，暂维持开源无签名分发 + 官网安装指引即可（Mac≥20 优先上 Apple 签名）';
}

async function checkAdminDashboard(token) {
  const res = await timedFetch(`${HUB_BASE}/api/admin/dashboard?app_id=all&days=30`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      latencyMs: res.latencyMs,
      error: res.error || `HTTP ${res.status}`,
      alertTriggered: false,
    };
  }
  let data;
  try {
    data = JSON.parse(res.text);
  } catch {
    return { ok: false, status: res.status, latencyMs: res.latencyMs, error: '管理大盘 JSON 解析失败', alertTriggered: false };
  }
  if (!data || !data.ok || !data.summary) {
    return { ok: false, status: res.status, latencyMs: res.latencyMs, error: data?.error || '管理大盘返回异常', alertTriggered: false };
  }

  const s = data.summary;
  const otps24h = Number(s.global_otps_24h ?? s.otps_24h) || 0;
  const dailyLimit = Math.max(20, Number(s.otp_daily_limit) || 100);
  const ratioPct = Math.round((otps24h / dailyLimit) * 100);
  const alertLevel = ratioPct >= 90 ? 'critical_90' : ratioPct >= 70 ? 'warn_70' : 'ok';
  const feedbackOpenCount = Number(s.feedback_open_count) || 0;

  const platforms = Array.isArray(data.platforms) ? data.platforms : [];
  let macDevices = 0;
  let winDevices = 0;
  for (const p of platforms) {
    const name = String(p.platform || '').toLowerCase();
    const count = Number(p.count) || 0;
    if (name.includes('darwin') || name.includes('mac')) macDevices += count;
    else if (name.includes('win')) winDevices += count;
  }

  return {
    ok: true,
    status: res.status,
    latencyMs: res.latencyMs,
    otpQuota: {
      sent24h: otps24h,
      dailyLimit,
      ratioPct,
      remaining: Math.max(0, dailyLimit - otps24h),
      alertLevel,
    },
    feedbackOpenCount,
    devices30d: {
      mac: macDevices,
      win: winDevices,
    },
    codeSigningAdvice: buildCodeSigningAdvice(macDevices, winDevices),
    alertTriggered: alertLevel !== 'ok',
  };
}

async function main() {
  const checkedAt = new Date().toISOString();
  const adminToken = (process.env.CLEANKEEPER_ADMIN_TOKEN || '').trim();

  const [endpoints, github, admin] = await Promise.all([
    checkPublicEndpoints(),
    checkGitHub(),
    adminToken ? checkAdminDashboard(adminToken) : Promise.resolve(null),
  ]);

  const endpointsHealthy = endpoints.every((e) => e.ok);
  const githubHealthy = github.ok;
  const adminHealthy = admin ? admin.ok : true;
  const alertTriggered = Boolean(admin && admin.alertTriggered);

  let exitCode = 0;
  if (!endpointsHealthy || !githubHealthy || !adminHealthy) {
    exitCode = 1;
  } else if (alertTriggered) {
    exitCode = 2;
  }

  const report = {
    checkedAt,
    healthy: exitCode === 0,
    exitCode,
    endpoints,
    github,
    admin: admin || { skipped: true, reason: '未传入 CLEANKEEPER_ADMIN_TOKEN' },
  };

  if (JSON_MODE) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(exitCode);
  }

  console.log(`=== CleanKeeper T0 巡检报告 (${checkedAt}) ===`);
  console.log('\n[1] 公开端点健康度');
  for (const ep of endpoints) {
    const mark = ep.ok ? 'OK' : 'FAIL';
    const extra = ep.detail ? ` (${ep.detail})` : '';
    console.log(`  - [${mark}] ${ep.name}: HTTP ${ep.status} · ${ep.latencyMs}ms${extra}`);
  }

  console.log('\n[2] GitHub 仓库动态');
  if (github.ok) {
    console.log(
      `  - [OK] ${github.repo}: 最新版本 ${github.latestTag} · Release 资产 ${github.releaseAssetsCount} 个 · 开放 Issue ${github.openIssuesCount} 个 (${github.latencyMs}ms)`
    );
  } else {
    console.log(`  - [FAIL] ${github.repo}: ${github.error || '查询失败'} (${github.latencyMs}ms)`);
  }

  console.log('\n[3] 管理大盘与额度预警');
  if (!admin) {
    console.log('  - [SKIP] 未设置环境变量 CLEANKEEPER_ADMIN_TOKEN，已跳过管理大盘巡检');
  } else if (!admin.ok) {
    console.log(`  - [FAIL] 管理大盘拉取失败: ${admin.error} (${admin.latencyMs}ms)`);
  } else {
    const q = admin.otpQuota;
    const tag = q.alertLevel === 'critical_90' ? 'CRITICAL' : q.alertLevel === 'warn_70' ? 'WARN' : 'OK';
    console.log(
      `  - [${tag}] 24h 全平台发信额度: ${q.sent24h}/${q.dailyLimit} (${q.ratioPct}%，剩余 ${q.remaining} 封)`
    );
    console.log(`  - [INFO] 待处理用户反馈: ${admin.feedbackOpenCount} 条`);
    console.log(`  - [INFO] 近 30 日活跃设备: macOS ${admin.devices30d.mac} 台 vs Windows ${admin.devices30d.win} 台`);
    console.log(`  - [建议] ${admin.codeSigningAdvice}`);
  }

  console.log(
    `\n结论: ${
      exitCode === 0 ? '全部正常 (exit 0)' : exitCode === 2 ? '触发发信额度预警 (exit 2)' : '检测到异常 (exit 1)'
    }`
  );
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
