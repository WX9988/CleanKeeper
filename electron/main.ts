import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  shell,
  Tray,
} from 'electron';
import { AuthStore } from './core/authStore';
import {
  cloudSendTelemetry,
  cloudSubmitFeedback,
  fetchRemoteAppConfig,
  getAuthClientConfig,
} from './core/cloudConfig';
import { ConfigStore } from './core/configStore';
import { GuardEngine } from './core/guardEngine';
import { lookupCustomIp } from './core/ipInspector';
import { checkForUpdates, getAppMeta } from './core/updater';
import {
  fetchOfficialServiceStatuses,
  runConnectivityTest,
  runPingBatch,
} from './core/networkTools';
import {
  extractFileIconDataUrl,
  listInstalledApps,
  scanLocalApps,
} from './platform/appScanner';
import {
  CleanKeeperConfig,
  ConnectivityRegionId,
  FeedbackCategory,
  FeedbackDiagnosticsSummary,
  FeedbackSubmitInput,
  GuardMode,
  GuardStateSnapshot,
  GuardStatus,
  RelaunchAdminResult,
  TripAction,
  UpdateCheckResult,
} from './types';

const execFileAsync = promisify(execFile);
const WIN_AUTOSTART_TASK_NAME = 'CleanKeeperAutoStart';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let authStore: AuthStore;
let configStore: ConfigStore;
let guardEngine: GuardEngine;
let isQuitting = false;
let quitCleanupDone = false;
let hasNotifiedSilentHide = false;
let windowPoppedByTrip = false;
let tripAutoHideTimer: NodeJS.Timeout | null = null;
let latestUpdateResult: UpdateCheckResult | null = null;
let lastNotifiedUpdateVersion = '';
let updateCheckInterval: NodeJS.Timeout | null = null;
let lastKnownAdminPrivilege: boolean | null = null;

const gotSingleInstanceLock =
  process.env.CLEANKEEPER_E2E === '1' ? true : app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

const trayIconCache = new Map<GuardStatus, Electron.NativeImage>();

function showMainWindow(opts?: { fromTrip?: boolean }) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (tripAutoHideTimer) {
    clearTimeout(tripAutoHideTimer);
    tripAutoHideTimer = null;
  }
  if (!opts?.fromTrip) {
    windowPoppedByTrip = false;
  }
  if (process.platform === 'win32') {
    mainWindow.setSkipTaskbar(false);
  } else if (process.platform === 'darwin') {
    app.dock?.show();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendToRenderer(channel: string, payload: unknown) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function hideToSilentBackground(opts?: { silent?: boolean }) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (tripAutoHideTimer) {
    clearTimeout(tripAutoHideTimer);
    tripAutoHideTimer = null;
  }
  windowPoppedByTrip = false;
  const wasVisible = mainWindow.isVisible();
  mainWindow.hide();
  if (process.platform === 'win32') {
    mainWindow.setSkipTaskbar(true);
  } else if (process.platform === 'darwin') {
    app.dock?.hide();
  }
  if (
    !opts?.silent &&
    wasVisible &&
    !hasNotifiedSilentHide &&
    process.env.CLEANKEEPER_E2E !== '1' &&
    Notification.isSupported()
  ) {
    hasNotifiedSilentHide = true;
    const isWatching = guardEngine?.getSnapshot().status === 'watching';
    new Notification({
      title: isWatching ? 'CleanKeeper 已在后台静默守护' : 'CleanKeeper 已隐藏至后台托盘',
      body:
        process.platform === 'darwin'
          ? '点击顶部菜单栏图标可随时打开主界面'
          : '点击右下角托盘图标可随时打开主界面',
    }).show();
  }
}

async function isWindowsAdminProcess(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    await execFileAsync('net', ['session'], { windowsHide: true, timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

async function hasWindowsAutoStartTask(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    await execFileAsync('schtasks.exe', ['/Query', '/TN', WIN_AUTOSTART_TASK_NAME], {
      windowsHide: true,
      timeout: 5000,
    });
    return true;
  } catch {
    return false;
  }
}

async function syncWindowsAutoStartTask(enabled: boolean, isAdmin: boolean): Promise<void> {
  if (process.platform !== 'win32' || !app.isPackaged || process.env.CLEANKEEPER_E2E === '1') {
    return;
  }
  if (!enabled) {
    await execFileAsync('schtasks.exe', ['/Delete', '/TN', WIN_AUTOSTART_TASK_NAME, '/F'], {
      windowsHide: true,
      timeout: 5000,
    }).catch(() => {});
    try {
      app.setLoginItemSettings({ openAtLogin: false });
    } catch {
    }
    return;
  }

  if (isAdmin) {
    try {
      const escapedExe = process.execPath.replace(/'/g, "''");
      const escapedTask = WIN_AUTOSTART_TASK_NAME.replace(/'/g, "''");
      const psScript = [
        "$ErrorActionPreference = 'Stop'",
        `$exe = '${escapedExe}'`,
        `$taskName = '${escapedTask}'`,
        '$userId = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name',
        "$action = New-ScheduledTaskAction -Execute $exe -Argument '--autostart'",
        '$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId',
        '$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Highest',
        '$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Seconds 0)',
        'Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null',
      ].join('\n');
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: 8000 }
      );
      try {
        app.setLoginItemSettings({ openAtLogin: false });
      } catch {
      }
      return;
    } catch {
    }
  } else {
    const taskAlreadyExists = await hasWindowsAutoStartTask();
    if (taskAlreadyExists) {
      return;
    }
  }

  try {
    app.setLoginItemSettings({
      openAtLogin: true,
      openAsHidden: true,
      args: ['--autostart'],
    });
  } catch {
  }
}

function applyLoginItemSetting(enabled: boolean, isAdminOverride?: boolean) {
  if (!app.isPackaged || process.env.CLEANKEEPER_E2E === '1') return;
  try {
    if (process.platform === 'darwin') {
      app.setLoginItemSettings({
        openAtLogin: enabled,
      });
    } else if (process.platform === 'win32') {
      const knownAdmin =
        typeof isAdminOverride === 'boolean'
          ? isAdminOverride
          : Boolean(guardEngine?.getSnapshot().isAdminPrivileged);
      void syncWindowsAutoStartTask(enabled, knownAdmin);
    }
  } catch {
  }
}

async function launchElevatedWindowsProcess(): Promise<boolean> {
  if (process.platform !== 'win32' || !app.isPackaged) return false;
  const escapedExe = process.execPath.replace(/'/g, "''");
  try {
    app.releaseSingleInstanceLock();
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Start-Process -FilePath '${escapedExe}' -ArgumentList '--elevated-launch' -Verb RunAs`,
      ],
      { windowsHide: true, timeout: 60_000 }
    );
    return true;
  } catch {
    app.requestSingleInstanceLock();
    return false;
  }
}

async function relaunchAsAdmin(): Promise<RelaunchAdminResult> {
  if (process.platform !== 'win32') {
    return { ok: false, error: '当前系统不需要 Windows 管理员提权重启' };
  }
  if (!app.isPackaged) {
    return {
      ok: false,
      error: '开发环境不支持自动提权重启，请直接以管理员身份启动安装版 CleanKeeper',
    };
  }
  if (await isWindowsAdminProcess()) {
    return { ok: true };
  }
  const launched = await launchElevatedWindowsProcess();
  if (!launched) {
    return { ok: false, error: '已取消管理员授权，将继续以当前权限运行' };
  }
  isQuitting = true;
  app.quit();
  return { ok: true };
}

async function runSilentUpdateCheck(): Promise<UpdateCheckResult | null> {
  if (process.env.CLEANKEEPER_E2E === '1') return null;
  try {
    const res = await checkForUpdates();
    latestUpdateResult = res;
    if (res.status === 'update_available' && res.latestVersion) {
      sendToRenderer('ck:update-available', res);
      if (lastNotifiedUpdateVersion !== res.latestVersion && Notification.isSupported()) {
        lastNotifiedUpdateVersion = res.latestVersion;
        const notif = new Notification({
          title: `CleanKeeper 发现新版本 v${res.latestVersion}`,
          body: '点击查看更新内容并下载新版安装包',
        });
        notif.on('click', () => {
          showMainWindow();
          sendToRenderer('ck:update-available', res);
        });
        notif.show();
      }
    }
    return res;
  } catch {
    return null;
  }
}

function saveAndBroadcastConfig(next: CleanKeeperConfig): CleanKeeperConfig {
  const saved = configStore.save(next);
  applyLoginItemSetting(Boolean(saved.policy.autoStartOnLogin));
  sendToRenderer('ck:config', saved);
  updateTray(guardEngine.getSnapshot());
  return saved;
}

function buildStatusTrayIcon(status: GuardStatus): Electron.NativeImage {
  const cached = trayIconCache.get(status);
  if (cached) return cached;

  const logoPath = path.join(__dirname, '../assets/logo.png');
  const base = nativeImage.createFromPath(logoPath);
  if (base.isEmpty()) return base;

  const size = process.platform === 'darwin' ? 36 : 32;
  const img = base.resize({ width: size, height: size });
  const actual = img.getSize();
  const rawBitmap = img.toBitmap();
  const expectedBytes = actual.width * actual.height * 4;

  if (status === 'idle') {
    const out =
      process.platform === 'darwin' && expectedBytes > 0 && rawBitmap.length === expectedBytes
        ? nativeImage.createFromBitmap(rawBitmap, {
            width: actual.width,
            height: actual.height,
            scaleFactor: 2,
          })
        : img;
    trayIconCache.set(status, out);
    return out;
  }

  const buf = Buffer.from(rawBitmap);
  if (expectedBytes <= 0 || buf.length !== expectedBytes) {
    trayIconCache.set(status, img);
    return img;
  }

  const cx = actual.width * 0.76;
  const cy = actual.height * 0.76;
  const outerR = actual.width * 0.23;
  const innerR = actual.width * 0.165;
  const dotR = status === 'watching' ? 52 : status === 'waiting_proxy' ? 255 : 255;
  const dotG = status === 'watching' ? 199 : status === 'waiting_proxy' ? 149 : 59;
  const dotB = status === 'watching' ? 89 : status === 'waiting_proxy' ? 0 : 48;

  for (let y = Math.floor(cy - outerR - 1); y < actual.height; y += 1) {
    if (y < 0) continue;
    for (let x = Math.floor(cx - outerR - 1); x < actual.width; x += 1) {
      if (x < 0) continue;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > outerR) continue;
      const offset = (y * actual.width + x) * 4;
      if (dist <= innerR) {
        buf[offset] = dotB;
        buf[offset + 1] = dotG;
        buf[offset + 2] = dotR;
        buf[offset + 3] = 255;
      } else {
        buf[offset] = 255;
        buf[offset + 1] = 255;
        buf[offset + 2] = 255;
        buf[offset + 3] = 255;
      }
    }
  }

  const composed = nativeImage.createFromBitmap(buf, {
    width: actual.width,
    height: actual.height,
    scaleFactor: process.platform === 'darwin' ? 2 : 1,
  });
  trayIconCache.set(status, composed);
  return composed;
}

function updateTray(snapshot: GuardStateSnapshot) {
  if (!tray) return;
  tray.setImage(buildStatusTrayIcon(snapshot.status));

  const cfg = configStore.get();
  const report = snapshot.lastReport;
  const samples = snapshot.latencyHistory || [];
  const lastMs = samples.length > 0 ? samples[samples.length - 1].ms : null;
  const ipStr = report?.defaultIp || '检测中';
  const ccStr = report?.countryCode ? ` (${report.countryCode})` : '';
  const scoreStr = report?.defaultIp ? ` · ${report.purityScore}分` : '';
  const latencyStr = lastMs !== null ? `${lastMs}ms` : '探测中';

  const actionText =
    cfg.policy.tripAction === 'kill_process'
      ? '强杀进程树'
      : cfg.policy.tripAction === 'disable_network'
      ? '整机断网'
      : '仅断应用网 (推荐)';

  const isLoggedIn = Boolean(authStore?.getCachedSession());

  const statusText = !isLoggedIn
    ? '未登录'
    : snapshot.status === 'watching'
    ? '守护中'
    : snapshot.status === 'waiting_proxy'
    ? '等待代理中'
    : snapshot.status === 'tripped'
    ? '已触发熔断'
    : '待机中';

  const statusDot =
    snapshot.status === 'watching'
      ? '●'
      : snapshot.status === 'waiting_proxy'
      ? '◐'
      : snapshot.status === 'tripped'
      ? '▲'
      : '○';

  const lockedCount = cfg.apps.filter((a) => a.region !== 'domestic' && Boolean(a.launchLocked)).length;
  const lockSuffix =
    lockedCount > 0
      ? ` · 离线锁 ${lockedCount}个(${snapshot.status === 'watching' ? '已放行' : '封禁中'})`
      : '';

  if (process.platform === 'darwin') {
    const macTitle = !isLoggedIn
      ? ' 未登录'
      : snapshot.status === 'watching'
      ? ` 守护中${lastMs !== null ? ` · ${lastMs}ms` : ''}`
      : snapshot.status === 'waiting_proxy'
      ? ' 等待代理'
      : snapshot.status === 'tripped'
      ? ' 已熔断'
      : ' 待机';
    tray.setTitle(macTitle);
  }

  const securityLine = report?.defaultIp
    ? `延迟 ${latencyStr} · ${report.dnsLeakWarning ? 'DNS风险' : 'DNS安全'} · ${
        report.ipv6Status === 'leaked'
          ? 'IPv6泄露'
          : report.ipv6Status === 'proxied'
          ? 'IPv6已接管'
          : 'IPv6已隔离'
      }`
    : `延迟 ${latencyStr}`;

  const currentTripAction: TripAction = cfg.policy.tripAction || 'firewall_block';
  const currentMode: GuardMode = cfg.policy.mode || 'lite';
  const isCurrentIpLocked = Boolean(
    report?.defaultIp && cfg.policy.lockedIp.trim() === report.defaultIp
  );

  tray.setToolTip(
    `CleanKeeper · ${statusText}${scoreStr}\n出口：${ipStr}${ccStr} · ${latencyStr}\n熔断方式：${actionText}${lockSuffix}`
  );

  const menu = Menu.buildFromTemplate([
    { label: `${statusDot} ${statusText} · ${ipStr}${ccStr}${scoreStr}`, enabled: false },
    { label: securityLine, enabled: false },
    { type: 'separator' },
    {
      label: isLoggedIn ? '打开主界面' : '打开主界面（登录账号）',
      click: () => showMainWindow(),
    },
    {
      label:
        snapshot.status === 'watching'
          ? '暂停守护'
          : snapshot.status === 'waiting_proxy'
          ? '停止等待代理'
          : isLoggedIn
          ? '启动守护'
          : '启动守护（需先登录）',
      enabled: isLoggedIn || snapshot.status === 'watching' || snapshot.status === 'waiting_proxy',
      click: async () => {
        if (snapshot.status === 'watching' || snapshot.status === 'waiting_proxy') {
          await guardEngine.stopWatching();
        } else {
          if (!authStore.getCachedSession()) {
            showMainWindow();
            return;
          }
          await guardEngine.startWatching();
        }
      },
    },
    {
      label: '立即网络体检',
      click: () => {
        void guardEngine.inspectNow(true);
      },
    },
    ...(report?.defaultIp
      ? [
          {
            label: isCurrentIpLocked
              ? `锁定出口 IP (${report.defaultIp})`
              : `锁定当前出口 IP (${report.defaultIp})`,
            type: 'checkbox' as const,
            checked: isCurrentIpLocked,
            click: () => {
              const latest = configStore.get();
              saveAndBroadcastConfig({
                ...latest,
                policy: {
                  ...latest.policy,
                  lockedIp: isCurrentIpLocked ? '' : report.defaultIp || '',
                },
              });
            },
          },
        ]
      : []),
    { type: 'separator' },
    {
      label: '熔断方式',
      submenu: [
        {
          label: '仅断应用网 (推荐 · 不关软件)',
          type: 'radio',
          checked: currentTripAction === 'firewall_block',
          click: () => {
            const latest = configStore.get();
            saveAndBroadcastConfig({
              ...latest,
              policy: { ...latest.policy, tripAction: 'firewall_block' },
            });
          },
        },
        {
          label: '强杀进程树 (免管理员权限)',
          type: 'radio',
          checked: currentTripAction === 'kill_process',
          click: () => {
            const latest = configStore.get();
            saveAndBroadcastConfig({
              ...latest,
              policy: { ...latest.policy, tripAction: 'kill_process' },
            });
          },
        },
        {
          label: '整机断网 (不关软件窗口)',
          type: 'radio',
          checked: currentTripAction === 'disable_network',
          click: () => {
            const latest = configStore.get();
            saveAndBroadcastConfig({
              ...latest,
              policy: { ...latest.policy, tripAction: 'disable_network' },
            });
          },
        },
      ],
    },
    {
      label: '守护模式',
      submenu: [
        {
          label: '轻量模式',
          type: 'radio',
          checked: currentMode === 'lite',
          click: () => {
            const latest = configStore.get();
            saveAndBroadcastConfig({
              ...latest,
              policy: { ...latest.policy, mode: 'lite' },
            });
          },
        },
        {
          label: '严格模式 (防火墙硬锁)',
          type: 'radio',
          checked: currentMode === 'strict',
          click: () => {
            const latest = configStore.get();
            saveAndBroadcastConfig({
              ...latest,
              policy: { ...latest.policy, mode: 'strict' },
            });
          },
        },
      ],
    },
    {
      label: '开机自动守护时静默到托盘',
      type: 'checkbox',
      checked: Boolean(cfg.policy.silentOnGuard),
      click: () => {
        const latest = configStore.get();
        saveAndBroadcastConfig({
          ...latest,
          policy: { ...latest.policy, silentOnGuard: !latest.policy.silentOnGuard },
        });
      },
    },
    ...(lockedCount > 0
      ? [
          {
            label: `一键解除全部离线锁 (${lockedCount})`,
            click: () => {
              void guardEngine.unlockAllLaunchLocks((next) => saveAndBroadcastConfig(next));
            },
          },
        ]
      : []),
    { type: 'separator' },
    ...(snapshot.status === 'tripped'
      ? [
          {
            label: '解除熔断（安全核验）',
            click: async () => {
              const res = await guardEngine.resetTrip(false);
              if (!res.ok) {
                showMainWindow();
                if (Notification.isSupported()) {
                  new Notification({
                    title: '暂未解除熔断',
                    body: res.reason || '当前网络尚未恢复安全，请在主界面查看或强制解除',
                  }).show();
                }
              }
            },
          },
          {
            label: '强制解除熔断',
            click: () => {
              void guardEngine.resetTrip(true);
            },
          },
        ]
      : [
          {
            label: isLoggedIn ? '紧急熔断' : '紧急熔断（需先登录）',
            enabled: isLoggedIn,
            click: () => {
              if (!authStore.getCachedSession()) {
                showMainWindow();
                return;
              }
              void guardEngine.emergencyKillNow();
            },
          },
        ]),
    { type: 'separator' },
    {
      label: '退出 CleanKeeper',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createWindow(startHidden = false) {
  const { workAreaSize } = screen.getPrimaryDisplay();
  const width = Math.max(980, Math.min(1300, workAreaSize.width - 80));
  const height = Math.max(660, Math.min(840, workAreaSize.height - 64));

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    center: true,
    show: !startHidden,
    title: 'CleanKeeper',
    icon: path.join(__dirname, '../assets/logo.png'),
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
  if (startHidden && process.platform === 'win32') {
    mainWindow.setSkipTaskbar(true);
  } else if (startHidden && process.platform === 'darwin') {
    app.dock?.hide();
  }

  const devUrl =
    process.env.VITE_DEV_SERVER_URL || (!app.isPackaged ? 'http://localhost:5173' : null);
  if (devUrl && !app.isPackaged && process.env.CLEANKEEPER_USE_DIST !== '1') {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('show', () => {
    guardEngine?.setWindowVisible(!mainWindow?.isMinimized());
  });
  mainWindow.on('restore', () => {
    guardEngine?.setWindowVisible(
      Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible())
    );
  });
  mainWindow.on('hide', () => {
    guardEngine?.setWindowVisible(false);
  });
  mainWindow.on('minimize', () => {
    guardEngine?.setWindowVisible(false);
  });
  mainWindow.on('closed', () => {
    guardEngine?.setWindowVisible(false);
    mainWindow = null;
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    if (!authStore?.getCachedSession()) {
      isQuitting = true;
      return;
    }
    const snapshot = guardEngine?.getSnapshot();
    if (snapshot?.status === 'watching') {
      event.preventDefault();
      hideToSilentBackground();
      return;
    }
    event.preventDefault();
    showMainWindow();
    sendToRenderer('ck:close-requested', {
      status: snapshot?.status || 'idle',
      detectedProxyState: snapshot?.lastReport?.detectedProxyState || 'unknown',
    });
  });

  guardEngine?.setWindowVisible(!startHidden);
}

function registerIpc() {
  ipcMain.handle('ck:getSession', () => authStore.verifyAndGetSession());
  ipcMain.handle('ck:getAuthConfig', () => getAuthClientConfig());
  ipcMain.handle('ck:getRemoteAppConfig', () => fetchRemoteAppConfig());
  ipcMain.handle(
    'ck:sendVerificationCode',
    (
      _e,
      email: string,
      password: string,
      captchaToken: string,
      displayName?: string,
      avatarId?: string
    ) => authStore.sendVerificationCode(email, password, captchaToken, displayName, avatarId)
  );
  ipcMain.handle(
    'ck:register',
    async (
      _e,
      email: string,
      password: string,
      code: string,
      displayName?: string,
      avatarId?: string
    ) => {
      const res = await authStore.register(email, password, code, displayName, avatarId);
      if (res.ok) updateTray(guardEngine.getSnapshot());
      return res;
    }
  );
  ipcMain.handle('ck:login', async (_e, email: string, password: string, captchaToken?: string) => {
    const res = await authStore.login(email, password, captchaToken);
    if (res.ok) updateTray(guardEngine.getSnapshot());
    return res;
  });
  ipcMain.handle('ck:sendResetCode', (_e, email: string, captchaToken: string) =>
    authStore.sendResetCode(email, captchaToken)
  );
  ipcMain.handle(
    'ck:resetPassword',
    async (_e, email: string, code: string, newPassword: string) => {
      const res = await authStore.resetPassword(email, code, newPassword);
      if (res.ok) updateTray(guardEngine.getSnapshot());
      return res;
    }
  );
  ipcMain.handle('ck:enterAsGuest', () => authStore.enterAsGuest());
  ipcMain.handle('ck:updateProfile', (_e, displayName: string, avatarId: string) =>
    authStore.updateProfile(displayName, avatarId)
  );
  ipcMain.handle('ck:logout', async () => {
    if (guardEngine && guardEngine.getSnapshot().status !== 'idle') {
      await guardEngine.stopWatching();
    }
    const res = await authStore.logout();
    updateTray(guardEngine.getSnapshot());
    return res;
  });

  ipcMain.handle('ck:getConfig', () => configStore.get());
  ipcMain.handle('ck:saveConfig', (_e, next: CleanKeeperConfig) => {
    const saved = configStore.save(next);
    applyLoginItemSetting(Boolean(saved.policy.autoStartOnLogin));
    void guardEngine.syncAfterConfigUpdate();
    updateTray(guardEngine.getSnapshot());
    return saved;
  });
  ipcMain.handle('ck:getState', () => guardEngine.getSnapshot());
  ipcMain.handle('ck:inspectNow', () => guardEngine.inspectNow(true));
  ipcMain.handle('ck:lookupCustomIp', (_e, ip: string) => lookupCustomIp(ip));
  ipcMain.handle('ck:startWatching', async () => {
    return guardEngine.startWatching();
  });
  ipcMain.handle('ck:stopWatching', () => guardEngine.stopWatching());
  ipcMain.handle('ck:hideToBackground', () => {
    hideToSilentBackground();
  });
  ipcMain.handle('ck:quitApp', () => {
    isQuitting = true;
    app.quit();
  });
  ipcMain.handle('ck:resetTrip', (_e, force?: boolean) => guardEngine.resetTrip(Boolean(force)));
  ipcMain.handle('ck:emergencyKill', () => guardEngine.emergencyKillNow());
  ipcMain.handle('ck:safeLaunchApp', (_e, appId: string) => guardEngine.safeLaunchApp(appId));
  ipcMain.handle(
    'ck:toggleAppLaunchLock',
    (_e, appId: string, locked: boolean, executablePath?: string) =>
      guardEngine.toggleAppLaunchLock(
        appId,
        Boolean(locked),
        (next) => saveAndBroadcastConfig(next),
        executablePath
      )
  );
  ipcMain.handle('ck:unlockAllLaunchLocks', () =>
    guardEngine.unlockAllLaunchLocks((next) => saveAndBroadcastConfig(next))
  );
  ipcMain.handle('ck:refreshProcesses', async () => {
    await guardEngine.refreshProcesses();
    return guardEngine.getSnapshot();
  });
  ipcMain.handle('ck:scanLocalApps', () => scanLocalApps(configStore.get().apps));
  ipcMain.handle('ck:listInstalledApps', () => listInstalledApps());
  ipcMain.handle('ck:getFileIcon', (_e, filePath: string) => extractFileIconDataUrl(filePath));
  ipcMain.handle('ck:runConnectivityTest', (_e, region?: ConnectivityRegionId) =>
    runConnectivityTest(region)
  );
  ipcMain.handle('ck:runPingBatch', (_e, customTarget?: string) => runPingBatch(customTarget));
  ipcMain.handle('ck:fetchOfficialServiceStatuses', () => fetchOfficialServiceStatuses());
  ipcMain.handle('ck:getAppMeta', () => getAppMeta());
  ipcMain.handle('ck:checkForUpdates', async () => {
    const res = await checkForUpdates();
    latestUpdateResult = res;
    if (res.status === 'update_available') {
      sendToRenderer('ck:update-available', res);
    }
    return res;
  });
  ipcMain.handle('ck:getLatestUpdate', () => latestUpdateResult);
  ipcMain.handle('ck:relaunchAsAdmin', () => relaunchAsAdmin());
  ipcMain.handle('ck:submitFeedback', async (_e, input: FeedbackSubmitInput) => {
    const rawCat = String(input?.category || 'bug').trim().toLowerCase();
    const category: FeedbackCategory =
      rawCat === 'feature' || rawCat === 'compat' || rawCat === 'other' ? rawCat : 'bug';
    const content = String(input?.content || '').trim();
    if (content.length < 5 || content.length > 2000) {
      return { ok: false, error: '请填写 5~2000 字的反馈内容' };
    }
    const contact = String(input?.contact || '').trim().slice(0, 160);
    const appVersion = app.getVersion() || '1.0.0';
    let diagnostics: FeedbackDiagnosticsSummary | undefined;
    if (input?.includeDiagnostics) {
      const snap = guardEngine.getSnapshot();
      const cfg = configStore.get();
      const rep = snap.lastReport;
      diagnostics = {
        platform: process.platform,
        arch: process.arch,
        appVersion,
        guardStatus: snap.status,
        guardMode: cfg.policy.mode,
        proxyMode: cfg.policy.proxyMode || 'rule',
        tripAction: cfg.policy.tripAction || 'firewall_block',
        verdict: rep?.verdict || 'unknown',
        purityScore: typeof rep?.purityScore === 'number' ? rep.purityScore : null,
        exitConsistent: typeof rep?.exitConsistent === 'boolean' ? rep.exitConsistent : null,
        dnsLeakWarning: typeof rep?.dnsLeakWarning === 'boolean' ? rep.dnsLeakWarning : null,
        ipv6Status: rep?.ipv6Status || 'unknown',
        timezoneMatch: typeof rep?.timezoneMatch === 'boolean' ? rep.timezoneMatch : null,
        proxyDetected: Boolean(
          cfg.policy.proxyAddress.trim() ||
            rep?.tunActive ||
            (rep?.proxyEnvVars && rep.proxyEnvVars.length > 0) ||
            rep?.proxyAlive === true
        ),
        enabledAppsCount: cfg.apps.filter((a) => a.region !== 'domestic' && a.enabled).length,
      };
    }
    const token = authStore.getSessionToken() || undefined;
    return cloudSubmitFeedback(
      {
        category,
        content,
        contact,
        app_version: appVersion,
        platform: process.platform,
        diagnostics,
      },
      token
    );
  });
  ipcMain.handle('ck:openExternal', async (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });
  ipcMain.handle('ck:pickExecutable', async () => {
    if (!mainWindow) return null;
    const filters =
      process.platform === 'win32'
        ? [{ name: 'Executables', extensions: ['exe'] }]
        : process.platform === 'darwin'
        ? [{ name: 'Applications', extensions: ['app'] }]
        : [];
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters,
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
  configStore = new ConfigStore();
  const initCfg = configStore.get();
  const loginItemSettings =
    process.platform === 'darwin' ? app.getLoginItemSettings() : null;
  const isAutoStart = Boolean(
    process.argv.includes('--autostart') ||
      loginItemSettings?.wasOpenedAtLogin ||
      loginItemSettings?.wasOpenedAsHidden
  );

  const needsWindowsAdmin =
    initCfg.policy.tripAction === 'firewall_block' ||
    initCfg.policy.tripAction === 'disable_network' ||
    initCfg.policy.mode === 'strict';
  let initialIsAdmin = false;
  if (process.platform === 'win32') {
    initialIsAdmin = await isWindowsAdminProcess();
    if (
      !initialIsAdmin &&
      app.isPackaged &&
      process.env.CLEANKEEPER_E2E !== '1' &&
      !isAutoStart &&
      !process.argv.includes('--elevated-launch') &&
      !process.argv.includes('--no-auto-elevate') &&
      initCfg.policy.autoElevateOnWindows !== false &&
      needsWindowsAdmin
    ) {
      const elevated = await launchElevatedWindowsProcess();
      if (elevated) {
        isQuitting = true;
        quitCleanupDone = true;
        app.exit(0);
        return;
      }
    }
  }
  lastKnownAdminPrivilege = initialIsAdmin;

  authStore = new AuthStore();
  guardEngine = new GuardEngine(() => configStore.get());

  const hasSession = Boolean(authStore.getCachedSession());
  const startHidden = Boolean(isAutoStart && initCfg.policy.silentOnGuard && hasSession);

  applyLoginItemSetting(Boolean(initCfg.policy.autoStartOnLogin), initialIsAdmin);
  createWindow(startHidden);
  tray = new Tray(buildStatusTrayIcon('idle'));
  if (process.platform === 'win32') {
    tray.on('click', () => showMainWindow());
  }
  tray.on('double-click', () => showMainWindow());
  updateTray(guardEngine.getSnapshot());

  guardEngine.on('state', (snapshot: GuardStateSnapshot) => {
    if (
      process.platform === 'win32' &&
      lastKnownAdminPrivilege !== snapshot.isAdminPrivileged
    ) {
      lastKnownAdminPrivilege = snapshot.isAdminPrivileged;
      applyLoginItemSetting(
        Boolean(configStore.get().policy.autoStartOnLogin),
        snapshot.isAdminPrivileged
      );
    }
    updateTray(snapshot);
    sendToRenderer('ck:state', snapshot);
  });

  guardEngine.on('tripped', (reason: string) => {
    const wasHiddenInBackground =
      !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized();
    if (wasHiddenInBackground) {
      windowPoppedByTrip = true;
    }
    if (Notification.isSupported()) {
      new Notification({
        title: 'CleanKeeper 已触发网络熔断',
        body: reason,
      }).show();
    }
    showMainWindow({ fromTrip: true });
  });

  guardEngine.on('launch-blocked', (reason: string) => {
    if (process.env.CLEANKEEPER_E2E !== '1' && Notification.isSupported()) {
      new Notification({
        title: 'CleanKeeper 离线断网锁提醒',
        body: reason,
      }).show();
    }
  });

  guardEngine.on('proxy-ready', (msg: string, source?: 'tripped' | 'waiting_proxy') => {
    if (process.env.CLEANKEEPER_E2E !== '1' && Notification.isSupported()) {
      new Notification({
        title: source === 'tripped' ? 'CleanKeeper 已恢复后台护航' : 'CleanKeeper 已自动开始护航',
        body: msg,
      }).show();
    }
    if (source === 'tripped' && windowPoppedByTrip) {
      if (tripAutoHideTimer) clearTimeout(tripAutoHideTimer);
      tripAutoHideTimer = setTimeout(() => {
        tripAutoHideTimer = null;
        if (windowPoppedByTrip && guardEngine?.getSnapshot().status === 'watching') {
          hideToSilentBackground({ silent: true });
        }
      }, 1500);
    }
  });

  guardEngine.on('auto-shield-blocked', (msg: string) => {
    if (process.env.CLEANKEEPER_E2E !== '1' && Notification.isSupported()) {
      new Notification({
        title: 'CleanKeeper 防呆拦截提醒',
        body: msg,
      }).show();
    }
  });

  authStore.onSessionChange((sess) => {
    sendToRenderer('ck:session', sess);
    if (!sess && guardEngine && guardEngine.getSnapshot().status !== 'idle') {
      void guardEngine.stopWatching().finally(() => {
        updateTray(guardEngine.getSnapshot());
      });
      return;
    }
    updateTray(guardEngine.getSnapshot());
  });

  registerIpc();
  void cloudSendTelemetry('app_open', authStore.getCachedSession());
  void guardEngine.syncLaunchLocks(true);
  void guardEngine.inspectNow(false);
  void guardEngine.refreshProcesses();

  if (initCfg.policy.autoGuardOnStart && hasSession) {
    setTimeout(() => {
      if (configStore.get().policy.autoGuardOnStart && authStore.getCachedSession()) {
        void guardEngine.startWatching().then((snap) => {
          if (snap.status === 'waiting_proxy') {
            showMainWindow();
            if (process.env.CLEANKEEPER_E2E !== '1' && Notification.isSupported()) {
              const missingTunOnly = Boolean(
                snap.lastReport &&
                  snap.lastReport.detectedProxyState !== 'no_proxy' &&
                  !snap.lastReport.tunActive
              );
              new Notification({
                title: missingTunOnly
                  ? 'CleanKeeper 提醒：请开启虚拟网卡 (TUN)'
                  : 'CleanKeeper 提醒：请先开启代理与虚拟网卡 (TUN)',
                body: missingTunOnly
                  ? '检测到仅开启系统代理，UDP/命令行存在泄露风险，请开启虚拟网卡 (TUN) 后再使用 AI 软件'
                  : '暂未检测到代理与虚拟网卡 (TUN)，请先开启后再使用 AI 软件',
              }).show();
            }
          }
        });
      }
    }, 800);
  }

  setTimeout(() => {
    void (async () => {
      try {
        const currentCfg = configStore.get();
        const defaultAutoBackfillIds = new Set(['claude-desktop', 'codex', 'orca', 'cursor', 'chatgpt']);
        const isTransientPath = (p?: string) =>
          Boolean(p && /(daemon-host-profiles|\\temp\\|\\cache\\)/i.test(p));
        const needsBackfill =
          process.platform === 'darwin' ||
          currentCfg.apps.some(
            (a) =>
              a.region !== 'domestic' &&
              (a.enabled || defaultAutoBackfillIds.has(a.id)) &&
              (!a.executablePath || !fs.existsSync(a.executablePath) || isTransientPath(a.executablePath))
          );
        if (!needsBackfill) return;

        const scanned = await scanLocalApps(currentCfg.apps);
        const byId = new Map(scanned.map((d) => [d.id, d]));
        let changed = false;
        const nextApps = await Promise.all(
          currentCfg.apps.map(async (a) => {
            if (a.region === 'domestic') return a;
            const hasValidExe = Boolean(
              a.executablePath &&
                fs.existsSync(a.executablePath) &&
                !isTransientPath(a.executablePath)
            );
            if (process.platform === 'darwin' && hasValidExe && a.executablePath!.toLowerCase().endsWith('.app')) {
              const freshIcon = await extractFileIconDataUrl(a.executablePath);
              if (freshIcon && freshIcon !== a.iconDataUrl) {
                changed = true;
                return { ...a, iconDataUrl: freshIcon };
              }
            }
            if (!a.enabled && !defaultAutoBackfillIds.has(a.id)) return a;
            if (hasValidExe && a.iconDataUrl) return a;
            const matched = byId.get(a.id);
            if (!matched?.executablePath) return a;
            changed = true;
            return {
              ...a,
              executablePath: hasValidExe ? a.executablePath : matched.executablePath,
              iconDataUrl: matched.iconDataUrl || a.iconDataUrl,
            };
          })
        );
        if (changed) {
          saveAndBroadcastConfig({ ...currentCfg, apps: nextApps });
          void guardEngine.syncAfterConfigUpdate();
        }
      } catch {
      }
    })();
  }, 1500);

  setTimeout(() => {
    void listInstalledApps();
  }, 3500);

  if (process.env.CLEANKEEPER_E2E !== '1') {
    setTimeout(() => {
      void runSilentUpdateCheck();
    }, 12_000);
    updateCheckInterval = setInterval(() => {
      void runSilentUpdateCheck();
    }, 6 * 3600_000);
  }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });
  });
}

app.on('before-quit', (event) => {
  isQuitting = true;
  if (updateCheckInterval) {
    clearInterval(updateCheckInterval);
    updateCheckInterval = null;
  }
  if (tripAutoHideTimer) {
    clearTimeout(tripAutoHideTimer);
    tripAutoHideTimer = null;
  }
  guardEngine?.setWindowVisible(false);
  if (quitCleanupDone || !guardEngine) return;
  event.preventDefault();
  quitCleanupDone = true;
  const cleanup = guardEngine.cleanupOnQuit().catch(() => {});
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 8000));
  void Promise.race([cleanup, timeout]).finally(() => {
    guardEngine?.dispose();
    app.quit();
  });
});
