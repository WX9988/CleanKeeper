import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { ProcessMatch, ProtectedApp } from '../types';

const execFileAsync = promisify(execFile);
const RULE_PREFIX = 'CleanKeeper_StrictBlock_';
const TRIP_RULE_PREFIX = 'CleanKeeper_TripBlock_';
const LAUNCH_LOCK_PREFIX = 'CleanKeeper_LaunchLock_';
export const AUTO_SHIELD_PREFIX = 'CleanKeeper_AutoShield_';

export type FirewallExecRunner = (
  file: string,
  args: string[],
  options?: { windowsHide?: boolean; timeout?: number }
) => Promise<{ stdout: string; stderr: string }>;

const NEVER_BLOCK_DIR_RE =
  /^(?:[a-z]:\\windows(?:\\|$)|[a-z]:\\programdata\\microsoft\\windows defender)/i;

const NEVER_BLOCK_BASENAME_RE =
  /^(?:cleankeeper\.exe|electron\.exe|explorer\.exe|cmd\.exe|powershell\.exe|pwsh\.exe|conhost\.exe|svchost\.exe|taskhostw\.exe|rundll32\.exe|msiexec\.exe|dllhost\.exe|csrss\.exe|wininit\.exe|services\.exe|lsass\.exe|searchhost\.exe|runtimebroker\.exe|sihost\.exe|ctfmon\.exe|openconsole\.exe|winpty-agent\.exe|rg\.exe|git\.exe|ssh\.exe|clash.*|mihomo.*|flclash.*|v2ray.*|xray.*|sing-box.*|hiddify.*|nekoray.*|nekobox.*|weixin\.exe|wechat\.exe|feishu\.exe|qq\.exe|dingtalk.*\.exe)$/i;

const SKIP_COMPANION_BASENAME_RE =
  /(?:unins|uninstall|setup|installer|update|updater|elevate|restart|crashpad|squirrel|pagent|journal-file-lock|node-pty)/i;

const SKIP_COMPANION_DIR_RE =
  /(?:^|\\)(?:win32-arm64|node-pty|ripgrep|locales|swiftshader|d3dcompiler)(?:\\|$)/i;

const TUN_IFACE_NAME_RE =
  /(tun|utun|wintun|clash|mihomo|meta|sing|flclash|hiddify|nekobox|nekoray|v2ray|xray|surge|shadowrocket|wireguard|wg\d|tailscale|warp|tap|openvpn|tun2socks)/i;

function sanitizeRuleKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function hashExePath(exePath: string): string {
  return crypto.createHash('sha1').update(exePath.toLowerCase()).digest('hex').slice(0, 8);
}

function isSelfInstallPath(exePath: string): boolean {
  try {
    const selfExe = process.execPath ? path.resolve(process.execPath).toLowerCase() : '';
    const norm = path.resolve(exePath).toLowerCase();
    if (selfExe && norm === selfExe) return true;
    const selfDir = selfExe ? path.dirname(selfExe) : '';
    if (
      selfDir &&
      selfDir.includes('cleankeeper') &&
      (norm === selfDir || norm.startsWith(`${selfDir}${path.sep}`))
    ) {
      return true;
    }
  } catch {
  }
  return false;
}

export function isSafeToBlockExe(exePath: string, opts?: { allowNode?: boolean }): boolean {
  const trimmed = (exePath || '').trim();
  if (!trimmed || !trimmed.toLowerCase().endsWith('.exe')) return false;
  if (NEVER_BLOCK_DIR_RE.test(trimmed)) return false;
  if (isSelfInstallPath(trimmed)) return false;
  const base = path.basename(trimmed).toLowerCase();
  if (NEVER_BLOCK_BASENAME_RE.test(base)) return false;
  if (!opts?.allowNode && base === 'node.exe') return false;
  return true;
}

function isGenericSharedDir(dirPath: string): boolean {
  const norm = path.resolve(dirPath).toLowerCase().replace(/[\\\/]+$/, '');
  return (
    /^[a-z]:$/.test(norm) ||
    norm.endsWith('\\program files') ||
    norm.endsWith('\\program files (x86)') ||
    norm.endsWith('\\program files\\windowsapps') ||
    norm.endsWith('\\appdata\\local') ||
    norm.endsWith('\\appdata\\local\\programs') ||
    norm.endsWith('\\appdata\\roaming') ||
    norm.endsWith('\\desktop') ||
    norm.endsWith('\\downloads') ||
    norm.endsWith('\\windows') ||
    norm.endsWith('\\windows\\system32')
  );
}

export function scanCompanionExecutables(mainExePath: string): string[] {
  const results: string[] = [];
  if (!mainExePath || !fs.existsSync(mainExePath)) return results;

  const baseDir = path.dirname(path.resolve(mainExePath));
  if (isGenericSharedDir(baseDir)) return results;

  const seen = new Set<string>([path.resolve(mainExePath).toLowerCase()]);
  const queue: Array<{ dir: string; depth: number }> = [{ dir: baseDir, depth: 0 }];

  while (queue.length > 0 && results.length < 24) {
    const current = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(current.dir, entry.name);
      if (entry.isDirectory()) {
        if (current.depth < 4 && !SKIP_COMPANION_DIR_RE.test(fullPath)) {
          queue.push({ dir: fullPath, depth: current.depth + 1 });
        }
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.exe')) continue;
      if (SKIP_COMPANION_BASENAME_RE.test(entry.name)) continue;
      const lower = fullPath.toLowerCase();
      if (seen.has(lower)) continue;
      if (!isSafeToBlockExe(fullPath, { allowNode: false })) continue;
      seen.add(lower);
      results.push(fullPath);
      if (results.length >= 24) break;
    }
  }

  return results;
}

export function collectAppFirewallBinaries(
  app: ProtectedApp,
  liveMatches: ProcessMatch[] = [],
  opts?: { allowNode?: boolean }
): string[] {
  const byLower = new Map<string, string>();
  const add = (p?: string, allowNode = false) => {
    if (!p) return;
    const trimmed = p.trim();
    if (!trimmed) return;
    if (!isSafeToBlockExe(trimmed, { allowNode })) return;
    const key = trimmed.toLowerCase();
    if (!byLower.has(key)) {
      byLower.set(key, trimmed);
    }
  };

  if (app.executablePath && app.executablePath.trim()) {
    add(app.executablePath, false);
    for (const companion of scanCompanionExecutables(app.executablePath)) {
      add(companion, false);
    }
  }

  for (const match of liveMatches) {
    if (match.appId !== app.id || !match.executablePath) continue;
    add(match.executablePath, Boolean(opts?.allowNode));
    if (!match.isChild && fs.existsSync(match.executablePath)) {
      for (const companion of scanCompanionExecutables(match.executablePath)) {
        add(companion, false);
      }
    }
  }

  return Array.from(byLower.values());
}

export function selectAutoShieldTargets(
  apps: ProtectedApp[],
  liveMatches: ProcessMatch[] = []
): ProtectedApp[] {
  const liveAppIds = new Set(
    liveMatches.filter((m) => Boolean(m.executablePath)).map((m) => m.appId)
  );
  return apps.filter(
    (a) =>
      a.region !== 'domestic' &&
      a.enabled &&
      a.category !== 'browser' &&
      (Boolean(a.executablePath && a.executablePath.trim()) || liveAppIds.has(a.id))
  );
}

function getPhysicalNonTunLocalIps(): string[] {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    const isTun =
      TUN_IFACE_NAME_RE.test(name) ||
      list.some(
        (item) =>
          !item.internal &&
          item.family === 'IPv4' &&
          (item.address.startsWith('198.18.') || item.address.startsWith('198.19.'))
      );
    if (isTun) continue;

    for (const item of list) {
      if (item.internal) continue;
      if (item.family === 'IPv4') {
        if (!ips.includes(item.address)) ips.push(item.address);
      } else if (item.family === 'IPv6') {
        const lower = item.address.toLowerCase();
        if (/^[23][0-9a-f]{3}:/.test(lower) && !ips.includes(item.address)) {
          ips.push(item.address);
        }
      }
    }
  }
  return ips;
}

export interface FirewallResult {
  ok: boolean;
  active: boolean;
  message: string;
}

export class FirewallManager {
  private activeRuleNames: string[] = [];
  private tripRuleNames: string[] = [];
  private sealedLaunchLockRules = new Map<string, string[]>();
  private autoShieldRulesByExe = new Map<string, { ruleName: string; appId: string; exePath: string }>();
  private disabledAdapters: string[] = [];
  private opQueue: Promise<unknown> = Promise.resolve();
  private execRunner: FirewallExecRunner;

  constructor(execRunner?: FirewallExecRunner) {
    this.execRunner =
      execRunner ||
      ((file, args, options) => execFileAsync(file, args, options as Record<string, unknown>));
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(task, task);
    this.opQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async isWindowsAdmin(): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    try {
      await this.execRunner('net', ['session'], { windowsHide: true });
      return true;
    } catch {
      return false;
    }
  }

  private async addBlockRule(ruleName: string, exePath: string, extraArgs: string[] = []): Promise<void> {
    await this.execRunner(
      'netsh',
      ['advfirewall', 'firewall', 'delete', 'rule', `name=${ruleName}`],
      { windowsHide: true }
    ).catch(() => {});
    await this.execRunner(
      'netsh',
      [
        'advfirewall',
        'firewall',
        'add',
        'rule',
        `name=${ruleName}`,
        'dir=out',
        'action=block',
        `program=${exePath}`,
        ...extraArgs,
        'enable=yes',
      ],
      { windowsHide: true }
    );
  }

  private async deleteRulesByNames(ruleNames: string[]): Promise<void> {
    if (process.platform !== 'win32' || ruleNames.length === 0) return;
    await Promise.all(
      ruleNames.map((ruleName) =>
        this.execRunner(
          'netsh',
          ['advfirewall', 'firewall', 'delete', 'rule', `name=${ruleName}`],
          { windowsHide: true }
        ).catch(() => {})
      )
    );
  }

  private async sweepRulesByPrefix(prefixes: string[]): Promise<void> {
    if (process.platform !== 'win32' || prefixes.length === 0) return;
    const patterns = prefixes.map((p) => `'${p}*'`).join(',');
    await this.execRunner(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Get-NetFirewallRule -DisplayName ${patterns} -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue`,
      ],
      { windowsHide: true, timeout: 8000 }
    ).catch(() => {});
  }

  async sealLaunchLockForApp(app: ProtectedApp): Promise<FirewallResult> {
    return this.enqueue(() => this.sealLaunchLockForAppUnlocked(app));
  }

  private async sealLaunchLockForAppUnlocked(app: ProtectedApp): Promise<FirewallResult> {
    if (app.region === 'domestic') {
      return { ok: false, active: false, message: '免熔断白名单应用不可添加离线锁' };
    }
    const rawPath = (app.executablePath || '').trim();
    if (!rawPath) {
      return {
        ok: false,
        active: false,
        message:
          process.platform === 'darwin'
            ? '请先绑定应用程序路径 (.app) 再开启离线门禁锁'
            : '请先绑定程序路径 (.exe) 再开启离线断网锁',
      };
    }
    if (process.platform !== 'win32') {
      this.sealedLaunchLockRules.set(app.id, []);
      return { ok: true, active: true, message: `已为 ${app.name} 启用冷启动拦截与安全启动门禁` };
    }

    const binaries = collectAppFirewallBinaries(app, [], { allowNode: false });
    if (binaries.length === 0) {
      return { ok: false, active: false, message: '请先绑定有效的程序路径 (.exe) 再开启离线断网锁' };
    }

    const prevRules = this.sealedLaunchLockRules.get(app.id) || [];
    if (prevRules.length > 0) {
      await this.deleteRulesByNames(prevRules);
    }

    const safeId = sanitizeRuleKey(app.id);
    const createdRules: string[] = [];
    try {
      await Promise.all(
        binaries.map(async (exePath) => {
          const ruleName = `${LAUNCH_LOCK_PREFIX}${safeId}_${hashExePath(exePath)}`;
          await this.addBlockRule(ruleName, exePath);
          createdRules.push(ruleName);
        })
      );
      this.sealedLaunchLockRules.set(app.id, createdRules);
      return {
        ok: true,
        active: true,
        message: `已为 ${app.name} 启用系统级离线断网锁（覆盖 ${createdRules.length} 个关联程序）`,
      };
    } catch {
      await this.deleteRulesByNames(createdRules);
      this.sealedLaunchLockRules.delete(app.id);
      return {
        ok: false,
        active: false,
        message: '开启系统级离线断网锁需要以管理员身份运行 CleanKeeper',
      };
    }
  }

  async unsealLaunchLockForApp(appId: string): Promise<void> {
    return this.enqueue(() => this.unsealLaunchLockForAppUnlocked(appId));
  }

  private async unsealLaunchLockForAppUnlocked(appId: string): Promise<void> {
    if (process.platform === 'win32') {
      const safeId = sanitizeRuleKey(appId);
      const tracked = this.sealedLaunchLockRules.get(appId) || [];
      await this.deleteRulesByNames([`${LAUNCH_LOCK_PREFIX}${safeId}`, ...tracked]);
      await this.sweepRulesByPrefix([`${LAUNCH_LOCK_PREFIX}${safeId}_`]);
    }
    this.sealedLaunchLockRules.delete(appId);
  }

  async sealAllLaunchLocks(apps: ProtectedApp[]): Promise<FirewallResult> {
    return this.enqueue(async () => {
      const lockedApps = apps.filter(
        (a) =>
          a.region !== 'domestic' &&
          Boolean(a.launchLocked) &&
          Boolean(a.executablePath && a.executablePath.trim())
      );
      const keepIds = new Set(lockedApps.map((a) => a.id));
      for (const prevId of Array.from(this.sealedLaunchLockRules.keys())) {
        if (!keepIds.has(prevId)) {
          await this.unsealLaunchLockForAppUnlocked(prevId);
        }
      }
      if (lockedApps.length === 0) {
        return { ok: true, active: false, message: '暂无已加锁应用' };
      }

      let okCount = 0;
      for (const app of lockedApps) {
        const res = await this.sealLaunchLockForAppUnlocked(app);
        if (res.ok) okCount += 1;
      }
      if (okCount === 0) {
        return {
          ok: false,
          active: false,
          message: '离线断网锁生效需要以管理员身份运行 CleanKeeper',
        };
      }
      return {
        ok: true,
        active: true,
        message: `已上锁 ${okCount} 个应用的离线断网保护`,
      };
    });
  }

  async unsealAllLaunchLocks(knownAppIds: string[] = []): Promise<void> {
    return this.enqueue(async () => {
      const trackedRules: string[] = [];
      for (const list of this.sealedLaunchLockRules.values()) {
        trackedRules.push(...list);
      }
      for (const id of knownAppIds) {
        trackedRules.push(`${LAUNCH_LOCK_PREFIX}${sanitizeRuleKey(id)}`);
      }
      if (process.platform === 'win32') {
        await this.deleteRulesByNames(trackedRules);
        await this.sweepRulesByPrefix([LAUNCH_LOCK_PREFIX]);
      }
      this.sealedLaunchLockRules.clear();
    });
  }

  async sealAutoShieldApps(
    apps: ProtectedApp[],
    liveMatches: ProcessMatch[] = []
  ): Promise<FirewallResult> {
    return this.enqueue(async () => {
      const targets = selectAutoShieldTargets(apps, liveMatches);
      if (process.platform !== 'win32') {
        this.autoShieldRulesByExe.clear();
        return {
          ok: false,
          active: false,
          message: '当前系统不支持防火墙防呆锁，已使用进程拦截防呆',
        };
      }

      const desiredByExeLower = new Map<string, { appId: string; exePath: string; ruleName: string }>();
      for (const target of targets) {
        const safeId = sanitizeRuleKey(target.id);
        const binaries = collectAppFirewallBinaries(target, liveMatches, {
          allowNode: target.id === 'claude-code',
        });
        for (const exePath of binaries) {
          const lower = exePath.toLowerCase();
          if (!desiredByExeLower.has(lower)) {
            desiredByExeLower.set(lower, {
              appId: target.id,
              exePath,
              ruleName: `${AUTO_SHIELD_PREFIX}${safeId}_${hashExePath(exePath)}`,
            });
          }
        }
      }

      const obsoleteRuleNames: string[] = [];
      for (const [lower, entry] of Array.from(this.autoShieldRulesByExe.entries())) {
        if (!desiredByExeLower.has(lower)) {
          obsoleteRuleNames.push(entry.ruleName);
          this.autoShieldRulesByExe.delete(lower);
        }
      }
      if (obsoleteRuleNames.length > 0) {
        await this.deleteRulesByNames(obsoleteRuleNames);
      }

      if (desiredByExeLower.size === 0) {
        return {
          ok: true,
          active: false,
          message: '暂无可写入防火墙防呆锁的海外应用',
        };
      }

      const missingEntries = Array.from(desiredByExeLower.entries()).filter(
        ([lower]) => !this.autoShieldRulesByExe.has(lower)
      );

      let failedCount = 0;
      await Promise.all(
        missingEntries.map(async ([lower, item]) => {
          try {
            await this.addBlockRule(item.ruleName, item.exePath);
            this.autoShieldRulesByExe.set(lower, item);
          } catch {
            failedCount += 1;
            this.autoShieldRulesByExe.delete(lower);
          }
        })
      );

      const activeAppCount = this.getAutoShieldedAppIds().length;
      const activeBinCount = this.autoShieldRulesByExe.size;
      if (activeBinCount === 0 && failedCount > 0) {
        return {
          ok: false,
          active: false,
          message: '0ms 防火墙断网防呆需要管理员权限，已自动降级为 500ms 进程拦截防呆',
        };
      }

      return {
        ok: activeBinCount > 0,
        active: activeBinCount > 0,
        message: `已为 ${activeAppCount} 个海外应用（${activeBinCount} 个关联进程文件）启用 0ms 防火墙断网防呆`,
      };
    });
  }

  async unsealAutoShieldApps(thorough = false): Promise<void> {
    return this.enqueue(async () => {
      const ruleNames = Array.from(this.autoShieldRulesByExe.values()).map((e) => e.ruleName);
      if (process.platform === 'win32') {
        await this.deleteRulesByNames(ruleNames);
        if (thorough || ruleNames.length > 0) {
          await this.sweepRulesByPrefix([AUTO_SHIELD_PREFIX]);
        }
      }
      this.autoShieldRulesByExe.clear();
    });
  }

  getAutoShieldedAppIds(): string[] {
    return Array.from(new Set(Array.from(this.autoShieldRulesByExe.values()).map((e) => e.appId)));
  }

  hasAutoShieldedExe(exePath: string): boolean {
    return this.autoShieldRulesByExe.has((exePath || '').trim().toLowerCase());
  }

  async cleanupOrphanedSessionRules(): Promise<void> {
    return this.enqueue(async () => {
      await this.sweepRulesByPrefix([RULE_PREFIX, TRIP_RULE_PREFIX, AUTO_SHIELD_PREFIX]);
    });
  }

  getSealedLaunchLockIds(): string[] {
    return Array.from(this.sealedLaunchLockRules.keys());
  }

  async enableHardLock(
    apps: ProtectedApp[],
    liveMatches: ProcessMatch[] = []
  ): Promise<FirewallResult> {
    return this.enqueue(async () => {
      const enabledApps = apps.filter((a) => a.region !== 'domestic' && a.enabled);
      const exeEntries: Array<{ appId: string; exePath: string }> = [];
      const seenExe = new Set<string>();
      for (const app of enabledApps) {
        for (const exePath of collectAppFirewallBinaries(app, liveMatches, { allowNode: false })) {
          const lower = exePath.toLowerCase();
          if (seenExe.has(lower)) continue;
          seenExe.add(lower);
          exeEntries.push({ appId: app.id, exePath });
        }
      }

      if (exeEntries.length === 0) {
        return {
          ok: false,
          active: false,
          message: '严格模式需要至少一个已启用应用具备程序路径',
        };
      }

      if (process.platform === 'win32') {
        await this.disableHardLockUnlocked();
        const physicalLocalIps = getPhysicalNonTunLocalIps();
        if (physicalLocalIps.length === 0) {
          return {
            ok: false,
            active: false,
            message: '未识别到物理直连网卡地址，严格模式改由实时熔断守护',
          };
        }
        const localIpArg = `localip=${physicalLocalIps.join(',')}`;
        try {
          await Promise.all(
            exeEntries.map(async ({ appId, exePath }) => {
              const ruleName = `${RULE_PREFIX}${sanitizeRuleKey(appId)}_${hashExePath(exePath)}`;
              await this.addBlockRule(ruleName, exePath, [
                localIpArg,
                'remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255',
              ]);
              this.activeRuleNames.push(ruleName);
            })
          );
          return {
            ok: true,
            active: true,
            message: `已为 ${exeEntries.length} 个关联程序启用物理网卡直连硬锁（仅允许走 TUN 隧道）`,
          };
        } catch {
          await this.disableHardLockUnlocked();
          return {
            ok: false,
            active: false,
            message: '防火墙硬锁需要管理员权限，当前已降级为轻量模式',
          };
        }
      }

      return { ok: false, active: false, message: '当前系统已使用轻量毫秒级熔断模式' };
    });
  }

  async blockAppsOnTrip(
    apps: ProtectedApp[],
    liveMatches: ProcessMatch[] = []
  ): Promise<FirewallResult> {
    return this.enqueue(async () => {
      if (process.platform !== 'win32') {
        return {
          ok: false,
          active: false,
          message: '当前系统不支持防火墙单应用断网',
        };
      }

      const enabledApps = apps.filter((a) => a.region !== 'domestic' && a.enabled);
      const exeEntries: Array<{ appId: string; exePath: string }> = [];
      const seenExe = new Set<string>();
      const coveredAppIds = new Set<string>();

      for (const app of enabledApps) {
        const binaries = collectAppFirewallBinaries(app, liveMatches, {
          allowNode: app.id === 'claude-code',
        });
        for (const exePath of binaries) {
          const lower = exePath.toLowerCase();
          if (seenExe.has(lower)) continue;
          seenExe.add(lower);
          exeEntries.push({ appId: app.id, exePath });
          coveredAppIds.add(app.id);
        }
      }

      if (exeEntries.length === 0) {
        return {
          ok: false,
          active: false,
          message: '未找到可执行路径，将降级为强杀进程树防泄露',
        };
      }

      await this.clearTripBlocksUnlocked();
      try {
        await Promise.all(
          exeEntries.map(async ({ appId, exePath }) => {
            const ruleName = `${TRIP_RULE_PREFIX}${sanitizeRuleKey(appId)}_${hashExePath(exePath)}`;
            await this.addBlockRule(ruleName, exePath);
            this.tripRuleNames.push(ruleName);
          })
        );
        return {
          ok: true,
          active: true,
          message: `已通过防火墙切断 ${coveredAppIds.size} 个受保护应用（共 ${this.tripRuleNames.length} 个主/子进程程序）全部联网`,
        };
      } catch {
        await this.clearTripBlocksUnlocked();
        return {
          ok: false,
          active: false,
          message: '防火墙单应用断网需要管理员权限',
        };
      }
    });
  }

  async disableSystemNetwork(): Promise<FirewallResult> {
    return this.enqueue(async () => {
      if (process.platform !== 'win32') {
        return { ok: false, active: false, message: '当前系统暂不支持自动断网模式' };
      }
      try {
        const { stdout } = await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            "Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress",
          ],
          { windowsHide: true }
        );
        if (!stdout.trim()) return { ok: false, active: false, message: '未找到活动网卡' };
        const parsed = JSON.parse(stdout);
        const names: string[] = Array.isArray(parsed) ? parsed : [parsed];
        for (const name of names) {
          await execFileAsync(
            'powershell.exe',
            ['-NoProfile', '-Command', `Disable-NetAdapter -Name '${name.replace(/'/g, "''")}' -Confirm:$false`],
            { windowsHide: true }
          );
          this.disabledAdapters.push(name);
        }
        return {
          ok: true,
          active: true,
          message: `已禁用 ${this.disabledAdapters.length} 个活动网卡（整机断网保护，点解除熔断可自动恢复）`,
        };
      } catch {
        return { ok: false, active: false, message: '整机断网需要以管理员身份运行 CleanKeeper' };
      }
    });
  }

  async restoreSystemNetwork(): Promise<void> {
    return this.enqueue(() => this.restoreSystemNetworkUnlocked());
  }

  private async restoreSystemNetworkUnlocked(): Promise<void> {
    if (process.platform !== 'win32' || this.disabledAdapters.length === 0) return;
    for (const name of this.disabledAdapters) {
      try {
        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', `Enable-NetAdapter -Name '${name.replace(/'/g, "''")}' -Confirm:$false`],
          { windowsHide: true }
        );
      } catch {
      }
    }
    this.disabledAdapters = [];
  }

  async clearTripBlocks(): Promise<void> {
    return this.enqueue(() => this.clearTripBlocksUnlocked());
  }

  private async clearTripBlocksUnlocked(): Promise<void> {
    if (process.platform === 'win32') {
      if (this.tripRuleNames.length > 0) {
        await this.deleteRulesByNames(this.tripRuleNames);
        this.tripRuleNames = [];
      }
      await this.sweepRulesByPrefix([TRIP_RULE_PREFIX]);
    }
  }

  async disableHardLock(): Promise<FirewallResult> {
    return this.enqueue(() => this.disableHardLockUnlocked());
  }

  async cleanupAllSessionRulesOnQuit(): Promise<void> {
    return this.enqueue(async () => {
      this.activeRuleNames = [];
      this.tripRuleNames = [];
      this.autoShieldRulesByExe.clear();
      if (process.platform === 'win32') {
        await this.sweepRulesByPrefix([RULE_PREFIX, TRIP_RULE_PREFIX, AUTO_SHIELD_PREFIX]);
      }
      await this.restoreSystemNetworkUnlocked();
    });
  }

  private async disableHardLockUnlocked(): Promise<FirewallResult> {
    if (process.platform === 'win32') {
      const toDelete = [...this.activeRuleNames, ...this.tripRuleNames];
      this.activeRuleNames = [];
      this.tripRuleNames = [];
      if (toDelete.length > 0) {
        await this.deleteRulesByNames(toDelete);
      }
      await this.sweepRulesByPrefix([RULE_PREFIX, TRIP_RULE_PREFIX]);
    }
    await this.restoreSystemNetworkUnlocked();
    return { ok: true, active: false, message: '已解除全部网络封禁与防火墙规则' };
  }

  hasDisabledAdapters(): boolean {
    return this.disabledAdapters.length > 0;
  }

  isActive(): boolean {
    return (
      this.activeRuleNames.length > 0 ||
      this.tripRuleNames.length > 0 ||
      this.disabledAdapters.length > 0
    );
  }
}
