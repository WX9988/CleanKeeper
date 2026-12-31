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

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export interface GithubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

export function pickGithubReleaseAssetUrl(
  assets: GithubReleaseAsset[] | undefined,
  platform: string = process.platform,
  arch: string = process.arch,
  fallbackUrl: string | null = null
): string | null {
  if (!Array.isArray(assets) || assets.length === 0) return fallbackUrl;
  const normalized = assets
    .map((a) => ({
      name: String(a.name || '').trim(),
      lower: String(a.name || '').trim().toLowerCase(),
      url: safeHttpsUrl(a.browser_download_url),
    }))
    .filter((a): a is { name: string; lower: string; url: string } => Boolean(a.url));

  if (normalized.length === 0) return fallbackUrl;

  if (platform === 'win32') {
    const setupExe = normalized.find((a) => a.lower.endsWith('.exe') && a.lower.includes('setup'));
    if (setupExe) return setupExe.url;
    const anyExe = normalized.find((a) => a.lower.endsWith('.exe'));
    if (anyExe) return anyExe.url;
  } else if (platform === 'darwin') {
    if (arch === 'arm64') {
      const armDmg = normalized.find((a) => a.lower.endsWith('.dmg') && a.lower.includes('arm64'));
      if (armDmg) return armDmg.url;
      const armZip = normalized.find((a) => a.lower.endsWith('.zip') && a.lower.includes('arm64'));
      if (armZip) return armZip.url;
    } else {
      const intelDmg = normalized.find(
        (a) => a.lower.endsWith('.dmg') && !a.lower.includes('arm64')
      );
      if (intelDmg) return intelDmg.url;
      const intelZip = normalized.find(
        (a) => a.lower.endsWith('.zip') && !a.lower.includes('arm64')
      );
      if (intelZip) return intelZip.url;
    }
    const anyDmg = normalized.find((a) => a.lower.endsWith('.dmg'));
    if (anyDmg) return anyDmg.url;
  }

  return fallbackUrl;
}

function matchHubMacUrlForArch(rawUrl: string | null, arch: string = process.arch): string | null {
  const safe = safeHttpsUrl(rawUrl);
  if (!safe) return null;
  const lower = safe.toLowerCase();
  if (arch === 'arm64' && lower.endsWith('.dmg') && !lower.includes('arm64')) {
    return null;
  }
  if (arch !== 'arm64' && lower.endsWith('-arm64.dmg')) {
    return null;
  }
  return safe;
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

async function fetchGithubLatestRelease(
  repoSlug: string,
  currentVersion: string,
  repoUrl: string
): Promise<{
  ok: boolean;
  notFound?: boolean;
  latestVersion: string | null;
  releaseNotes: string | null;
  downloadUrl: string | null;
}> {
  if (!repoSlug) {
    return { ok: false, latestVersion: null, releaseNotes: null, downloadUrl: null };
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
        ok: true,
        notFound: true,
        latestVersion: currentVersion,
        releaseNotes: null,
        downloadUrl: `${repoUrl}/releases`,
      };
    }
    if (!res.ok) {
      return { ok: false, latestVersion: null, releaseNotes: null, downloadUrl: null };
    }
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      assets?: GithubReleaseAsset[];
    };
    const latestVersion = String(data.tag_name || '').trim().replace(/^v/i, '') || null;
    const htmlUrl = safeHttpsUrl(data.html_url) || `${repoUrl}/releases`;
    const downloadUrl = pickGithubReleaseAssetUrl(
      data.assets,
      process.platform,
      process.arch,
      htmlUrl
    );
    const releaseNotes = data.body ? String(data.body).trim().slice(0, 800) : null;
    return { ok: true, latestVersion, releaseNotes, downloadUrl };
  } catch {
    return { ok: false, latestVersion: null, releaseNotes: null, downloadUrl: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const checkedAt = new Date().toLocaleTimeString();
  const { version: currentVersion, repoSlug, repoUrl } = readPackageMeta();
  const fallbackReleasePage = repoUrl ? `${repoUrl}/releases` : null;

  const [remote, gh] = await Promise.all([
    fetchRemoteAppConfig(true).catch(() => null),
    repoSlug
      ? fetchGithubLatestRelease(repoSlug, currentVersion, repoUrl)
      : Promise.resolve({ ok: false, latestVersion: null, releaseNotes: null, downloadUrl: null }),
  ]);

  const hubVersion = remote?.latestVersion ? remote.latestVersion.replace(/^v/i, '').trim() : null;
  const ghVersion = gh.ok && gh.latestVersion ? gh.latestVersion : null;

  const hubNewer = Boolean(hubVersion && compareSemver(hubVersion, currentVersion) > 0);
  const ghNewer = Boolean(ghVersion && compareSemver(ghVersion, currentVersion) > 0);

  if (hubNewer || ghNewer) {
    const preferGithub =
      Boolean(ghNewer) && (!hubNewer || (hubVersion && ghVersion && compareSemver(ghVersion, hubVersion) > 0));
    const latestVersion = (preferGithub ? ghVersion : hubVersion) || currentVersion;
    const versionTagPage = repoUrl ? `${repoUrl}/releases/tag/v${latestVersion}` : fallbackReleasePage;
    const sameTagAsGh = Boolean(ghVersion && compareSemver(ghVersion, latestVersion) === 0);

    let downloadUrl: string | null = null;
    if (preferGithub) {
      downloadUrl = gh.downloadUrl || versionTagPage;
    } else if (process.platform === 'darwin') {
      downloadUrl =
        matchHubMacUrlForArch(remote?.macDownloadUrl || null, process.arch) ||
        (sameTagAsGh ? gh.downloadUrl : null) ||
        safeHttpsUrl(remote?.macDownloadUrl) ||
        versionTagPage;
    } else {
      downloadUrl =
        safeHttpsUrl(remote?.winDownloadUrl) ||
        (sameTagAsGh ? gh.downloadUrl : null) ||
        versionTagPage;
    }

    const releaseNotes = preferGithub
      ? gh.releaseNotes || (sameTagAsGh ? remote?.releaseNotes || null : null)
      : remote?.releaseNotes || (sameTagAsGh ? gh.releaseNotes : null) || null;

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

  if (remote || gh.ok) {
    const resolvedLatest = hubVersion || ghVersion || currentVersion;
    const dlUrl =
      process.platform === 'darwin'
        ? matchHubMacUrlForArch(remote?.macDownloadUrl || null, process.arch) ||
          gh.downloadUrl ||
          fallbackReleasePage
        : safeHttpsUrl(remote?.winDownloadUrl) || gh.downloadUrl || fallbackReleasePage;
    return {
      status: 'up_to_date',
      currentVersion,
      latestVersion: resolvedLatest,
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

  return {
    status: 'error',
    currentVersion,
    latestVersion: null,
    releaseNotes: null,
    downloadUrl: fallbackReleasePage,
    checkedAt,
    message: '检查更新失败，请确认网络连接正常后重试',
  };
}
