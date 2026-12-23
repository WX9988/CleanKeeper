import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { AppMetaInfo, UpdateCheckResult } from '../types';
import { CLOUD_CONFIG, fetchRemoteAppConfig } from './cloudConfig';

function readPackageMeta(): { version: string; repoSlug: string; repoUrl: string } {
  const version = app.getVersion() || '1.0.0';
  try {
    const pkgPath = path.join(__dirname, '../../package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
        version?: string;
        repository?: string | { url?: string };
      };
      const rawRepo =
        typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
      const match = rawRepo.match(/github\.com[:/]([^/\s]+\/[^/\s.]+)/i);
      const repoSlug = match ? match[1].replace(/\.git$/i, '') : '';
      return {
        version: pkg.version || version,
        repoSlug,
        repoUrl: repoSlug ? `https://github.com/${repoSlug}` : '',
      };
    }
  } catch {
  }
  return { version, repoSlug: '', repoUrl: '' };
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function getAppMeta(): AppMetaInfo {
  const meta = readPackageMeta();
  return {
    version: meta.version,
    repoUrl: meta.repoUrl,
    platform: process.platform,
  };
}

function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    let hubHost = '';
    try {
      if (CLOUD_CONFIG.hubUrl) hubHost = new URL(CLOUD_CONFIG.hubUrl).hostname.toLowerCase();
    } catch {
    }
    if (
      host === 'github.com' ||
      host.endsWith('.githubusercontent.com') ||
      (hubHost && host === hubHost)
    ) {
      return u.href;
    }
    return null;
  } catch {
    return null;
  }
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const checkedAt = new Date().toLocaleTimeString();
  const { version: currentVersion, repoSlug, repoUrl } = readPackageMeta();
  const fallbackReleasePage = repoUrl ? `${repoUrl}/releases` : null;

  const remote = await fetchRemoteAppConfig(true);
  if (remote && remote.latestVersion) {
    const latestVersion = remote.latestVersion.replace(/^v/i, '');
    const versionTagPage = repoUrl ? `${repoUrl}/releases/tag/v${latestVersion}` : fallbackReleasePage;
    const dlUrl =
      process.platform === 'darwin'
        ? safeHttpsUrl(remote.macDownloadUrl) || versionTagPage
        : safeHttpsUrl(remote.winDownloadUrl) || versionTagPage;
    if (compareSemver(latestVersion, currentVersion) > 0) {
      return {
        status: 'update_available',
        currentVersion,
        latestVersion,
        releaseNotes: remote.releaseNotes || null,
        downloadUrl: dlUrl,
        checkedAt,
        message: `发现新版本 v${latestVersion}（当前 v${currentVersion}）`,
      };
    }
    return {
      status: 'up_to_date',
      currentVersion,
      latestVersion,
      releaseNotes: null,
      downloadUrl: dlUrl,
      checkedAt,
      message: `当前已是最新版本 v${currentVersion}`,
    };
  }

  if (!repoSlug) {
    return {
      status: 'unconfigured',
      currentVersion,
      latestVersion: null,
      releaseNotes: null,
      downloadUrl: null,
      checkedAt,
      message: `当前版本 v${currentVersion} · 尚未绑定 GitHub 发行仓库，发布至 GitHub 后将自动接入更新通道`,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(`https://api.github.com/repos/${repoSlug}/releases/latest`, {
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `CleanKeeper/${currentVersion}`,
      },
    });

    if (res.status === 404) {
      return {
        status: 'up_to_date',
        currentVersion,
        latestVersion: currentVersion,
        releaseNotes: null,
        downloadUrl: `${repoUrl}/releases`,
        checkedAt,
        message: `当前已是最新版本 v${currentVersion}`,
      };
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
    };
    const latestTag = String(data.tag_name || '').trim();
    const latestVersion = latestTag.replace(/^v/i, '');
    const downloadUrl = data.html_url || `${repoUrl}/releases`;
    const releaseNotes = data.body ? String(data.body).trim().slice(0, 600) : null;

    if (latestVersion && compareSemver(latestVersion, currentVersion) > 0) {
      return {
        status: 'update_available',
        currentVersion,
        latestVersion,
        releaseNotes,
        downloadUrl,
        checkedAt,
        message: `发现新版本 v${latestVersion}（当前 v${currentVersion}）`,
      };
    }

    return {
      status: 'up_to_date',
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      releaseNotes: null,
      downloadUrl,
      checkedAt,
      message: `当前已是最新版本 v${currentVersion}`,
    };
  } catch {
    return {
      status: 'error',
      currentVersion,
      latestVersion: null,
      releaseNotes: null,
      downloadUrl: repoUrl ? `${repoUrl}/releases` : null,
      checkedAt,
      message: '检查更新失败，请确认网络连接正常后重试',
    };
  } finally {
    clearTimeout(timer);
  }
}
