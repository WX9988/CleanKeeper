import { execFile } from 'child_process';
import { promisify } from 'util';
import { ProtectedApp } from '../types';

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

function sanitizeRuleKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function selectAutoShieldTargets(apps: ProtectedApp[]): ProtectedApp[] {
  return apps.filter(
    (a) =>
      a.region !== 'domestic' &&
      a.enabled &&
      a.category !== 'browser' &&
      Boolean(a.executablePath && a.executablePath.trim())
  );
}

export interface FirewallResult {
  ok: boolean;
  active: boolean;
  message: string;
}

export class FirewallManager {
  private activeRuleNames: string[] = [];
  private tripRuleNames: string[] = [];
  private sealedLaunchLockIds = new Set<string>();
  private autoShieldedPaths = new Map<string, string>();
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

  async sealLaunchLockForApp(app: ProtectedApp): Promise<FirewallResult> {
    return this.enqueue(() => this.sealLaunchLockForAppUnlocked(app));
  }

  private async sealLaunchLockForAppUnlocked(app: ProtectedApp): Promise<FirewallResult> {
    if (app.region === 'domestic') {
      return { ok: false, active: false, message: '免熔断白名单应用不可添加离线锁' };
    }
    if (!app.executablePath || !app.executablePath.trim()) {
      return { ok: false, active: false, message: '请先绑定程序路径 (.exe) 再开启离线断网锁' };
    }
    if (process.platform !== 'win32') {
      this.sealedLaunchLockIds.add(app.id);
      return { ok: true, active: true, message: '已启用冷启动拦截与安全启动门禁' };
    }

    const ruleName = `${LAUNCH_LOCK_PREFIX}${sanitizeRuleKey(app.id)}`;
    try {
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
          `program=${app.executablePath}`,
          'enable=yes',
        ],
        { windowsHide: true }
      );
      this.sealedLaunchLockIds.add(app.id);
      return {
        ok: true,
        active: true,
        message: `已为 ${app.name} 启用系统级离线断网锁（未通过 CleanKeeper 体检前彻底禁止联网）`,
      };
    } catch {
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
      const ruleName = `${LAUNCH_LOCK_PREFIX}${sanitizeRuleKey(appId)}`;
      await this.execRunner(
        'netsh',
        ['advfirewall', 'firewall', 'delete', 'rule', `name=${ruleName}`],
        { windowsHide: true }
      ).catch(() => {});
    }
    this.sealedLaunchLockIds.delete(appId);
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
      for (const prevId of Array.from(this.sealedLaunchLockIds)) {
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
      const idsToRemove = new Set<string>([...this.sealedLaunchLockIds, ...knownAppIds]);
      if (process.platform === 'win32') {
        await Promise.all(
          Array.from(idsToRemove).map((id) =>
            this.execRunner(
              'netsh',
              ['advfirewall', 'firewall', 'delete', 'rule', `name=${LAUNCH_LOCK_PREFIX}${sanitizeRuleKey(id)}`],
              { windowsHide: true }
            ).catch(() => {})
          )
        );
        await this.execRunner(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Get-NetFirewallRule -DisplayName '${LAUNCH_LOCK_PREFIX}*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue`,
          ],
          { windowsHide: true, timeout: 8000 }
        ).catch(() => {});
      }
      this.sealedLaunchLockIds.clear();
    });
  }

  async sealAutoShieldApps(apps: ProtectedApp[]): Promise<FirewallResult> {
    return this.enqueue(async () => {
      const targets = selectAutoShieldTargets(apps);
      if (process.platform !== 'win32') {
        this.autoShieldedPaths.clear();
        return {
          ok: false,
          active: false,
          message: '当前系统不支持防火墙防呆锁，已使用进程拦截防呆',
        };
      }

      const targetMap = new Map<string, ProtectedApp>();
      for (const t of targets) {
        targetMap.set(t.id, t);
      }

      for (const prevId of Array.from(this.autoShieldedPaths.keys())) {
        if (!targetMap.has(prevId)) {
          const ruleName = `${AUTO_SHIELD_PREFIX}${sanitizeRuleKey(prevId)}`;
          await this.execRunner(
            'netsh',
            ['advfirewall', 'firewall', 'delete', 'rule', `name=${ruleName}`],
            { windowsHide: true }
          ).catch(() => {});
          this.autoShieldedPaths.delete(prevId);
        }
      }

      if (targets.length === 0) {
        return {
          ok: true,
          active: false,
          message: '暂无可写入防火墙防呆锁的海外应用',
        };
      }

      let failedCount = 0;
      for (const target of targets) {
        const exePath = target.executablePath!.trim();
        if (this.autoShieldedPaths.get(target.id) === exePath) {
          continue;
        }
        const ruleName = `${AUTO_SHIELD_PREFIX}${sanitizeRuleKey(target.id)}`;
        try {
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
              'enable=yes',
            ],
            { windowsHide: true }
          );
          this.autoShieldedPaths.set(target.id, exePath);
        } catch {
          failedCount += 1;
          this.autoShieldedPaths.delete(target.id);
        }
      }

      const activeCount = this.autoShieldedPaths.size;
      if (activeCount === 0 && failedCount > 0) {
        return {
          ok: false,
          active: false,
          message: '0ms 防火墙断网防呆需要管理员权限，已自动降级为 500ms 进程拦截防呆',
        };
      }

      return {
        ok: activeCount > 0,
        active: activeCount > 0,
        message: `已为 ${activeCount} 个海外应用启用 0ms 防火墙断网防呆`,
      };
    });
  }

  async unsealAutoShieldApps(thorough = false): Promise<void> {
    return this.enqueue(async () => {
      const ids = Array.from(this.autoShieldedPaths.keys());
      if (process.platform === 'win32') {
        await Promise.all(
          ids.map((id) =>
            this.execRunner(
              'netsh',
              ['advfirewall', 'firewall', 'delete', 'rule', `name=${AUTO_SHIELD_PREFIX}${sanitizeRuleKey(id)}`],
              { windowsHide: true }
            ).catch(() => {})
          )
        );
        if (thorough) {
          await this.execRunner(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `Get-NetFirewallRule -DisplayName '${AUTO_SHIELD_PREFIX}*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue`,
            ],
            { windowsHide: true, timeout: 8000 }
          ).catch(() => {});
        }
      }
      this.autoShieldedPaths.clear();
    });
  }

  getAutoShieldedAppIds(): string[] {
    return Array.from(this.autoShieldedPaths.keys());
  }

  async cleanupOrphanedSessionRules(): Promise<void> {
    return this.enqueue(async () => {
      if (process.platform !== 'win32') return;
      await this.execRunner(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Get-NetFirewallRule -DisplayName '${RULE_PREFIX}*','${TRIP_RULE_PREFIX}*','${AUTO_SHIELD_PREFIX}*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue`,
        ],
        { windowsHide: true, timeout: 8000 }
      ).catch(() => {});
    });
  }

  getSealedLaunchLockIds(): string[] {
    return Array.from(this.sealedLaunchLockIds);
  }

  async enableHardLock(apps: ProtectedApp[]): Promise<FirewallResult> {
    return this.enqueue(async () => {
      const appsWithPath = apps.filter(
        (a) =>
          a.region !== 'domestic' &&
          a.enabled &&
          a.executablePath &&
          a.executablePath.trim().length > 0
      );

      if (appsWithPath.length === 0) {
        return {
          ok: false,
          active: false,
          message: '严格模式需要至少一个已启用应用具备程序路径',
        };
      }

      if (process.platform === 'win32') {
        await this.disableHardLockUnlocked();
        try {
          for (const app of appsWithPath) {
            const ruleName = `${RULE_PREFIX}${app.id}`;
            await execFileAsync(
              'netsh',
              [
                'advfirewall',
                'firewall',
                'add',
                'rule',
                `name=${ruleName}`,
                'dir=out',
                'action=block',
                `program=${app.executablePath}`,
                'remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255',
                'enable=yes',
              ],
              { windowsHide: true }
            );
            this.activeRuleNames.push(ruleName);
          }
          return {
            ok: true,
            active: true,
            message: `已为 ${this.activeRuleNames.length} 个应用启用防火墙硬锁`,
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

  async blockAppsOnTrip(apps: ProtectedApp[]): Promise<FirewallResult> {
    return this.enqueue(async () => {
      const appsWithPath = apps.filter(
        (a) =>
          a.region !== 'domestic' &&
          a.enabled &&
          a.executablePath &&
          a.executablePath.trim().length > 0
      );
      if (process.platform !== 'win32' || appsWithPath.length === 0) {
        return {
          ok: false,
          active: false,
          message: '未找到可执行路径或系统不支持防火墙单应用断网',
        };
      }

      await this.clearTripBlocksUnlocked();
      try {
        for (const app of appsWithPath) {
          const ruleName = `${TRIP_RULE_PREFIX}${app.id}`;
          await execFileAsync(
            'netsh',
            [
              'advfirewall',
              'firewall',
              'add',
              'rule',
              `name=${ruleName}`,
              'dir=out',
              'action=block',
              `program=${app.executablePath}`,
              'enable=yes',
            ],
            { windowsHide: true }
          );
          this.tripRuleNames.push(ruleName);
        }
        return {
          ok: true,
          active: true,
          message: `已通过防火墙切断 ${this.tripRuleNames.length} 个受保护应用联网（未关闭软件窗口）`,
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
    if (process.platform === 'win32' && this.tripRuleNames.length > 0) {
      for (const ruleName of this.tripRuleNames) {
        try {
          await execFileAsync(
            'netsh',
            ['advfirewall', 'firewall', 'delete', 'rule', `name=${ruleName}`],
            { windowsHide: true }
          );
        } catch {
        }
      }
      this.tripRuleNames = [];
    }
  }

  async disableHardLock(): Promise<FirewallResult> {
    return this.enqueue(() => this.disableHardLockUnlocked());
  }

  private async disableHardLockUnlocked(): Promise<FirewallResult> {
    if (process.platform === 'win32' && this.activeRuleNames.length > 0) {
      for (const ruleName of this.activeRuleNames) {
        try {
          await execFileAsync(
            'netsh',
            ['advfirewall', 'firewall', 'delete', 'rule', `name=${ruleName}`],
            { windowsHide: true }
          );
        } catch {
        }
      }
      this.activeRuleNames = [];
    }
    await this.clearTripBlocksUnlocked();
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
