import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import {
  CleanKeeperConfig,
  GuardEvent,
  GuardStateSnapshot,
  GuardStatus,
  IpInspectionReport,
  LatencySample,
  LaunchLockActionResult,
  ProcessMatch,
  ResetTripResult,
  SafeLaunchResult,
} from '../types';
import {
  checkProxyPortAlive,
  hasActiveTunInterface,
  resolveSystemProxyRoute,
  runIpInspection,
  runtimeFetch,
} from './ipInspector';
import {
  findProtectedProcesses,
  freezeProcessMatches,
  hasFrozenProcesses,
  isProcessFrozen,
  recoverOrphanedFrozenProcesses,
  resumeFrozenProcesses,
  terminateProcessMatches,
} from '../platform/processManager';
import { FirewallManager, isSafeToBlockExe } from '../platform/firewallManager';

function computeInterfaceFingerprint(): string {
  const ifaces = os.networkInterfaces();
  const entries: string[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    for (const item of list) {
      if (item.internal) continue;
      if (item.family === 'IPv4') {
        entries.push(`${name}:${item.address}/${item.netmask}`);
      }
    }
  }
  entries.sort();
  return entries.join('|');
}

export interface GuardEngineDeps {
  firewall?: FirewallManager;
  runInspection?: typeof runIpInspection;
  findProcesses?: typeof findProtectedProcesses;
  terminateProcesses?: typeof terminateProcessMatches;
  freezeProcesses?: typeof freezeProcessMatches;
  resumeFrozenProcesses?: typeof resumeFrozenProcesses;
  recoverOrphanedFrozen?: typeof recoverOrphanedFrozenProcesses;
  isProcessFrozen?: typeof isProcessFrozen;
  hasFrozenProcesses?: typeof hasFrozenProcesses;
  skipBackgroundTimers?: boolean;
}

export class GuardEngine extends EventEmitter {
  private status: GuardStatus = 'idle';
  private startedAt: string | null = null;
  private lastReport: IpInspectionReport | null = null;
  private activeProcesses: ProcessMatch[] = [];
  private lastTripReason: string | null = null;
  private events: GuardEvent[] = [];
  private latencyHistory: LatencySample[] = [];
  private firewall: FirewallManager;
  private runInspectionFn: typeof runIpInspection;
  private findProcessesFn: typeof findProtectedProcesses;
  private terminateProcessesFn: typeof terminateProcessMatches;
  private freezeProcessesFn: typeof freezeProcessMatches;
  private resumeFrozenProcessesFn: typeof resumeFrozenProcesses;
  private recoverOrphanedFrozenFn: typeof recoverOrphanedFrozenProcesses;
  private isProcessFrozenFn: typeof isProcessFrozen;
  private hasFrozenProcessesFn: typeof hasFrozenProcesses;

  private ipTimer: NodeJS.Timeout | null = null;
  private fastWatchTimer: NodeJS.Timeout | null = null;
  private procTimer: NodeJS.Timeout | null = null;
  private waitingProxyTimer: NodeJS.Timeout | null = null;
  private trippedRecoveryTimer: NodeJS.Timeout | null = null;
  private autoShieldWatchdogTimer: NodeJS.Timeout | null = null;
  private idleLockTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private liveInspectTimer: NodeJS.Timeout | null = null;
  private notifiedLockedPids = new Set<string>();
  private autoShieldNotifiedPids = new Set<string>();
  private autoShieldToastShownForDrop = false;
  private autoShieldInFlight = false;
  private autoShieldActive = false;
  private manualEmergencyTrip = false;
  private lastHeartbeatWasOffline = false;
  private consecutiveHeartbeatMisses = 0;
  private consecutiveNoIpFailures = 0;
  private guardLogPath: string | null = null;
  private isAdminPrivileged = false;
  private adminChecked = false;
  private baselineIfaceFingerprint = '';
  private baselineProxyRoute = '';
  private lastObservedProxyRoute = '';
  private inspectionInFlight = false;
  private inspectionSeq = 0;
  private heartbeatInFlight = false;
  private windowVisible = false;
  private disposed = false;
  private lastHeartbeatCfIp: string | null = null;
  private lastHeartbeatTriggerIp: string | null = null;
  private lastHeartbeatTriggerAt = 0;

  constructor(private getConfig: () => CleanKeeperConfig, deps?: GuardEngineDeps) {
    super();
    this.firewall = deps?.firewall || new FirewallManager();
    this.runInspectionFn = deps?.runInspection || runIpInspection;
    this.findProcessesFn = deps?.findProcesses || findProtectedProcesses;
    this.terminateProcessesFn = deps?.terminateProcesses || terminateProcessMatches;
    this.freezeProcessesFn = deps?.freezeProcesses || freezeProcessMatches;
    this.resumeFrozenProcessesFn = deps?.resumeFrozenProcesses || resumeFrozenProcesses;
    this.recoverOrphanedFrozenFn = deps?.recoverOrphanedFrozen || recoverOrphanedFrozenProcesses;
    this.isProcessFrozenFn = deps?.isProcessFrozen || isProcessFrozen;
    this.hasFrozenProcessesFn = deps?.hasFrozenProcesses || hasFrozenProcesses;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const electronMod = require('electron') as { app?: { getPath?: (name: string) => string } };
      if (electronMod?.app?.getPath) {
        this.guardLogPath = path.join(electronMod.app.getPath('userData'), 'cleankeeper-guard.log');
      }
    } catch {
      this.guardLogPath = null;
    }
    if (!deps?.skipBackgroundTimers) {
      this.startLatencyHeartbeat();
      this.startIdleLockWatcher();
      void this.refreshAdminPrivilege();
    }
  }

  private async refreshAdminPrivilege(): Promise<boolean> {
    const prev = this.isAdminPrivileged;
    this.isAdminPrivileged =
      process.platform === 'win32' ? await this.firewall.isWindowsAdmin() : false;
    this.adminChecked = true;
    if (prev !== this.isAdminPrivileged) {
      this.emit('state', this.getSnapshot());
    }
    return this.isAdminPrivileged;
  }

  shouldAutoShieldNow(): boolean {
    if (this.disposed) return false;
    const cfg = this.getConfig();
    return (
      cfg.policy.blockOverseasWhenNoProxy !== false &&
      this.status !== 'watching' &&
      Boolean(this.lastReport) &&
      (this.lastReport!.detectedProxyState === 'no_proxy' || !this.lastReport!.tunActive)
    );
  }

  private startAutoShieldWatchdog() {
    if (this.autoShieldWatchdogTimer) return;
    void this.runAutoShieldWatchdogTick();
    this.autoShieldWatchdogTimer = setInterval(() => {
      void this.runAutoShieldWatchdogTick();
    }, 500);
  }

  private stopAutoShieldWatchdog() {
    if (this.autoShieldWatchdogTimer) {
      clearInterval(this.autoShieldWatchdogTimer);
      this.autoShieldWatchdogTimer = null;
    }
  }

  private async runAutoShieldWatchdogTick() {
    if (this.autoShieldInFlight) return;
    if (!this.shouldAutoShieldNow()) {
      this.stopAutoShieldWatchdog();
      this.autoShieldNotifiedPids.clear();
      return;
    }

    this.autoShieldInFlight = true;
    try {
      const cfg = this.getConfig();
      const targetApps = cfg.apps.filter(
        (a) => a.region !== 'domestic' && a.enabled && a.category !== 'browser'
      );
      if (targetApps.length === 0) {
        this.autoShieldNotifiedPids.clear();
        return;
      }

      const matches = await this.findProcessesFn(targetApps);
      if (!this.shouldAutoShieldNow()) {
        this.autoShieldNotifiedPids.clear();
        return;
      }
      if (matches.length === 0) {
        this.autoShieldNotifiedPids.clear();
        return;
      }

      if (process.platform === 'win32' && this.isAdminPrivileged) {
        const hasUnshieldedExe = matches.some(
          (m) =>
            m.executablePath &&
            isSafeToBlockExe(m.executablePath, { allowNode: m.appId === 'claude-code' }) &&
            !this.firewall.hasAutoShieldedExe(m.executablePath)
        );
        if (hasUnshieldedExe && !this.disposed) {
          await this.firewall.sealAutoShieldApps(cfg.apps, matches);
        }
      }

      const activeKeys = new Set(matches.map((m) => `${m.appId}:${m.pid}`));
      for (const k of Array.from(this.autoShieldNotifiedPids)) {
        if (!activeKeys.has(k)) this.autoShieldNotifiedPids.delete(k);
      }

      const fresh = matches.filter(
        (m) => !this.autoShieldNotifiedPids.has(`${m.appId}:${m.pid}`)
      );
      if (fresh.length === 0) return;

      const shieldedSet = new Set(this.firewall.getAutoShieldedAppIds());
      const shieldedFresh: ProcessMatch[] = [];
      const unshieldedFresh: ProcessMatch[] = [];

      for (const m of fresh) {
        this.autoShieldNotifiedPids.add(`${m.appId}:${m.pid}`);
        if (shieldedSet.has(m.appId)) {
          shieldedFresh.push(m);
        } else {
          unshieldedFresh.push(m);
        }
      }

      const useMacFreeze =
        process.platform === 'darwin' && (cfg.policy.tripAction || 'firewall_block') === 'firewall_block';

      if (unshieldedFresh.length > 0) {
        if (useMacFreeze) {
          const toFreeze = unshieldedFresh.filter((m) => !this.isProcessFrozenFn(m.pid));
          if (toFreeze.length > 0) {
            await this.freezeProcessesFn(toFreeze);
            const appNames = Array.from(new Set(toFreeze.map((m) => m.appName))).join('、');
            const msg = `暂未开启代理，已冻结 ${appNames} 暂停联网（保留窗口不丢数据），请先开启代理后自动解冻`;
            if (!this.autoShieldToastShownForDrop) {
              this.autoShieldToastShownForDrop = true;
              this.pushEvent('warn', msg);
              this.emit('auto-shield-blocked', msg);
            }
          }
        } else {
          await this.terminateProcessesFn(unshieldedFresh);
          const appNames = Array.from(new Set(unshieldedFresh.map((m) => m.appName))).join('、');
          const msg = `暂未开启代理，已拦截 ${appNames} 启动以防封号，请先开启代理`;
          if (!this.autoShieldToastShownForDrop) {
            this.autoShieldToastShownForDrop = true;
            this.pushEvent('warn', msg);
            this.emit('auto-shield-blocked', msg);
          }
        }
      }

      if (shieldedFresh.length > 0) {
        const appNames = Array.from(new Set(shieldedFresh.map((m) => m.appName))).join('、');
        const msg = `暂未开启代理，${appNames} 已被 0ms 防火墙断网防呆拦截，请先开启代理后再使用`;
        if (!this.autoShieldToastShownForDrop) {
          this.autoShieldToastShownForDrop = true;
          this.pushEvent('warn', msg);
          this.emit('auto-shield-blocked', msg);
        }
      }
    } finally {
      this.autoShieldInFlight = false;
    }
  }

  async syncAutoShield(): Promise<void> {
    if (this.disposed) return;
    if (this.shouldAutoShieldNow()) {
      if (!this.adminChecked) {
        await this.refreshAdminPrivilege();
      }
      if (this.disposed || !this.shouldAutoShieldNow()) return;
      if (process.platform === 'win32' && this.isAdminPrivileged) {
        const cfg = this.getConfig();
        const liveMatches = await this.findProcessesFn(cfg.apps).catch(() => []);
        if (this.disposed || !this.shouldAutoShieldNow()) return;
        await this.firewall.sealAutoShieldApps(cfg.apps, liveMatches);
      } else if (this.firewall.getAutoShieldedAppIds().length > 0) {
        await this.firewall.unsealAutoShieldApps(false);
      }
      this.startAutoShieldWatchdog();
      if (!this.autoShieldActive) {
        this.autoShieldActive = true;
        const useMacFreeze =
          process.platform === 'darwin' &&
          (this.getConfig().policy.tripAction || 'firewall_block') === 'firewall_block';
        this.pushEvent(
          'info',
          this.isAdminPrivileged
            ? '未检测到代理开启，已启用 0ms 防火墙断网防呆'
            : useMacFreeze
            ? '未检测到代理开启，已启用 macOS 进程树冻结防呆（不关窗）'
            : '未检测到代理开启，已启用 500ms 进程拦截防呆'
        );
      } else {
        this.emit('state', this.getSnapshot());
      }
    } else {
      this.stopAutoShieldWatchdog();
      this.autoShieldNotifiedPids.clear();
      this.autoShieldToastShownForDrop = false;
      const hadFrozen = this.hasFrozenProcessesFn();
      if (hadFrozen) {
        await this.resumeFrozenProcessesFn({ restoreWindows: true });
      }
      const hadShield =
        this.autoShieldActive || this.firewall.getAutoShieldedAppIds().length > 0 || hadFrozen;
      if (hadShield) {
        await this.firewall.unsealAutoShieldApps(false);
        this.autoShieldActive = false;
        this.emit('state', this.getSnapshot());
      }
    }
  }

  private startWaitingProxyTimer() {
    if (this.waitingProxyTimer) return;
    this.waitingProxyTimer = setInterval(() => {
      if (this.status !== 'waiting_proxy' || this.inspectionInFlight) return;
      void this.inspectNow(true, { silent: true });
    }, 5000);
  }

  private stopWaitingProxyTimer() {
    if (this.waitingProxyTimer) {
      clearInterval(this.waitingProxyTimer);
      this.waitingProxyTimer = null;
    }
  }

  private startTrippedRecoveryTimer() {
    if (this.trippedRecoveryTimer) return;
    this.trippedRecoveryTimer = setInterval(() => {
      if (
        this.status !== 'tripped' ||
        this.manualEmergencyTrip ||
        this.firewall.hasDisabledAdapters() ||
        this.inspectionInFlight
      ) {
        return;
      }
      void this.inspectNow(true, { silent: true });
    }, 4000);
  }

  private stopTrippedRecoveryTimer() {
    if (this.trippedRecoveryTimer) {
      clearInterval(this.trippedRecoveryTimer);
      this.trippedRecoveryTimer = null;
    }
  }

  private startIdleLockWatcher() {
    if (this.idleLockTimer) return;
    this.idleLockTimer = setInterval(() => {
      void this.checkIdleLockedProcesses();
    }, 3000);
  }

  private async checkIdleLockedProcesses() {
    if (this.status === 'watching') {
      if (this.notifiedLockedPids.size > 0) this.notifiedLockedPids.clear();
      return;
    }
    const cfg = this.getConfig();
    const lockedApps = cfg.apps.filter(
      (a) => a.region !== 'domestic' && Boolean(a.launchLocked)
    );
    if (lockedApps.length === 0) return;

    const matches = await this.findProcessesFn(
      lockedApps.map((a) => ({ ...a, enabled: true }))
    );
    if (matches.length === 0) {
      this.notifiedLockedPids.clear();
      return;
    }

    const fresh = matches.filter((m) => !this.notifiedLockedPids.has(`${m.appId}:${m.pid}`));
    if (fresh.length === 0) return;
    for (const m of fresh) {
      this.notifiedLockedPids.add(`${m.appId}:${m.pid}`);
    }

    const appNames = Array.from(new Set(fresh.map((m) => m.appName))).join('、');
    if (process.platform === 'darwin') {
      const useMacFreeze = (cfg.policy.tripAction || 'firewall_block') === 'firewall_block';
      if (useMacFreeze) {
        const toFreeze = fresh.filter((m) => !this.isProcessFrozenFn(m.pid));
        if (toFreeze.length > 0) {
          await this.freezeProcessesFn(toFreeze);
          const msg = `已冻结 ${appNames}（当前未开启守护，保留窗口不丢数据），开启守护后自动解冻`;
          this.pushEvent('warn', msg);
          this.emit('launch-blocked', msg);
        }
      } else {
        await this.terminateProcessesFn(fresh);
        const msg = `已拦截 ${appNames} 冷启动（当前未开启守护），请先通过 CleanKeeper 体检后安全启动`;
        this.pushEvent('warn', msg);
        this.emit('launch-blocked', msg);
      }
    } else {
      const msg = `${appNames} 已处于离线断网锁保护中（已阻断直连），请通过 CleanKeeper 体检或安全启动放行`;
      this.pushEvent('warn', msg);
      this.emit('launch-blocked', msg);
    }
  }

  setWindowVisible(visible: boolean) {
    const prev = this.windowVisible;
    this.windowVisible = visible;
    if (visible) {
      this.startLiveInspectTimer();
      if (!prev && this.lastReport && this.status !== 'watching' && !this.inspectionInFlight) {
        const lastCheckedMs = new Date(this.lastReport.checkedAt).getTime();
        if (!Number.isFinite(lastCheckedMs) || Date.now() - lastCheckedMs >= 10_000) {
          void this.inspectNow(false, { silent: true });
        }
      }
    } else {
      this.stopLiveInspectTimer();
    }
  }

  dispose() {
    this.disposed = true;
    this.stopTimers();
    this.stopAutoShieldWatchdog();
    this.stopLiveInspectTimer();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.idleLockTimer) {
      clearInterval(this.idleLockTimer);
      this.idleLockTimer = null;
    }
  }

  async cleanupOnQuit(): Promise<void> {
    this.disposed = true;
    this.stopTimers();
    this.stopAutoShieldWatchdog();
    this.stopLiveInspectTimer();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.idleLockTimer) {
      clearInterval(this.idleLockTimer);
      this.idleLockTimer = null;
    }
    this.status = 'idle';
    this.startedAt = null;
    this.lastTripReason = null;
    this.autoShieldActive = false;
    this.autoShieldNotifiedPids.clear();
    await this.resumeFrozenProcessesFn({ restoreWindows: true }).catch(() => {});
    await this.firewall.cleanupAllSessionRulesOnQuit().catch(() => {});
    await this.firewall.sealAllLaunchLocks(this.getConfig().apps).catch(() => {});
  }

  private startLiveInspectTimer() {
    if (this.liveInspectTimer) return;
    this.liveInspectTimer = setInterval(() => {
      if (
        !this.windowVisible ||
        this.status === 'watching' ||
        this.status === 'waiting_proxy' ||
        this.inspectionInFlight
      ) {
        return;
      }
      void this.inspectNow(false, { silent: true });
    }, 10_000);
  }

  private stopLiveInspectTimer() {
    if (this.liveInspectTimer) {
      clearInterval(this.liveInspectTimer);
      this.liveInspectTimer = null;
    }
  }

  private startLatencyHeartbeat() {
    if (this.heartbeatTimer) return;
    void this.sampleLatencyOnce();
    this.heartbeatTimer = setInterval(() => {
      void this.sampleLatencyOnce();
    }, 2500);
  }

  private async sampleLatencyOnce() {
    if (this.heartbeatInFlight) return;
    this.heartbeatInFlight = true;
    let ms: number | null = null;
    let newCfIp: string | null = null;
    try {
      const urls = [
        'https://www.cloudflare.com/cdn-cgi/trace',
        'https://1.1.1.1/cdn-cgi/trace',
      ];
      for (const url of urls) {
        const start = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const res = await runtimeFetch(url, {
            method: 'GET',
            signal: controller.signal,
            headers: { 'User-Agent': 'CleanKeeper/1.1.0' },
          });
          ms = Date.now() - start;
          if (res.ok) {
            const text = await res.text();
            for (const line of text.split('\n')) {
              if (line.startsWith('ip=')) {
                const parsed = line.slice(3).trim();
                if (parsed) newCfIp = parsed;
                break;
              }
            }
            break;
          }
        } catch {
          ms = null;
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      this.heartbeatInFlight = false;
    }

    const sample: LatencySample = {
      timestamp: new Date().toLocaleTimeString(),
      ms,
    };
    this.latencyHistory = [...this.latencyHistory.slice(-29), sample];
    this.emit('state', this.getSnapshot());

    const currentProxyRoute = await resolveSystemProxyRoute();
    const proxyRouteChanged = Boolean(
      this.lastObservedProxyRoute && currentProxyRoute !== this.lastObservedProxyRoute
    );
    this.lastObservedProxyRoute = currentProxyRoute;

    if (newCfIp) {
      this.consecutiveHeartbeatMisses = 0;
      const recoveredFromOffline = this.lastHeartbeatWasOffline;
      this.lastHeartbeatWasOffline = false;
      const prevHeartbeatIp = this.lastHeartbeatCfIp;
      const reportCfIp = this.lastReport?.cloudflareIp || null;
      const heartbeatChanged = Boolean(prevHeartbeatIp && newCfIp !== prevHeartbeatIp);
      const differsFromReport = Boolean(reportCfIp && newCfIp !== reportCfIp);
      const proxyJustAppeared = Boolean(
        !reportCfIp && this.lastReport?.detectedProxyState === 'no_proxy'
      );
      const tunStateChanged = Boolean(
        this.lastReport && hasActiveTunInterface() !== this.lastReport.tunActive
      );
      const needsTrippedRecoveryCheck =
        this.status === 'tripped' && !this.manualEmergencyTrip && !this.firewall.hasDisabledAdapters();
      this.lastHeartbeatCfIp = newCfIp;

      if (
        heartbeatChanged ||
        differsFromReport ||
        proxyJustAppeared ||
        tunStateChanged ||
        recoveredFromOffline ||
        proxyRouteChanged ||
        needsTrippedRecoveryCheck
      ) {
        const now = Date.now();
        const samePending = this.inspectionInFlight && this.lastHeartbeatTriggerIp === newCfIp;
        const cooledDown =
          this.lastHeartbeatTriggerIp === newCfIp &&
          now - this.lastHeartbeatTriggerAt <
            (heartbeatChanged || tunStateChanged || recoveredFromOffline || proxyRouteChanged
              ? 1200
              : 4000);
        if (!samePending && !cooledDown) {
          this.lastHeartbeatTriggerIp = newCfIp;
          this.lastHeartbeatTriggerAt = now;
          void this.inspectNow(true, { silent: this.status !== 'watching' });
        }
      }
    } else {
      this.consecutiveHeartbeatMisses += 1;
      if (this.consecutiveHeartbeatMisses >= 2) {
        this.lastHeartbeatWasOffline = true;
      }
      if (proxyRouteChanged && !this.inspectionInFlight) {
        void this.inspectNow(true, { silent: this.status !== 'watching' });
      }
    }
  }

  private appendGuardLog(level: GuardEvent['level'], message: string) {
    if (!this.guardLogPath) return;
    try {
      if (fs.existsSync(this.guardLogPath)) {
        const st = fs.statSync(this.guardLogPath);
        if (st.size > 200 * 1024) {
          const tail = fs.readFileSync(this.guardLogPath, 'utf-8').slice(-80 * 1024);
          fs.writeFileSync(this.guardLogPath, tail, 'utf-8');
        }
      }
      fs.appendFileSync(
        this.guardLogPath,
        `[${new Date().toISOString()}] [${this.status}] [${level}] ${message}\n`,
        'utf-8'
      );
    } catch {
    }
  }

  private pushEvent(level: GuardEvent['level'], message: string) {
    const ev: GuardEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString(),
      level,
      message,
    };
    this.events = [ev, ...this.events].slice(0, 80);
    this.appendGuardLog(level, message);
    this.emit('state', this.getSnapshot());
  }

  getSnapshot(): GuardStateSnapshot {
    return {
      status: this.status,
      startedAt: this.startedAt,
      platform: process.platform,
      firewallActive: this.firewall.isActive() || this.hasFrozenProcessesFn(),
      isAdminPrivileged: this.isAdminPrivileged,
      sealedLaunchLockIds: this.firewall.getSealedLaunchLockIds(),
      autoShieldedAppIds: this.firewall.getAutoShieldedAppIds(),
      lastReport: this.lastReport,
      activeProcesses: this.activeProcesses,
      lastTripReason: this.lastTripReason,
      events: this.events,
      latencyHistory: this.latencyHistory,
    };
  }

  async inspectNow(
    forceRefresh = false,
    opts?: { silent?: boolean }
  ): Promise<IpInspectionReport> {
    if (!forceRefresh && this.inspectionInFlight && this.lastReport) {
      return this.lastReport;
    }
    const seq = ++this.inspectionSeq;
    this.inspectionInFlight = true;
    try {
      const cfg = this.getConfig();
      const prevReport = this.lastReport;
      const report = await this.runInspectionFn(cfg.policy, forceRefresh);
      if (this.disposed || seq !== this.inspectionSeq) {
        return this.lastReport || report;
      }
      if (report.defaultIp) {
        this.consecutiveNoIpFailures = 0;
      } else if (
        this.status === 'watching' &&
        (hasActiveTunInterface() || (await resolveSystemProxyRoute()) !== 'DIRECT')
      ) {
        this.consecutiveNoIpFailures += 1;
        if (this.consecutiveNoIpFailures < 2) {
          this.pushEvent('info', '海外线路短暂超时，2 秒后自动复检确认');
          setTimeout(() => {
            if (this.status === 'watching' && !this.inspectionInFlight) {
              void this.inspectNow(false, { silent: true });
            }
          }, 2000);
          return this.lastReport || report;
        }
      }

      this.lastReport = report;
      if (report.cloudflareIp) {
        this.lastHeartbeatCfIp = report.cloudflareIp;
        if (this.lastHeartbeatTriggerIp === report.cloudflareIp) {
          this.lastHeartbeatTriggerIp = null;
        }
      }

      const unchanged =
        Boolean(prevReport) &&
        prevReport!.defaultIp === report.defaultIp &&
        prevReport!.countryCode === report.countryCode &&
        prevReport!.verdict === report.verdict &&
        prevReport!.purityScore === report.purityScore &&
        prevReport!.detectedProxyState === report.detectedProxyState;

      if (!opts?.silent || !unchanged) {
        this.pushEvent(
          report.verdict === 'clean'
            ? 'success'
            : report.verdict === 'caution'
            ? 'warn'
            : 'danger',
          report.defaultIp
            ? `体检完成：${report.defaultIp} (${report.countryCode || '??'}) · 评分 ${report.purityScore}`
            : '体检异常：无法获取公网出口 IP'
        );
      }

      if (this.status === 'waiting_proxy') {
        if (
          (report.detectedProxyState === 'rule' || report.detectedProxyState === 'global') &&
          !this.findPolicyViolation(report)
        ) {
          await this.enterWatchingWithReport(report, 'waiting_proxy');
          return report;
        }
        await this.syncAutoShield();
      } else if (this.status === 'tripped') {
        if (
          !this.manualEmergencyTrip &&
          !this.firewall.hasDisabledAdapters() &&
          (report.detectedProxyState === 'rule' || report.detectedProxyState === 'global') &&
          !this.findPolicyViolation(report)
        ) {
          await this.enterWatchingWithReport(report, 'tripped');
          return report;
        }
        await this.syncAutoShield();
      } else if (this.status === 'watching') {
        await this.evaluateReport(report);
      } else {
        await this.syncAutoShield();
      }

      this.emit('state', this.getSnapshot());
      return report;
    } finally {
      if (seq === this.inspectionSeq) {
        this.inspectionInFlight = false;
      }
    }
  }

  async refreshProcesses(): Promise<ProcessMatch[]> {
    const cfg = this.getConfig();
    this.activeProcesses = await this.findProcessesFn(cfg.apps);
    this.emit('state', this.getSnapshot());
    return this.activeProcesses;
  }

  private async enterWatchingWithReport(
    report: IpInspectionReport,
    autoSource: false | 'waiting_proxy' | 'tripped' = false
  ): Promise<GuardStateSnapshot> {
    const cfg = this.getConfig();
    this.stopTimers();
    this.stopAutoShieldWatchdog();
    this.autoShieldNotifiedPids.clear();
    this.autoShieldToastShownForDrop = false;
    this.autoShieldActive = false;
    this.manualEmergencyTrip = false;

    if (this.firewall.isActive()) {
      await this.firewall.disableHardLock();
    }
    if (this.hasFrozenProcessesFn()) {
      const resumed = await this.resumeFrozenProcessesFn({ restoreWindows: true });
      if (resumed.resumed > 0) {
        this.pushEvent('success', `已自动解冻唤醒 ${resumed.resumed} 个受保护进程，应用已恢复联网`);
      }
    }
    await this.firewall.unsealAutoShieldApps(false);
    await this.firewall.unsealAllLaunchLocks(cfg.apps.map((a) => a.id));

    if (cfg.policy.mode === 'strict') {
      const liveMatches = await this.findProcessesFn(cfg.apps).catch(() => []);
      const fwRes = await this.firewall.enableHardLock(cfg.apps, liveMatches);
      this.pushEvent(fwRes.ok ? 'success' : 'warn', fwRes.message);
    }

    this.baselineIfaceFingerprint = computeInterfaceFingerprint();
    this.baselineProxyRoute = await resolveSystemProxyRoute();
    this.lastObservedProxyRoute = this.baselineProxyRoute;
    this.status = 'watching';
    this.startedAt = new Date().toISOString();
    this.lastTripReason = null;

    if (autoSource === 'tripped') {
      const readyMsg = '代理网络已恢复纯净，CleanKeeper 已自动解除熔断并继续护航';
      this.pushEvent('success', readyMsg);
      this.emit('proxy-ready', readyMsg, 'tripped');
    } else if (autoSource === 'waiting_proxy') {
      const readyMsg = '代理已就绪，CleanKeeper 已自动开始护航';
      this.pushEvent('success', readyMsg);
      this.emit('proxy-ready', readyMsg, 'waiting_proxy');
    } else {
      this.pushEvent(
        'success',
        `守护已启动 · 出口 ${report.defaultIp} (${report.countryCode || '??'})`
      );
    }

    this.fastWatchTimer = setInterval(() => {
      void this.runFastCheck();
    }, 1500);

    void this.refreshProcesses();
    this.procTimer = setInterval(() => {
      void this.refreshProcesses();
    }, 3000);

    const intervalMs = Math.max(5, cfg.policy.checkIntervalSec) * 1000;
    this.ipTimer = setInterval(() => {
      void this.inspectNow(false);
    }, intervalMs);

    this.emit('state', this.getSnapshot());
    return this.getSnapshot();
  }

  async startWatching(): Promise<GuardStateSnapshot> {
    const cfg = this.getConfig();
    this.stopTimers();
    this.lastTripReason = null;

    this.pushEvent('info', '正在执行启动前网络体检...');
    const report = await this.runInspectionFn(cfg.policy, false);
    this.lastReport = report;

    if (report.detectedProxyState === 'no_proxy' || !report.tunActive) {
      this.status = 'waiting_proxy';
      this.startedAt = null;
      this.lastTripReason = null;
      await this.firewall.sealAllLaunchLocks(cfg.apps);
      await this.syncAutoShield();
      this.startWaitingProxyTimer();
      this.pushEvent(
        'warn',
        report.detectedProxyState === 'no_proxy'
          ? '暂未检测到代理与虚拟网卡 (TUN) 开启，已进入待命拦截状态（开启后自动进入守护）'
          : '检测到仅开启系统代理、未开启虚拟网卡 (TUN) · 为防 UDP/命令行泄露暂不放行，开启 TUN 后自动进入守护'
      );
      this.emit('state', this.getSnapshot());
      return this.getSnapshot();
    }

    const violation = this.findPolicyViolation(report);
    if (violation) {
      this.status = 'tripped';
      this.manualEmergencyTrip = false;
      this.startedAt = null;
      this.lastTripReason = `启动前体检未通过：${violation}`;
      this.pushEvent('danger', this.lastTripReason);
      await this.firewall.sealAllLaunchLocks(cfg.apps);
      await this.executeKillSwitch(this.lastTripReason);
      await this.syncAutoShield();
      this.startTrippedRecoveryTimer();
      this.emit('state', this.getSnapshot());
      return this.getSnapshot();
    }

    return this.enterWatchingWithReport(report, false);
  }

  async stopWatching(): Promise<GuardStateSnapshot> {
    const wasWaiting = this.status === 'waiting_proxy';
    this.stopTimers();
    if (this.firewall.isActive()) {
      const res = await this.firewall.disableHardLock();
      this.pushEvent('info', res.message);
    }
    if (this.hasFrozenProcessesFn()) {
      const resumed = await this.resumeFrozenProcessesFn({ restoreWindows: true });
      if (resumed.resumed > 0) {
        this.pushEvent('info', `已解冻唤醒 ${resumed.resumed} 个受保护进程`);
      }
    }
    this.status = 'idle';
    this.startedAt = null;
    this.lastTripReason = null;
    await this.firewall.sealAllLaunchLocks(this.getConfig().apps);
    await this.syncAutoShield();
    this.pushEvent('info', wasWaiting ? '已停止等待代理，恢复待机' : '网络守护已停止');
    this.emit('state', this.getSnapshot());
    return this.getSnapshot();
  }

  async syncLaunchLocks(cleanOrphanSessionRules = false): Promise<void> {
    if (cleanOrphanSessionRules && this.status === 'idle') {
      await this.recoverOrphanedFrozenFn().catch(() => 0);
      await this.firewall.cleanupOrphanedSessionRules();
    }
    const cfg = this.getConfig();
    if (this.status === 'watching') {
      await this.firewall.unsealAllLaunchLocks(cfg.apps.map((a) => a.id));
    } else {
      await this.firewall.sealAllLaunchLocks(cfg.apps);
    }
    await this.syncAutoShield();
    this.emit('state', this.getSnapshot());
  }

  async syncAfterConfigUpdate(): Promise<void> {
    const cfg = this.getConfig();
    if (this.status === 'watching') {
      if (cfg.policy.mode === 'strict') {
        const liveMatches = await this.findProcessesFn(cfg.apps).catch(() => []);
        await this.firewall.enableHardLock(cfg.apps, liveMatches);
      } else if (this.firewall.isActive()) {
        await this.firewall.disableHardLock();
      }
    }
    await this.syncLaunchLocks();
    await this.refreshProcesses();
  }

  async toggleAppLaunchLock(
    appId: string,
    locked: boolean,
    saveConfigFn: (next: CleanKeeperConfig) => CleanKeeperConfig,
    executablePath?: string
  ): Promise<LaunchLockActionResult> {
    const cfg = this.getConfig();
    const target = cfg.apps.find((a) => a.id === appId);
    if (!target) {
      return {
        ok: false,
        locked: false,
        message: '未找到该应用',
        config: cfg,
        snapshot: this.getSnapshot(),
      };
    }
    if (target.region === 'domestic') {
      return {
        ok: false,
        locked: false,
        message: '免熔断应用不可加锁',
        config: cfg,
        snapshot: this.getSnapshot(),
      };
    }

    const resolvedPath = (executablePath || target.executablePath || '').trim();
    if (locked && !resolvedPath) {
      return {
        ok: false,
        locked: false,
        message:
          process.platform === 'darwin'
            ? '请先选择该应用的程序路径 (.app) 再开启离线门禁锁'
            : '请先选择该应用的程序路径 (.exe) 再开启离线断网锁',
        config: cfg,
        snapshot: this.getSnapshot(),
      };
    }

    let actionMsg = '';
    if (locked) {
      if (this.status === 'watching') {
        if (process.platform === 'win32') {
          const isAdmin = await this.firewall.isWindowsAdmin();
          if (!isAdmin) {
            return {
              ok: false,
              locked: false,
              message: '开启系统级离线断网锁需要以管理员身份运行 CleanKeeper',
              config: cfg,
              snapshot: this.getSnapshot(),
            };
          }
        }
        actionMsg = `已为 ${target.name} 开启离线断网锁（当前守护中已放行，退出或暂停守护后自动上锁）`;
      } else {
        const res = await this.firewall.sealLaunchLockForApp({
          ...target,
          executablePath: resolvedPath,
        });
        if (!res.ok) {
          return {
            ok: false,
            locked: false,
            message: res.message,
            config: cfg,
            snapshot: this.getSnapshot(),
          };
        }
        actionMsg = res.message;
      }
    } else {
      await this.firewall.unsealLaunchLockForApp(target.id);
      actionMsg = `已解除 ${target.name} 的离线断网锁`;
    }

    const nextCfg = saveConfigFn({
      ...cfg,
      apps: cfg.apps.map((a) =>
        a.id === target.id
          ? {
              ...a,
              executablePath: resolvedPath || a.executablePath,
              enabled: locked ? true : a.enabled,
              launchLocked: locked,
            }
          : a
      ),
    });

    this.pushEvent(locked ? 'success' : 'info', actionMsg);
    this.emit('state', this.getSnapshot());
    return {
      ok: true,
      locked,
      message: actionMsg,
      config: nextCfg,
      snapshot: this.getSnapshot(),
    };
  }

  async unlockAllLaunchLocks(
    saveConfigFn: (next: CleanKeeperConfig) => CleanKeeperConfig
  ): Promise<LaunchLockActionResult> {
    const cfg = this.getConfig();
    await this.firewall.unsealAllLaunchLocks(cfg.apps.map((a) => a.id));
    const nextCfg = saveConfigFn({
      ...cfg,
      apps: cfg.apps.map((a) => (a.launchLocked ? { ...a, launchLocked: false } : a)),
    });
    const message = '已一键解除全部应用的离线断网锁与系统防火墙封禁规则';
    this.pushEvent('info', message);
    this.emit('state', this.getSnapshot());
    return {
      ok: true,
      locked: false,
      message,
      config: nextCfg,
      snapshot: this.getSnapshot(),
    };
  }

  async safeLaunchApp(appId: string): Promise<SafeLaunchResult> {
    const cfg = this.getConfig();
    const target = cfg.apps.find((a) => a.id === appId);
    if (!target) {
      return {
        ok: false,
        appId,
        appName: '未知应用',
        reason: '应用不存在于列表中',
        message: '未找到该应用',
        snapshot: this.getSnapshot(),
      };
    }

    const exePath = (target.executablePath || '').trim();
    if (!exePath || !fs.existsSync(exePath)) {
      return {
        ok: false,
        appId: target.id,
        appName: target.name,
        reason: '未绑定有效的本机程序路径，请先点文件夹图标选择 .exe / .app',
        message: '缺少可执行程序路径',
        snapshot: this.getSnapshot(),
      };
    }

    this.pushEvent('info', `安全启动核验中：正在为 ${target.name} 执行实时环境体检...`);
    const report = await this.runInspectionFn(cfg.policy, true);
    this.lastReport = report;
    const violation = this.findPolicyViolation(report);
    if (violation) {
      if (this.status !== 'watching') {
        await this.firewall.sealAllLaunchLocks(cfg.apps);
      }
      const msg = `环境检测未通过，已拦截启动 ${target.name}：${violation}`;
      this.pushEvent('warn', msg);
      this.emit('state', this.getSnapshot());
      return {
        ok: false,
        appId: target.id,
        appName: target.name,
        reason: violation,
        message: msg,
        snapshot: this.getSnapshot(),
      };
    }

    if (this.status !== 'watching') {
      const snap = await this.startWatching();
      if (snap.status !== 'watching') {
        return {
          ok: false,
          appId: target.id,
          appName: target.name,
          reason: snap.lastTripReason || '启动守护失败',
          message: `未能开启守护，已拦截启动 ${target.name}`,
          snapshot: snap,
        };
      }
    } else {
      await this.firewall.unsealLaunchLockForApp(target.id);
    }

    try {
      if (process.platform === 'darwin' && exePath.toLowerCase().endsWith('.app')) {
        spawn('open', ['-a', exePath], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn(exePath, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      }
    } catch {
      return {
        ok: false,
        appId: target.id,
        appName: target.name,
        reason: '系统拉起程序失败，请检查程序路径是否正确',
        message: `无法启动 ${target.name}`,
        snapshot: this.getSnapshot(),
      };
    }

    const okMsg = `环境体检通过（${report.purityScore}分 · ${report.countryCode || '海外'}），已开启守护并安全启动 ${target.name}`;
    this.pushEvent('success', okMsg);
    setTimeout(() => {
      void this.refreshProcesses();
    }, 1800);
    this.emit('state', this.getSnapshot());
    return {
      ok: true,
      appId: target.id,
      appName: target.name,
      message: okMsg,
      snapshot: this.getSnapshot(),
    };
  }

  async resetTrip(force = false): Promise<ResetTripResult> {
    const cfg = this.getConfig();

    if (!force && !this.firewall.hasDisabledAdapters()) {
      const fp1 = computeInterfaceFingerprint();
      this.pushEvent('info', '正在核验网络恢复与稳定性...');
      const report = await this.runInspectionFn(cfg.policy, true);
      this.lastReport = report;
      await new Promise((r) => setTimeout(r, 600));
      const fp2 = computeInterfaceFingerprint();

      if (fp1 !== fp2) {
        const reason = '系统网卡或路由仍在变动，请等待网络稳定后再安全解除';
        this.pushEvent('warn', `暂未解除熔断：${reason}`);
        this.emit('state', this.getSnapshot());
        return { ok: false, forced: false, reason, snapshot: this.getSnapshot() };
      }

      const violation = this.findPolicyViolation(report);
      if (violation) {
        const reason = `当前网络仍未恢复安全（${violation}）`;
        this.pushEvent('warn', `暂未解除熔断：${reason}`);
        this.emit('state', this.getSnapshot());
        return { ok: false, forced: false, reason, snapshot: this.getSnapshot() };
      }
    }

    this.stopTimers();
    if (this.firewall.isActive()) {
      const res = await this.firewall.disableHardLock();
      this.pushEvent('info', res.message);
    }
    if (this.hasFrozenProcessesFn()) {
      const resumed = await this.resumeFrozenProcessesFn({ restoreWindows: true });
      if (resumed.resumed > 0) {
        this.pushEvent('success', `已解冻唤醒 ${resumed.resumed} 个受保护进程`);
      }
    }
    this.status = 'idle';
    this.startedAt = null;
    this.lastTripReason = null;
    await this.firewall.sealAllLaunchLocks(cfg.apps);
    await this.syncAutoShield();
    this.pushEvent(
      force ? 'warn' : 'success',
      force ? '已强制解除熔断，恢复待机' : '网络核验通过且无变动，已安全解除熔断'
    );
    this.emit('state', this.getSnapshot());
    return { ok: true, forced: force, snapshot: this.getSnapshot() };
  }

  async emergencyKillNow(reason = '手动触发紧急熔断'): Promise<GuardStateSnapshot> {
    this.stopTimers();
    this.status = 'tripped';
    this.manualEmergencyTrip = true;
    this.startedAt = null;
    this.lastTripReason = reason;
    await this.executeKillSwitch(reason);
    this.emit('state', this.getSnapshot());
    return this.getSnapshot();
  }

  private stopTimers() {
    if (this.ipTimer) clearInterval(this.ipTimer);
    if (this.fastWatchTimer) clearInterval(this.fastWatchTimer);
    if (this.procTimer) clearInterval(this.procTimer);
    this.stopWaitingProxyTimer();
    this.stopTrippedRecoveryTimer();
    this.ipTimer = null;
    this.fastWatchTimer = null;
    this.procTimer = null;
  }

  private async runFastCheck() {
    if (this.status !== 'watching') return;
    const cfg = this.getConfig();
    const proxyMode = cfg.policy.proxyMode || 'rule';

    if (!hasActiveTunInterface()) {
      await this.trip('检测到虚拟网卡 (TUN) 已关闭 · 仅系统代理存在 UDP/命令行泄露风险，已立即阻断');
      return;
    }

    if (cfg.policy.watchInterfaceChanges) {
      const currentFp = computeInterfaceFingerprint();
      if (this.baselineIfaceFingerprint && currentFp !== this.baselineIfaceFingerprint) {
        await this.trip('检测到系统网卡 / 路由环境发生变化');
        return;
      }

      const currentProxyRoute = await resolveSystemProxyRoute();
      if (this.baselineProxyRoute && currentProxyRoute !== this.baselineProxyRoute) {
        const prevRoute = this.baselineProxyRoute;
        this.baselineProxyRoute = currentProxyRoute;
        this.lastObservedProxyRoute = currentProxyRoute;
        const turnedOffSystemProxy = prevRoute !== 'DIRECT' && currentProxyRoute === 'DIRECT';
        if (turnedOffSystemProxy && !hasActiveTunInterface()) {
          await this.trip('检测到系统代理已关闭');
          return;
        }
        void this.inspectNow(true);
        return;
      }
    }

    if (proxyMode !== 'direct' && cfg.policy.proxyAddress.trim()) {
      const alive = await checkProxyPortAlive(cfg.policy.proxyAddress, 1200);
      if (alive === false) {
        await this.trip(`本地代理端口 ${cfg.policy.proxyAddress} 已断开`);
        return;
      }
    }
  }

  private findPolicyViolation(report: IpInspectionReport): string | null {
    const { policy } = this.getConfig();

    if (!report.defaultIp) return '无法获取公网出口 IP';
    if (report.proxyAlive === false) {
      return `代理端口 ${policy.proxyAddress} 不可达`;
    }
    if (!report.tunActive) {
      return report.proxyAlive === true
        ? '仅开启系统代理，未开启虚拟网卡 (TUN) · 存在 UDP/命令行直连泄露风险'
        : '未开启虚拟网卡 (TUN) 模式 · 请先在代理工具中开启虚拟网卡 (TUN)';
    }
    if (policy.lockedIp.trim() && report.defaultIp !== policy.lockedIp.trim()) {
      return `出口 IP 漂移：${policy.lockedIp.trim()} → ${report.defaultIp}`;
    }
    const blocked = new Set(policy.blockedCountries.map((c) => c.toUpperCase()));
    if (report.countryCode && blocked.has(report.countryCode.toUpperCase())) {
      return `出口位于受限地区 (${report.countryCode})`;
    }
    if (policy.requireConsistentExit && !report.exitConsistent) {
      return `双出口不一致：${report.defaultIp} ≠ ${report.cloudflareIp}`;
    }
    if (report.purityScore < policy.minPurityScore) {
      return `信任评分 (${report.purityScore}) 低于阈值 (${policy.minPurityScore})`;
    }
    return null;
  }

  private async evaluateReport(report: IpInspectionReport) {
    const violation = this.findPolicyViolation(report);
    if (violation) {
      await this.trip(violation);
    }
  }

  private async trip(reason: string) {
    if (this.status === 'tripped') return;
    this.stopTimers();
    this.status = 'tripped';
    this.manualEmergencyTrip = false;
    this.startedAt = null;
    this.lastTripReason = reason;
    this.pushEvent('danger', `触发熔断：${reason}`);
    await this.firewall.sealAllLaunchLocks(this.getConfig().apps);
    await this.executeKillSwitch(reason);
    await this.syncAutoShield();
    this.startTrippedRecoveryTimer();
    this.emit('tripped', reason);
    this.emit('state', this.getSnapshot());
  }

  private async executeKillSwitch(reason: string) {
    const cfg = this.getConfig();
    if (!cfg.policy.killOnTrip) {
      this.pushEvent('warn', `仅告警未阻断：${reason}`);
      return;
    }

    const action = cfg.policy.tripAction || 'firewall_block';

    if (action === 'disable_network') {
      const res = await this.firewall.disableSystemNetwork();
      this.pushEvent(res.ok ? 'danger' : 'warn', res.message);
      await this.firewall.sealAllLaunchLocks(cfg.apps);
      if (res.ok) return;
    }

    if (action === 'firewall_block' && process.platform === 'win32') {
      const liveMatches = await this.findProcessesFn(cfg.apps).catch(() => []);
      this.activeProcesses = liveMatches;
      const res = await this.firewall.blockAppsOnTrip(cfg.apps, liveMatches);
      this.pushEvent(res.ok ? 'danger' : 'warn', res.message);
      await this.firewall.sealAllLaunchLocks(cfg.apps);
      if (res.ok) return;
    }

    if (action === 'firewall_block' && process.platform === 'darwin') {
      const liveMatches = await this.findProcessesFn(cfg.apps).catch(() => []);
      this.activeProcesses = liveMatches;
      await this.firewall.sealAllLaunchLocks(cfg.apps);
      if (liveMatches.length === 0) {
        this.pushEvent('info', '未发现运行中的受保护进程');
        return;
      }
      const res = await this.freezeProcessesFn(liveMatches);
      if (res.frozen > 0 || res.appNames.length > 0) {
        const names = res.appNames.join('、') || '受保护应用';
        this.pushEvent(
          'danger',
          `已冻结 ${names}（共 ${res.frozen} 个主/子进程，0 发包不关窗口），网络恢复后自动解冻唤醒`
        );
        return;
      }
    }

    await this.firewall.sealAllLaunchLocks(cfg.apps);

    const matches = await this.findProcessesFn(cfg.apps);
    this.activeProcesses = matches;
    if (matches.length === 0) {
      this.pushEvent('info', '未发现运行中的受保护进程');
      return;
    }

    const res = await this.terminateProcessesFn(matches);
    this.pushEvent('danger', `已安全终止 ${res.killed} 个受保护进程（保留 CleanKeeper 本体运行）`);
    this.activeProcesses = await this.findProcessesFn(cfg.apps);
  }
}
