export type GuardMode = 'lite' | 'strict';
export type ProxyMode = 'rule' | 'global' | 'direct';
export type TripAction = 'kill_process' | 'firewall_block' | 'disable_network';
export type GuardStatus = 'idle' | 'waiting_proxy' | 'watching' | 'tripped';
export type DetectedProxyState = 'no_proxy' | 'rule' | 'global' | 'unknown';
export type HealthVerdict = 'clean' | 'caution' | 'danger' | 'unknown';
export type ThemeMode = 'system' | 'light' | 'dark';

export interface CloseRequestPayload {
  status: GuardStatus;
  detectedProxyState: DetectedProxyState;
}

export type AppRegion = 'overseas' | 'domestic';

export interface ProtectedApp {
  id: string;
  name: string;
  category: 'ai' | 'dev' | 'social' | 'browser' | 'custom';
  region: AppRegion;
  processNames: string[];
  executablePath?: string;
  iconDataUrl?: string;
  includeProcessTree: boolean;
  enabled: boolean;
  launchLocked?: boolean;
}

export interface DiscoveredApp {
  id: string;
  name: string;
  category: 'ai' | 'dev' | 'social' | 'browser' | 'custom';
  region: AppRegion;
  processNames: string[];
  executablePath?: string;
  iconDataUrl?: string;
  isRunning: boolean;
  recommended: boolean;
}

export interface UserSession {
  userId?: string;
  appId?: string;
  email: string;
  displayName: string;
  avatarId: string;
  isGuest: boolean;
  membershipTier?: string;
  membershipType?: string;
  membershipActive?: boolean;
  membershipExpiresAt?: string | null;
  cloudVerified?: boolean;
  loggedInAt: string;
}

export interface AuthResult {
  ok: boolean;
  session?: UserSession;
  sessionToken?: string;
  sessionExpiresAt?: string;
  error?: string;
}

export interface LogoutResult {
  ok: boolean;
  cloudRevoked: boolean;
  message?: string;
}

export interface AuthClientConfig {
  cloudEnabled: boolean;
  turnstileSiteKey: string;
  turnstileVerifyUrl: string;
  verifyPreloadUrl?: string;
}

export interface RemoteAppConfig {
  appId: string;
  appName?: string;
  billingEnabled?: boolean;
  turnstileEnabled?: boolean;
  otpCooldownSec?: number;
  otpTtlSec?: number;
  latestVersion: string;
  winDownloadUrl: string;
  macDownloadUrl: string;
  releaseNotes: string;
  communityTitle: string;
  communitySlogan: string;
  communityQrUrl: string;
  announcementEnabled: boolean;
  announcementTitle: string;
  announcementBody: string;
}

export interface SendOtpResult {
  ok: boolean;
  mode?: 'cloud' | 'local_preview';
  cooldownSec?: number;
  retryAfter?: number;
  outcome?: 'rejected' | 'unknown';
  previewCode?: string;
  message?: string;
  error?: string;
}

export interface GuardPolicy {
  mode: GuardMode;
  proxyMode: ProxyMode;
  checkIntervalSec: number;
  minPurityScore: number;
  lockedIp: string;
  proxyAddress: string;
  blockedCountries: string[];
  requireConsistentExit: boolean;
  watchInterfaceChanges: boolean;
  killOnTrip: boolean;
  tripAction: TripAction;
  silentOnGuard: boolean;
  autoStartOnLogin: boolean;
  autoGuardOnStart: boolean;
  autoElevateOnWindows?: boolean;
  blockOverseasWhenNoProxy: boolean;
  theme: ThemeMode;
}

export interface CleanKeeperConfig {
  policy: GuardPolicy;
  apps: ProtectedApp[];
  hiddenAppIds?: string[];
}

export interface IpInspectionReport {
  checkedAt: string;
  proxyMode: ProxyMode;
  detectedProxyState: DetectedProxyState;
  defaultIp: string | null;
  directIp: string | null;
  cloudflareIp: string | null;
  cloudflareLoc: string | null;
  cloudflareColo: string | null;
  cloudflareWarp: string | null;
  cloudflareHttp: string | null;
  cloudflareTls: string | null;
  chinaIp: string | null;
  chinaLocation: string | null;
  exitConsistent: boolean;
  countryCode: string | null;
  countryName: string | null;
  regionName: string | null;
  city: string | null;
  asn: string | null;
  org: string | null;
  ipTimezone: string | null;
  localTimezone: string;
  timezoneMatch: boolean;
  ipType: 'residential' | 'datacenter' | 'business' | 'unknown';
  isDatacenter: boolean;
  isProxy: boolean;
  isVpn: boolean;
  isTor: boolean;
  isCrawler: boolean;
  isAbuser: boolean;
  isBlockedRegion: boolean;
  dnsServers: string[];
  dnsProvider: string;
  dnsExitIp: string | null;
  dnsExitGeo: string | null;
  dnsLeakWarning: boolean;
  publicIpv6Addresses: string[];
  outboundIpv6: string | null;
  ipv6Status: 'isolated' | 'proxied' | 'leaked';
  hasPublicIpv6Leak: boolean;
  tunActive: boolean;
  activeInterfaceCount: number;
  proxyEnvVars: string[];
  proxyAlive: boolean | null;
  purityScore: number;
  verdict: HealthVerdict;
  reasons: string[];
  error?: string;
}

export interface CustomIpLookupResult {
  ip: string;
  countryCode: string | null;
  countryName: string | null;
  regionName: string | null;
  city: string | null;
  asn: string | null;
  org: string | null;
  timezone: string | null;
  ipType: 'residential' | 'datacenter' | 'unknown';
  isDatacenter: boolean;
  isProxy: boolean;
  purityScore: number;
  error?: string;
}

export type ConnectivityRegionId = 'cn' | 'jp' | 'us' | 'global';

export interface ConnectivitySiteResult {
  id: string;
  name: string;
  region: ConnectivityRegionId;
  url: string;
  ok: boolean;
  latencyMs: number | null;
  level: 'good' | 'fair' | 'slow' | 'timeout';
}

export interface PingTargetResult {
  target: string;
  label: string;
  region: string;
  minMs: number | null;
  avgMs: number | null;
  maxMs: number | null;
  lossPercent: number;
  samples: Array<number | null>;
}

export interface OfficialServiceStatus {
  id: string;
  name: string;
  category: 'ai' | 'cloud' | 'dev';
  indicator: 'none' | 'minor' | 'major' | 'critical' | 'unknown';
  description: string;
  latencyMs: number | null;
  updatedAt: string | null;
}

export interface GuardEvent {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'danger' | 'success';
  message: string;
}

export interface ProcessMatch {
  pid: number;
  ppid: number;
  name: string;
  appId: string;
  appName: string;
  isChild: boolean;
  executablePath?: string;
}

export interface LatencySample {
  timestamp: string;
  ms: number | null;
}

export interface AppMetaInfo {
  version: string;
  repoUrl: string;
  platform: string;
}

export interface UpdateCheckResult {
  status: 'up_to_date' | 'update_available' | 'unconfigured' | 'error';
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  downloadUrl: string | null;
  checkedAt: string;
  message: string;
}

export interface RelaunchAdminResult {
  ok: boolean;
  error?: string;
}

export interface GuardStateSnapshot {
  status: GuardStatus;
  startedAt: string | null;
  platform: string;
  firewallActive: boolean;
  isAdminPrivileged: boolean;
  sealedLaunchLockIds: string[];
  autoShieldedAppIds: string[];
  lastReport: IpInspectionReport | null;
  activeProcesses: ProcessMatch[];
  lastTripReason: string | null;
  events: GuardEvent[];
  latencyHistory: LatencySample[];
}

export interface ResetTripResult {
  ok: boolean;
  forced: boolean;
  reason?: string;
  snapshot: GuardStateSnapshot;
}

export interface SafeLaunchResult {
  ok: boolean;
  appId: string;
  appName: string;
  reason?: string;
  message: string;
  snapshot: GuardStateSnapshot;
}

export interface LaunchLockActionResult {
  ok: boolean;
  locked: boolean;
  message: string;
  config: CleanKeeperConfig;
  snapshot: GuardStateSnapshot;
}

export type FeedbackCategory = 'bug' | 'feature' | 'compat' | 'other';

export interface FeedbackDiagnosticsSummary {
  platform: string;
  arch: string;
  appVersion: string;
  guardStatus: GuardStatus;
  guardMode: GuardMode;
  proxyMode: ProxyMode;
  tripAction: TripAction;
  verdict: HealthVerdict;
  purityScore: number | null;
  exitConsistent: boolean | null;
  dnsLeakWarning: boolean | null;
  ipv6Status: 'isolated' | 'proxied' | 'leaked' | 'unknown';
  timezoneMatch: boolean | null;
  proxyDetected: boolean;
  enabledAppsCount: number;
}

export interface FeedbackSubmitInput {
  category: FeedbackCategory;
  content: string;
  contact?: string;
  includeDiagnostics: boolean;
}

export interface FeedbackSubmitResult {
  ok: boolean;
  id?: string;
  message?: string;
  error?: string;
}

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

declare global {
  interface Window {
    cleanKeeper: CleanKeeperApi;
  }
}
