import { contextBridge, ipcRenderer } from 'electron';
import {
  AppMetaInfo,
  AuthClientConfig,
  AuthResult,
  CleanKeeperConfig,
  CloseRequestPayload,
  ConnectivityRegionId,
  ConnectivitySiteResult,
  CustomIpLookupResult,
  DiscoveredApp,
  FeedbackSubmitInput,
  FeedbackSubmitResult,
  GuardStateSnapshot,
  IpInspectionReport,
  LaunchLockActionResult,
  LogoutResult,
  OfficialServiceStatus,
  PingTargetResult,
  RelaunchAdminResult,
  RemoteAppConfig,
  ResetTripResult,
  SafeLaunchResult,
  SendOtpResult,
  UpdateCheckResult,
  UserSession,
} from './types';

export interface CleanKeeperApi {
  getSession: () => Promise<UserSession | null>;
  getAuthConfig: () => Promise<AuthClientConfig>;
  getRemoteAppConfig: () => Promise<RemoteAppConfig | null>;
  sendVerificationCode: (
    email: string,
    password: string,
    captchaToken: string,
    displayName?: string,
    avatarId?: string
  ) => Promise<SendOtpResult>;
  register: (
    email: string,
    password: string,
    code: string,
    displayName?: string,
    avatarId?: string
  ) => Promise<AuthResult>;
  login: (email: string, password: string, captchaToken?: string) => Promise<AuthResult>;
  sendResetCode: (email: string, captchaToken: string) => Promise<SendOtpResult>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<AuthResult>;
  enterAsGuest: () => Promise<AuthResult>;
  updateProfile: (displayName: string, avatarId: string) => Promise<UserSession | null>;
  logout: () => Promise<LogoutResult>;
  getConfig: () => Promise<CleanKeeperConfig>;
  saveConfig: (config: CleanKeeperConfig) => Promise<CleanKeeperConfig>;
  getState: () => Promise<GuardStateSnapshot>;
  inspectNow: () => Promise<IpInspectionReport>;
  lookupCustomIp: (ip: string) => Promise<CustomIpLookupResult>;
  startWatching: () => Promise<GuardStateSnapshot>;
  stopWatching: () => Promise<GuardStateSnapshot>;
  resetTrip: (force?: boolean) => Promise<ResetTripResult>;
  emergencyKill: () => Promise<GuardStateSnapshot>;
  safeLaunchApp: (appId: string) => Promise<SafeLaunchResult>;
  toggleAppLaunchLock: (
    appId: string,
    locked: boolean,
    executablePath?: string
  ) => Promise<LaunchLockActionResult>;
  unlockAllLaunchLocks: () => Promise<LaunchLockActionResult>;
  refreshProcesses: () => Promise<GuardStateSnapshot>;
  scanLocalApps: () => Promise<DiscoveredApp[]>;
  listInstalledApps: () => Promise<DiscoveredApp[]>;
  getFileIcon: (filePath: string) => Promise<string | undefined>;
  pickExecutable: () => Promise<string | null>;
  runConnectivityTest: (region?: ConnectivityRegionId) => Promise<ConnectivitySiteResult[]>;
  runPingBatch: (customTarget?: string) => Promise<PingTargetResult[]>;
  fetchOfficialServiceStatuses: () => Promise<OfficialServiceStatus[]>;
  getAppMeta: () => Promise<AppMetaInfo>;
  checkForUpdates: () => Promise<UpdateCheckResult>;
  getLatestUpdate: () => Promise<UpdateCheckResult | null>;
  relaunchAsAdmin: () => Promise<RelaunchAdminResult>;
  submitFeedback: (input: FeedbackSubmitInput) => Promise<FeedbackSubmitResult>;
  openExternal: (url: string) => Promise<void>;
  hideToBackground: () => Promise<void>;
  quitApp: () => Promise<void>;
  onStateChange: (cb: (state: GuardStateSnapshot) => void) => () => void;
  onConfigChange: (cb: (config: CleanKeeperConfig) => void) => () => void;
  onSessionChange: (cb: (session: UserSession | null) => void) => () => void;
  onCloseRequested: (cb: (payload: CloseRequestPayload) => void) => () => void;
  onUpdateAvailable: (cb: (update: UpdateCheckResult) => void) => () => void;
}

const api: CleanKeeperApi = {
  getSession: () => ipcRenderer.invoke('ck:getSession'),
  getAuthConfig: () => ipcRenderer.invoke('ck:getAuthConfig'),
  getRemoteAppConfig: () => ipcRenderer.invoke('ck:getRemoteAppConfig'),
  sendVerificationCode: (email, password, captchaToken, displayName, avatarId) =>
    ipcRenderer.invoke(
      'ck:sendVerificationCode',
      email,
      password,
      captchaToken,
      displayName,
      avatarId
    ),
  register: (email, password, code, displayName, avatarId) =>
    ipcRenderer.invoke('ck:register', email, password, code, displayName, avatarId),
  login: (email, password, captchaToken) =>
    ipcRenderer.invoke('ck:login', email, password, captchaToken),
  sendResetCode: (email, captchaToken) =>
    ipcRenderer.invoke('ck:sendResetCode', email, captchaToken),
  resetPassword: (email, code, newPassword) =>
    ipcRenderer.invoke('ck:resetPassword', email, code, newPassword),
  enterAsGuest: () => ipcRenderer.invoke('ck:enterAsGuest'),
  updateProfile: (displayName, avatarId) =>
    ipcRenderer.invoke('ck:updateProfile', displayName, avatarId),
  logout: () => ipcRenderer.invoke('ck:logout'),
  getConfig: () => ipcRenderer.invoke('ck:getConfig'),
  saveConfig: (config) => ipcRenderer.invoke('ck:saveConfig', config),
  getState: () => ipcRenderer.invoke('ck:getState'),
  inspectNow: () => ipcRenderer.invoke('ck:inspectNow'),
  lookupCustomIp: (ip) => ipcRenderer.invoke('ck:lookupCustomIp', ip),
  startWatching: () => ipcRenderer.invoke('ck:startWatching'),
  stopWatching: () => ipcRenderer.invoke('ck:stopWatching'),
  resetTrip: (force) => ipcRenderer.invoke('ck:resetTrip', Boolean(force)),
  emergencyKill: () => ipcRenderer.invoke('ck:emergencyKill'),
  safeLaunchApp: (appId) => ipcRenderer.invoke('ck:safeLaunchApp', appId),
  toggleAppLaunchLock: (appId, locked, executablePath) =>
    ipcRenderer.invoke('ck:toggleAppLaunchLock', appId, Boolean(locked), executablePath),
  unlockAllLaunchLocks: () => ipcRenderer.invoke('ck:unlockAllLaunchLocks'),
  refreshProcesses: () => ipcRenderer.invoke('ck:refreshProcesses'),
  scanLocalApps: () => ipcRenderer.invoke('ck:scanLocalApps'),
  listInstalledApps: () => ipcRenderer.invoke('ck:listInstalledApps'),
  getFileIcon: (filePath) => ipcRenderer.invoke('ck:getFileIcon', filePath),
  pickExecutable: () => ipcRenderer.invoke('ck:pickExecutable'),
  runConnectivityTest: (region) => ipcRenderer.invoke('ck:runConnectivityTest', region),
  runPingBatch: (customTarget) => ipcRenderer.invoke('ck:runPingBatch', customTarget),
  fetchOfficialServiceStatuses: () => ipcRenderer.invoke('ck:fetchOfficialServiceStatuses'),
  getAppMeta: () => ipcRenderer.invoke('ck:getAppMeta'),
  checkForUpdates: () => ipcRenderer.invoke('ck:checkForUpdates'),
  getLatestUpdate: () => ipcRenderer.invoke('ck:getLatestUpdate'),
  relaunchAsAdmin: () => ipcRenderer.invoke('ck:relaunchAsAdmin'),
  submitFeedback: (input) => ipcRenderer.invoke('ck:submitFeedback', input),
  openExternal: (url) => ipcRenderer.invoke('ck:openExternal', url),
  hideToBackground: () => ipcRenderer.invoke('ck:hideToBackground'),
  quitApp: () => ipcRenderer.invoke('ck:quitApp'),
  onStateChange: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: GuardStateSnapshot) =>
      cb(snapshot);
    ipcRenderer.on('ck:state', handler);
    return () => ipcRenderer.removeListener('ck:state', handler);
  },
  onConfigChange: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, next: CleanKeeperConfig) => cb(next);
    ipcRenderer.on('ck:config', handler);
    return () => ipcRenderer.removeListener('ck:config', handler);
  },
  onSessionChange: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, next: UserSession | null) => cb(next);
    ipcRenderer.on('ck:session', handler);
    return () => ipcRenderer.removeListener('ck:session', handler);
  },
  onCloseRequested: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: CloseRequestPayload) =>
      cb(payload);
    ipcRenderer.on('ck:close-requested', handler);
    return () => ipcRenderer.removeListener('ck:close-requested', handler);
  },
  onUpdateAvailable: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, update: UpdateCheckResult) => cb(update);
    ipcRenderer.on('ck:update-available', handler);
    return () => ipcRenderer.removeListener('ck:update-available', handler);
  },
};

contextBridge.exposeInMainWorld('cleanKeeper', api);
