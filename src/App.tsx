import React, { useEffect, useRef, useState } from 'react';
import {
  Home,
  Globe,
  Sparkles,
  Award,
  Wifi,
  ShieldAlert,
  Radar,
  Cloud,
  Gauge,
  Server,
  FileSearch,
  CreditCard,
  Settings,
  Users,
  BookOpen,
  MessageSquarePlus,
  X,
  AlertTriangle,
  RotateCcw,
  RefreshCw,
  Play,
  Pause,
  ArrowRight,
  Minimize2,
  Clock,
  ArrowUpCircle,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import {
  CleanKeeperConfig,
  CloseRequestPayload,
  DiscoveredApp,
  GuardStateSnapshot,
  RemoteAppConfig,
  ThemeMode,
  UpdateCheckResult,
  UserSession,
} from './types';
import { CleanKeeperLogo } from './components/BrandLogo';
import {
  AVATAR_OPTIONS,
  getAvatarLabel,
  isPresetAvatarLabel,
  normalizeAvatarId,
  UserAvatar,
} from './components/Avatars';
import { CommunityQrCode } from './components/Primitives';
import { HoverTip } from './components/Tooltip';
import { ErrorBoundary } from './components/ErrorBoundary';
import NetCoffeeEmbed, { ArticlePopupPayload } from './components/NetCoffeeEmbed';
import WelcomeModal from './components/WelcomeModal';
import FeedbackModal from './components/FeedbackModal';
import AuthPage from './pages/AuthPage';
import OverviewPage from './pages/OverviewPage';
import SettingsPage from './pages/SettingsPage';

type TabKey =
  | 'overview'
  | 'nc-ip'
  | 'nc-claude'
  | 'nc-score'
  | 'nc-link'
  | 'nc-dns'
  | 'nc-webrtc'
  | 'nc-cloudflare'
  | 'nc-ping'
  | 'nc-status'
  | 'nc-whois'
  | 'nc-card'
  | 'settings';

interface NetCoffeeToolSpec {
  key: TabKey;
  label: string;
  tip: string;
  url: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NET_COFFEE_TOOLS: NetCoffeeToolSpec[] = [
  { key: 'nc-ip', label: 'IP 查询与分流', tip: '查看当前出口 IP 及 35+ 网站实时分流测试', url: 'https://ip.net.coffee/', icon: Globe },
  { key: 'nc-claude', label: 'Claude AI 检测', tip: '检测 Claude 出口 IP 纯净度、风控评分与设备指纹', url: 'https://ip.net.coffee/claude/', icon: Sparkles },
  { key: 'nc-score', label: 'IP 评分查询', tip: '深度 IP 评分、BGP 拓扑、12 项 DNSBL 黑名单与地图', url: 'https://ip.net.coffee/ip/', icon: Award },
  { key: 'nc-link', label: '网络连通测试', tip: '中 / 日 / 美 / 全球 60 站点实时连通与延迟测试', url: 'https://ip.net.coffee/link/', icon: Wifi },
  { key: 'nc-dns', label: 'DNS 泄露', tip: '自建权威 DNS 快速与深度泄露检测', url: 'https://ip.net.coffee/dns/', icon: ShieldAlert },
  { key: 'nc-webrtc', label: 'WebRTC 泄露', tip: 'STUN 多节点 UDP 泄露与分流校验', url: 'https://ip.net.coffee/webrtc/', icon: Radar },
  { key: 'nc-cloudflare', label: 'Cloudflare 节点', tip: '边缘节点、Turnstile 无感校验、多等级延迟与测速', url: 'https://ip.net.coffee/cloudflare/', icon: Cloud },
  { key: 'nc-ping', label: '全球 Ping', tip: '全球 20 个远程节点实测目标 IP 延迟', url: 'https://ip.net.coffee/ping/', icon: Gauge },
  { key: 'nc-status', label: '服务状态', tip: '全球 31 个 AI / 云服务 / 开发平台官方故障监控', url: 'https://ip.net.coffee/status/', icon: Server },
  { key: 'nc-whois', label: 'WHOIS 查询', tip: '域名、IP 与 ASN 的 RDAP / WHOIS 双通道查询', url: 'https://ip.net.coffee/whois/', icon: FileSearch },
  { key: 'nc-card', label: 'IP 信息卡片', tip: '22 种风格 + 60+ 贴图动态 SVG IP 卡片生成器', url: 'https://card.net.coffee/ip/', icon: CreditCard },
];

export default function App() {
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [session, setSession] = useState<UserSession | null>(null);
  const [config, setConfig] = useState<CleanKeeperConfig | null>(null);
  const [state, setState] = useState<GuardStateSnapshot | null>(null);
  const [tab, setTab] = useState<TabKey>('overview');
  const [checking, setChecking] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [embedRefreshToken, setEmbedRefreshToken] = useState(0);

  const [discoveredApps, setDiscoveredApps] = useState<DiscoveredApp[]>([]);
  const [scanningApps, setScanningApps] = useState(false);
  const [showCommunityModal, setShowCommunityModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [welcomeModalView, setWelcomeModalView] = useState<'intro' | 'guide' | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockBlockedReason, setUnlockBlockedReason] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editAvatar, setEditAvatar] = useState('aurora');
  const [articleModal, setArticleModal] = useState<ArticlePopupPayload | null>(null);
  const [remoteConfig, setRemoteConfig] = useState<RemoteAppConfig | null>(null);
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [closeConfirmPayload, setCloseConfirmPayload] = useState<CloseRequestPayload | null>(null);
  const [closeActionBusy, setCloseActionBusy] = useState(false);
  const [showNoProxyModal, setShowNoProxyModal] = useState(false);
  const [showPauseConfirm, setShowPauseConfirm] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [elevatingAdmin, setElevatingAdmin] = useState(false);
  const [elevateNotice, setElevateNotice] = useState<string | null>(null);
  const [dismissedAdminBanner, setDismissedAdminBanner] = useState(false);
  const waitingProxyPromptedRef = useRef(false);

  useEffect(() => {
    let unsubState: (() => void) | undefined;
    let unsubConfig: (() => void) | undefined;
    let unsubSession: (() => void) | undefined;
    let unsubCloseReq: (() => void) | undefined;
    let unsubUpdate: (() => void) | undefined;
    (async () => {
      const [sess, cfg, snap] = await Promise.all([
        window.cleanKeeper.getSession(),
        window.cleanKeeper.getConfig(),
        window.cleanKeeper.getState(),
      ]);
      setSession(sess);
      setConfig(cfg);
      setState(snap);
      if (sess && snap.status !== 'waiting_proxy') {
        setWelcomeModalView('intro');
      }
      setSessionLoaded(true);
      unsubState = window.cleanKeeper.onStateChange((next) => setState(next));
      unsubConfig = window.cleanKeeper.onConfigChange((next) => setConfig(next));
      unsubSession = window.cleanKeeper.onSessionChange((next) => setSession(next));
      unsubCloseReq = window.cleanKeeper.onCloseRequested((payload) => {
        setCloseConfirmPayload(payload);
      });
      unsubUpdate = window.cleanKeeper.onUpdateAvailable((upd) => {
        if (upd?.status === 'update_available') {
          setAvailableUpdate(upd);
        }
      });
      void window.cleanKeeper.getRemoteAppConfig().then((rc) => {
        if (rc) setRemoteConfig(rc);
      });
      void window.cleanKeeper.getLatestUpdate().then((upd) => {
        if (upd?.status === 'update_available') {
          setAvailableUpdate(upd);
        }
      });
    })();
    return () => {
      if (unsubState) unsubState();
      if (unsubConfig) unsubConfig();
      if (unsubSession) unsubSession();
      if (unsubCloseReq) unsubCloseReq();
      if (unsubUpdate) unsubUpdate();
    };
  }, []);

  useEffect(() => {
    if (state?.status === 'watching') {
      waitingProxyPromptedRef.current = false;
      setShowNoProxyModal(false);
      setCloseConfirmPayload(null);
    } else if (state?.status === 'waiting_proxy') {
      if (!waitingProxyPromptedRef.current) {
        waitingProxyPromptedRef.current = true;
        setWelcomeModalView((cur) => (cur === 'intro' ? null : cur));
        setShowNoProxyModal(true);
      }
    } else {
      waitingProxyPromptedRef.current = false;
    }
  }, [state?.status]);

  useEffect(() => {
    const mode: ThemeMode = config?.policy.theme || 'system';
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = mode === 'dark' || (mode === 'system' && media.matches);
      setIsDark(dark);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [config?.policy.theme]);

  const handleScanLocalApps = async () => {
    setScanningApps(true);
    try {
      const list = await window.cleanKeeper.scanLocalApps();
      setDiscoveredApps(list);
    } finally {
      setScanningApps(false);
    }
  };

  if (!sessionLoaded || !config || !state) {
    return (
      <div className="flex h-screen items-center justify-center bg-white text-sm text-neutral-400 dark:bg-[#1c1c1e]">
        CleanKeeper · 正在核验会话状态...
      </div>
    );
  }

  if (!session) {
    return (
      <AuthPage
        notice={logoutNotice}
        onAuthenticated={(next) => {
          setLogoutNotice(null);
          setSession(next);
          setWelcomeModalView('intro');
        }}
      />
    );
  }

  const updateConfig = async (next: CleanKeeperConfig) => {
    const prevProxyMode = config.policy.proxyMode || 'rule';
    const nextProxyMode = next.policy.proxyMode || 'rule';
    setConfig(next);
    await window.cleanKeeper.saveConfig(next);
    if (prevProxyMode !== nextProxyMode) {
      void handleInspect();
    }
  };

  const handleInspect = async () => {
    setChecking(true);
    try {
      await window.cleanKeeper.inspectNow();
    } finally {
      setChecking(false);
    }
  };

  const handleToggleGuard = async () => {
    if (state.status === 'watching') {
      void window.cleanKeeper.refreshProcesses();
      setShowPauseConfirm(true);
      return;
    }
    setToggling(true);
    try {
      if (state.status === 'waiting_proxy') {
        await window.cleanKeeper.stopWatching();
        setShowNoProxyModal(false);
      } else {
        const nextSnap = await window.cleanKeeper.startWatching();
        if (nextSnap.status === 'waiting_proxy') {
          waitingProxyPromptedRef.current = true;
          setShowNoProxyModal(true);
        }
      }
    } finally {
      setToggling(false);
    }
  };

  const confirmPauseGuard = async () => {
    if (toggling) return;
    setToggling(true);
    try {
      await window.cleanKeeper.stopWatching();
      setShowPauseConfirm(false);
    } finally {
      setToggling(false);
    }
  };

  const handleCloseGuardStartWatching = async () => {
    if (closeActionBusy) return;
    setCloseActionBusy(true);
    try {
      const nextSnap = await window.cleanKeeper.startWatching();
      setCloseConfirmPayload(null);
      if (nextSnap.status === 'watching') {
        await window.cleanKeeper.hideToBackground();
      } else if (nextSnap.status === 'waiting_proxy') {
        setShowNoProxyModal(true);
      }
    } finally {
      setCloseActionBusy(false);
    }
  };

  const handleCloseGuardHide = async () => {
    setCloseConfirmPayload(null);
    await window.cleanKeeper.hideToBackground();
  };

  const handleCloseGuardQuit = async () => {
    setCloseConfirmPayload(null);
    await window.cleanKeeper.quitApp();
  };

  const handleResetTrip = async (force = false) => {
    setUnlocking(true);
    try {
      const res = await window.cleanKeeper.resetTrip(force);
      if (res.ok) {
        setUnlockBlockedReason(null);
      } else {
        setUnlockBlockedReason(res.reason || '当前网络尚未恢复安全或仍在波动');
      }
    } finally {
      setUnlocking(false);
    }
  };

  const handleLockCurrentIp = async () => {
    const currentIp = state.lastReport?.defaultIp?.trim() || '';
    if (!currentIp) return;
    const isAlreadyLocked = config.policy.lockedIp.trim() === currentIp;
    await updateConfig({
      ...config,
      policy: { ...config.policy, lockedIp: isAlreadyLocked ? '' : currentIp },
    });
  };

  const handleUpdateLockedIpAndUnlock = async () => {
    const currentIp = state.lastReport?.defaultIp?.trim() || '';
    if (!currentIp) return;
    await updateConfig({
      ...config,
      policy: { ...config.policy, lockedIp: currentIp },
    });
    if (state.status === 'tripped') {
      await handleResetTrip(false);
    }
  };

  const handleClearLockedIpAndUnlock = async () => {
    await updateConfig({
      ...config,
      policy: { ...config.policy, lockedIp: '' },
    });
    if (state.status === 'tripped') {
      await handleResetTrip(false);
    }
  };

  const requestLogout = () => {
    setShowProfileModal(false);
    void window.cleanKeeper.refreshProcesses();
    setShowLogoutConfirm(true);
  };

  const confirmLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const res = await window.cleanKeeper.logout();
      setShowLogoutConfirm(false);
      setLogoutNotice(
        res && res.cloudRevoked === false
          ? res.message || '已退出本机，云端撤销未确认（如在公共设备，请联网后重新登录再退出）'
          : null
      );
      setSession(null);
    } finally {
      setLoggingOut(false);
    }
  };

  const openProfileEditor = () => {
    setEditName(session.displayName);
    setEditAvatar(normalizeAvatarId(session.avatarId));
    setShowProfileModal(true);
  };

  const handleSaveProfile = async () => {
    const effectiveName = editName.trim() || getAvatarLabel(editAvatar);
    const updated = await window.cleanKeeper.updateProfile(effectiveName, editAvatar);
    if (updated) setSession(updated);
    setShowProfileModal(false);
  };

  const handleRelaunchAsAdmin = async () => {
    if (elevatingAdmin) return;
    setElevatingAdmin(true);
    setElevateNotice(null);
    try {
      const res = await window.cleanKeeper.relaunchAsAdmin();
      if (!res.ok) {
        setElevateNotice(res.error || '未获得管理员授权，将继续以当前权限运行');
        setTimeout(() => setElevateNotice(null), 5000);
      }
    } finally {
      setElevatingAdmin(false);
    }
  };

  const activeNetCoffeeTool = NET_COFFEE_TOOLS.find((t) => t.key === tab) || null;

  const headerTitle =
    tab === 'overview'
      ? '总览'
      : tab === 'settings'
      ? '软件设置'
      : activeNetCoffeeTool?.label || 'CleanKeeper';

  const isWatching = state.status === 'watching';
  const isWaitingProxy = state.status === 'waiting_proxy';
  const isTripped = state.status === 'tripped';
  const isMissingTunOnly = Boolean(
    state.lastReport &&
      state.lastReport.detectedProxyState !== 'no_proxy' &&
      !state.lastReport.tunActive
  );
  const closeEffectiveProxyState =
    state.lastReport?.detectedProxyState || closeConfirmPayload?.detectedProxyState || 'unknown';
  const isCloseNoProxy =
    closeEffectiveProxyState === 'no_proxy' || state.lastReport?.tunActive === false;
  const proxyMode = config.policy.proxyMode || 'rule';
  const lockedIpTrimmed = config.policy.lockedIp.trim();
  const currentExitIp = state.lastReport?.defaultIp?.trim() || '';
  const isIpDriftBlocked = Boolean(
    lockedIpTrimmed && currentExitIp && lockedIpTrimmed !== currentExitIp
  );
  const runningProtectedAppNames = Array.from(
    new Set(
      state.activeProcesses
        .filter((p) => {
          const matched = config.apps.find((a) => a.id === p.appId);
          return matched ? matched.region !== 'domestic' && matched.enabled : true;
        })
        .map((p) => p.appName)
    )
  );

  return (
    <div className="flex h-screen bg-white text-neutral-900 dark:bg-[#1C1C1E] dark:text-neutral-100">
      <aside className="flex w-[212px] shrink-0 flex-col justify-between border-r border-[#E8E8ED] bg-[#F5F5F7] px-3 py-4 dark:border-[#2C2C2E] dark:bg-[#161618]">
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="mb-5 flex shrink-0 items-center gap-2.5 px-2.5">
            <CleanKeeperLogo size={28} />
            <span className="text-[15px] font-semibold tracking-tight text-neutral-900 dark:text-white">
              CleanKeeper
            </span>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
            <div>
              <div className="mb-1 px-2.5 text-[11px] font-medium text-neutral-400">核心守护</div>
              <nav className="space-y-0.5">
                <button
                  onClick={() => setTab('overview')}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                    tab === 'overview'
                      ? 'bg-neutral-900/[0.08] text-neutral-900 dark:bg-white/[0.11] dark:text-white'
                      : 'text-neutral-600 hover:bg-neutral-900/[0.04] dark:text-neutral-400 dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <Home className="h-4 w-4 shrink-0" />
                  <span>总览</span>
                </button>
              </nav>
            </div>

            <div>
              <div className="mb-1 px-2.5 text-[11px] font-medium text-neutral-400">网络诊断</div>
              <nav className="space-y-0.5">
                {NET_COFFEE_TOOLS.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.key;
                  return (
                    <button
                      key={item.key}
                      title={item.tip}
                      onClick={() => setTab(item.key)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                        active
                          ? 'bg-neutral-900/[0.08] text-neutral-900 dark:bg-white/[0.11] dark:text-white'
                          : 'text-neutral-600 hover:bg-neutral-900/[0.04] dark:text-neutral-400 dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>
        </div>

        <div className="mt-2 shrink-0 space-y-1 border-t border-[#E8E8ED] pt-3 dark:border-[#2C2C2E]">
          <button
            onClick={() => setWelcomeModalView('guide')}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-900/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.06]"
          >
            <BookOpen className="h-4 w-4 text-[#34C759]" />
            <span>使用教程</span>
          </button>

          <button
            onClick={() => setShowCommunityModal(true)}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-900/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.06]"
          >
            <Users className="h-4 w-4 text-[#4285F4]" />
            <span>AI 交流社群</span>
          </button>

          <button
            onClick={() => setShowFeedbackModal(true)}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-900/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.06]"
          >
            <MessageSquarePlus className="h-4 w-4 text-[#FF9500]" />
            <span>用户反馈</span>
          </button>

          <button
            onClick={() => setTab('settings')}
            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
              tab === 'settings'
                ? 'bg-neutral-900/[0.08] text-neutral-900 dark:bg-white/[0.11] dark:text-white'
                : 'text-neutral-700 hover:bg-neutral-900/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Settings className="h-4 w-4" />
              <span>软件设置</span>
            </span>
            {availableUpdate?.status === 'update_available' && (
              <span className="rounded-full bg-[#4285F4] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                新版
              </span>
            )}
          </button>
        </div>
      </aside>

      <div className="flex flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#ECECF0] bg-white px-7 dark:border-[#2C2C2E] dark:bg-[#1C1C1E]">
          <h1 className="text-[17px] font-semibold tracking-tight text-neutral-900 dark:text-white">
            {headerTitle}
          </h1>

          <div className="flex items-center gap-2.5">
            {activeNetCoffeeTool && (
              <HoverTip text="重新加载当前诊断页面">
                <button
                  onClick={() => setEmbedRefreshToken((v) => v + 1)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-neutral-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  刷新
                </button>
              </HoverTip>
            )}

            <HoverTip
              text={
                isWatching
                  ? '守护运行中 · 再次点击可暂停守护'
                  : isWaitingProxy
                  ? '正在等待代理开启，打开代理后自动进入守护 · 再次点击可停止等待'
                  : '点击启动实时守护（启动前自动执行网络体检）'
              }
            >
              <button
                disabled={toggling}
                onClick={() => void handleToggleGuard()}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  isWatching
                    ? 'border border-[#34C759]/35 bg-[#34C759]/12 text-[#1f8b3c] hover:bg-[#34C759]/20 dark:text-[#30D158]'
                    : isWaitingProxy
                    ? 'border border-[#FF9500]/35 bg-[#FF9500]/12 text-[#b86200] hover:bg-[#FF9500]/20 dark:text-[#FFB340]'
                    : 'bg-[#34C759] text-white hover:bg-[#2fb851] dark:bg-[#30D158]'
                }`}
              >
                {isWatching ? (
                  <>
                    <Pause className="h-3.5 w-3.5 fill-current" />
                    <span>守护中 · 暂停</span>
                  </>
                ) : isWaitingProxy ? (
                  <>
                    <Clock className="h-3.5 w-3.5" />
                    <span>等待代理中 · 取消</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>启动守护</span>
                  </>
                )}
              </button>
            </HoverTip>

            {isWatching && (
              <HoverTip text="隐藏主窗口与任务栏，在后台静默守护（点击或右键系统托盘可查看状态、改设置或唤回）">
                <button
                  onClick={() => void window.cleanKeeper.hideToBackground()}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-neutral-300 dark:hover:text-white"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>静默</span>
                </button>
              </HoverTip>
            )}

            {isTripped ? (
              <HoverTip
                text="解除前自动核验出口网络正常且网卡无变动；若需跳过检查可在提示窗中选择强制解除"
                align="right"
              >
                <button
                  disabled={unlocking}
                  onClick={() => void handleResetTrip(false)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0066d6] disabled:opacity-60 dark:bg-[#0A84FF]"
                >
                  <RotateCcw className={`h-3.5 w-3.5 ${unlocking ? 'animate-spin' : ''}`} />
                  {unlocking ? '核验网络中...' : '解除熔断'}
                </button>
              </HoverTip>
            ) : (
              <HoverTip
                text={`当前熔断方式：${
                  config.policy.tripAction === 'kill_process'
                    ? '强杀进程树（可在「软件设置」切为推荐的「仅断应用网」不关软件）'
                    : config.policy.tripAction === 'disable_network'
                    ? '整机断网（不关闭软件窗口）'
                    : '仅断应用网 · 推荐（仅从应用层断网，不关闭软件窗口）'
                }；免熔断白名单绝不受影响`}
                align="right"
              >
                <button
                  onClick={() => void window.cleanKeeper.emergencyKill()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#FF3B30]/35 bg-white px-3.5 py-1.5 text-xs font-medium text-[#FF3B30] transition-colors hover:bg-[#FF3B30]/8 dark:border-[#FF453A]/40 dark:bg-transparent dark:text-[#FF453A]"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  紧急熔断
                </button>
              </HoverTip>
            )}
          </div>
        </header>

        {availableUpdate?.status === 'update_available' &&
          availableUpdate.latestVersion &&
          dismissedUpdateVersion !== availableUpdate.latestVersion && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#4285F4]/25 bg-[#4285F4]/10 px-7 py-2 text-xs font-medium text-[#1d5fd1] dark:border-[#60A5FA]/30 dark:bg-[#4285F4]/15 dark:text-[#93C5FD]">
              <div className="flex items-center gap-2">
                <ArrowUpCircle className="h-4 w-4 shrink-0" />
                <span>
                  发现新版本 v{availableUpdate.latestVersion}（当前 v{availableUpdate.currentVersion}）
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowUpdateModal(true)}
                  className="rounded-lg border border-[#4285F4]/35 bg-white/90 px-2.5 py-1 text-xs font-medium text-[#1d5fd1] hover:bg-white dark:bg-[#242426] dark:text-[#93C5FD]"
                >
                  查看更新内容
                </button>
                {availableUpdate.downloadUrl && (
                  <button
                    type="button"
                    onClick={() => void window.cleanKeeper.openExternal(availableUpdate.downloadUrl!)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#4285F4] px-3 py-1 text-xs font-medium text-white hover:bg-[#3374e0]"
                  >
                    <span>立即下载</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  title="本次暂不提醒"
                  onClick={() => setDismissedUpdateVersion(availableUpdate.latestVersion)}
                  className="rounded-md p-1 text-[#1d5fd1]/70 hover:bg-[#4285F4]/15 hover:text-[#1d5fd1] dark:text-[#93C5FD]/70"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

        {state.platform === 'win32' &&
          !state.isAdminPrivileged &&
          !dismissedAdminBanner &&
          ((config.policy.tripAction || 'firewall_block') === 'firewall_block' ||
            config.policy.tripAction === 'disable_network' ||
            config.policy.mode === 'strict') && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#FF9500]/25 bg-[#FF9500]/10 px-7 py-2 text-xs font-medium text-[#9A5B00] dark:border-[#FF9F0A]/30 dark:bg-[#FF9F0A]/12 dark:text-[#FFB340]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>
                  {elevateNotice ||
                    '当前为普通权限：熔断时将自动降级为「强杀进程关闭窗口」。授权管理员后即可启用「仅断应用网不关窗」与免弹窗高权限开机自启'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={elevatingAdmin}
                  onClick={() => void handleRelaunchAsAdmin()}
                  className="rounded-lg bg-[#FF9500] px-3 py-1 text-xs font-medium text-white hover:bg-[#e58600] disabled:opacity-60"
                >
                  {elevatingAdmin ? '正在申请权限...' : '一键以管理员身份重启'}
                </button>
                <button
                  type="button"
                  title="暂不提醒"
                  onClick={() => setDismissedAdminBanner(true)}
                  className="rounded-md p-1 text-[#9A5B00]/70 hover:bg-[#FF9500]/15 hover:text-[#9A5B00] dark:text-[#FFB340]/70"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

        {isWaitingProxy && !isTripped && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 border-b px-7 py-2.5 text-xs font-medium ${
              isMissingTunOnly
                ? 'border-[#FF3B30]/25 bg-[#FF3B30]/10 text-[#d72b22] dark:border-[#FF453A]/30 dark:bg-[#FF453A]/12 dark:text-[#FF6961]'
                : 'border-[#FF9500]/25 bg-[#FF9500]/10 text-[#9A5B00] dark:border-[#FF9F0A]/30 dark:bg-[#FF9F0A]/12 dark:text-[#FFB340]'
            }`}
          >
            <div className="flex items-center gap-2">
              {isMissingTunOnly ? (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              ) : (
                <Clock className="h-4 w-4 shrink-0" />
              )}
              <span>
                {isMissingTunOnly
                  ? '仅检测到系统代理，未开启虚拟网卡 (TUN) · UDP/命令行存在泄露风险，暂不放行守护（'
                  : '暂未检测到代理与虚拟网卡 (TUN) · 请先开启代理并启用虚拟网卡 (TUN) 后再使用 AI 软件（'}
                {config.policy.blockOverseasWhenNoProxy !== false
                  ? state.isAdminPrivileged
                    ? '已启用 0ms 防火墙断网防呆'
                    : '已启用 500ms 进程拦截防呆'
                  : '未开启自动防呆'}
                ，开启 TUN 后自动进入守护）
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={checking}
                onClick={() => void handleInspect()}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-medium text-white disabled:opacity-60 ${
                  isMissingTunOnly
                    ? 'bg-[#FF3B30] hover:bg-[#e03228]'
                    : 'bg-[#FF9500] hover:bg-[#e58600]'
                }`}
              >
                <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
                <span>{checking ? '检测中...' : '已开启，立即检测'}</span>
              </button>
              <button
                type="button"
                disabled={toggling}
                onClick={() => void handleToggleGuard()}
                className={`rounded-lg border bg-white/85 px-2.5 py-1 text-xs font-medium hover:bg-white disabled:opacity-60 dark:bg-[#242426] ${
                  isMissingTunOnly
                    ? 'border-[#FF3B30]/40 text-[#d72b22] dark:text-[#FF6961]'
                    : 'border-[#FF9500]/40 text-[#9A5B00] dark:text-[#FFB340]'
                }`}
              >
                停止等待
              </button>
            </div>
          </div>
        )}

        {isTripped && state.lastTripReason && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#FF3B30]/25 bg-[#FF3B30]/10 px-7 py-2.5 text-xs font-medium text-[#d72b22] dark:text-[#FF6961]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{state.lastTripReason}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isIpDriftBlocked && (
                <>
                  <button
                    disabled={unlocking}
                    onClick={() => void handleUpdateLockedIpAndUnlock()}
                    className="rounded-lg bg-[#34C759] px-3 py-1 text-xs font-medium text-white hover:bg-[#2fb851] disabled:opacity-60"
                  >
                    {unlocking ? '核验中...' : '更新为当前 IP 并解除'}
                  </button>
                  {proxyMode !== 'global' && (
                    <button
                      disabled={unlocking}
                      onClick={() => void handleClearLockedIpAndUnlock()}
                      className="rounded-lg border border-[#34C759]/45 bg-white/90 px-2.5 py-1 text-xs font-medium text-[#1f8b3c] hover:bg-white disabled:opacity-60 dark:bg-[#242426] dark:text-[#30D158]"
                    >
                      放开 IP 锁定并解除
                    </button>
                  )}
                </>
              )}
              <button
                disabled={unlocking}
                onClick={() => void handleResetTrip(false)}
                className="rounded-lg bg-[#FF3B30] px-3 py-1 text-xs font-medium text-white hover:bg-[#e03228] disabled:opacity-60"
              >
                {unlocking ? '核验中...' : '检测并解除'}
              </button>
              <button
                disabled={unlocking}
                onClick={() => void handleResetTrip(true)}
                className="rounded-lg border border-[#FF3B30]/40 bg-white/80 px-2.5 py-1 text-xs font-medium text-[#d72b22] hover:bg-white dark:bg-[#242426] dark:text-[#FF6961]"
              >
                强制解除
              </button>
            </div>
          </div>
        )}

        {activeNetCoffeeTool ? (
          <main className="flex flex-1 overflow-hidden">
            <ErrorBoundary key={activeNetCoffeeTool.key}>
              <NetCoffeeEmbed
                url={activeNetCoffeeTool.url}
                isDark={isDark}
                refreshToken={embedRefreshToken}
                onOpenArticle={(payload) => setArticleModal(payload)}
              />
            </ErrorBoundary>
          </main>
        ) : (
          <main className="flex-1 overflow-y-auto bg-[#F6F7F9] px-7 py-6 dark:bg-[#1C1C1E]">
            <ErrorBoundary key={tab}>
              {tab === 'overview' && (
                <OverviewPage
                  config={config}
                  state={state}
                  checking={checking}
                  unlocking={unlocking}
                  hideIp={false}
                  discoveredApps={discoveredApps}
                  scanningApps={scanningApps}
                  onInspect={() => void handleInspect()}
                  onLockCurrentIp={() => void handleLockCurrentIp()}
                  onUpdateLockedIpAndUnlock={() => void handleUpdateLockedIpAndUnlock()}
                  onClearLockedIpAndUnlock={() => void handleClearLockedIpAndUnlock()}
                  onScanApps={handleScanLocalApps}
                  onUpdateConfig={updateConfig}
                  onOpenSettings={() => setTab('settings')}
                  onRefreshProcs={async () => {
                    await window.cleanKeeper.refreshProcesses();
                  }}
                />
              )}

              {tab === 'settings' && (
                <SettingsPage
                  config={config}
                  session={session}
                  platform={state.platform}
                  isAdminPrivileged={state.isAdminPrivileged}
                  availableUpdate={availableUpdate}
                  elevatingAdmin={elevatingAdmin}
                  elevateNotice={elevateNotice}
                  onRelaunchAsAdmin={handleRelaunchAsAdmin}
                  onUpdateConfig={updateConfig}
                  onOpenProfileEditor={openProfileEditor}
                  onOpenFeedback={() => setShowFeedbackModal(true)}
                  onLogout={requestLogout}
                />
              )}
            </ErrorBoundary>
          </main>
        )}
      </div>

      {articleModal && (
        <div
          onClick={() => setArticleModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[80vh] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="flex items-center justify-between border-b border-[#ECECF0] px-6 py-4 dark:border-[#2C2C2E]">
              <h3 className="pr-4 text-[15px] font-semibold text-neutral-900 dark:text-white">
                {articleModal.title}
              </h3>
              <button
                onClick={() => setArticleModal(null)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5 text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-300">
              {articleModal.paragraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-[#ECECF0] bg-[#FBFBFD] px-6 py-3.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">
                  高质量 AI 资源交流社群
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-neutral-500 dark:text-neutral-400">
                  一起迈向无限可能的 AI 时代
                </div>
              </div>
              <button
                onClick={() => {
                  setArticleModal(null);
                  setShowCommunityModal(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#4285F4] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#3374e0]"
              >
                <span>加入社群</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {showProfileModal && (
        <div
          onClick={() => setShowProfileModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[340px] rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white">
                选择头像与昵称
              </h3>
              <button
                onClick={() => setShowProfileModal(false)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-4 gap-3">
              {AVATAR_OPTIONS.map((av) => (
                <button
                  key={av.id}
                  type="button"
                  onClick={() => {
                    setEditAvatar(av.id);
                    const emailPrefix = (session.email || '').split('@')[0];
                    if (isPresetAvatarLabel(editName) || editName.trim() === emailPrefix) {
                      setEditName(av.label);
                    }
                  }}
                  className={`flex flex-col items-center gap-1 rounded-xl p-2 transition-colors ${
                    editAvatar === av.id
                      ? 'bg-[#4285F4]/10 ring-2 ring-[#4285F4]'
                      : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <UserAvatar avatarId={av.id} size={36} />
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {av.label}
                  </span>
                </button>
              ))}
            </div>

            <input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder={`昵称（默认：${getAvatarLabel(editAvatar)}，可修改）`}
              className="mb-4 w-full rounded-xl border border-[#E2E2E7] bg-[#FBFBFD] px-3 py-2 text-sm text-neutral-900 focus:border-[#34C759] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-white"
            />

            <div className="flex gap-2">
              <button
                onClick={() => void handleSaveProfile()}
                className="flex-1 rounded-xl bg-[#34C759] py-2 text-xs font-medium text-white hover:bg-[#2fb851]"
              >
                保存
              </button>
              <button
                onClick={requestLogout}
                className="rounded-xl border border-[#E2E2E7] px-3.5 py-2 text-xs font-medium text-neutral-600 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:text-neutral-300"
              >
                切换账号
              </button>
            </div>
          </div>
        </div>
      )}

      {showCommunityModal && (
        <div
          onClick={() => setShowCommunityModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[340px] rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-white">
                  {remoteConfig?.communityTitle || '高质量 AI 资源交流社群'}
                </h3>
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                  {remoteConfig?.communitySlogan || '一起迈向无限可能的 AI 时代'}
                </p>
              </div>
              <button
                onClick={() => setShowCommunityModal(false)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-col items-center gap-3">
              <CommunityQrCode size={220} srcUrl={remoteConfig?.communityQrUrl || undefined} />
              <span className="text-[11px] text-neutral-400">
                微信扫码添加好友，备注 CleanKeeper 即可交流入群
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowCommunityModal(false);
                  setShowFeedbackModal(true);
                }}
                className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-[#FBFBFD] px-3.5 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200 dark:hover:bg-[#2C2C2E]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5 text-[#FF9500]" />
                <span>在线提交 Bug 反馈或功能建议</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {unlockBlockedReason && (
        <div
          onClick={() => setUnlockBlockedReason(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[430px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF3B30]/12 text-[#FF3B30]">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    网络核验未通过，暂未解除
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    为防止账号暴露直连，需网络恢复正常且稳定后解除
                  </p>
                </div>
              </div>
              <button
                onClick={() => setUnlockBlockedReason(null)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-5 rounded-xl bg-[#FF3B30]/8 px-3.5 py-3 text-xs leading-relaxed text-[#c92a22] dark:text-[#FF6961]">
              {unlockBlockedReason}
            </div>

            {isIpDriftBlocked && (
              <div className="mb-4 rounded-xl border border-[#ECECF0] bg-[#FAFBFD] px-3.5 py-2.5 text-xs text-neutral-600 dark:border-[#2C2C2E] dark:bg-[#1E1E20] dark:text-neutral-300">
                <div>
                  当前锁定基准为 <span className="font-mono font-semibold">{lockedIpTrimmed}</span>，
                  但实际出口为 <span className="font-mono font-semibold">{currentExitIp}</span>。
                </div>
                <div className="mt-1 text-[11px] text-neutral-400">
                  {proxyMode === 'global'
                    ? '全局模式下建议更新锁定为当前新节点 IP 后解除熔断。'
                    : '如已主动更换节点，可直接更新锁定为当前 IP，或放开 IP 锁定后自动解除熔断。'}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              {isIpDriftBlocked && (
                <>
                  <button
                    type="button"
                    disabled={unlocking}
                    onClick={() => void handleUpdateLockedIpAndUnlock()}
                    className="rounded-xl bg-[#34C759] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2fb851] disabled:opacity-60"
                  >
                    {unlocking ? '处理中...' : '更新为当前 IP 并解除'}
                  </button>
                  {proxyMode !== 'global' && (
                    <button
                      type="button"
                      disabled={unlocking}
                      onClick={() => void handleClearLockedIpAndUnlock()}
                      className="rounded-xl border border-[#34C759]/45 bg-white px-3.5 py-2 text-xs font-medium text-[#1f8b3c] transition-colors hover:bg-[#34C759]/8 disabled:opacity-60 dark:bg-[#1C1C1E] dark:text-[#30D158]"
                    >
                      放开 IP 锁定并解除
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                disabled={unlocking}
                onClick={() => void handleResetTrip(true)}
                className="rounded-xl border border-[#FF3B30]/35 bg-white px-3.5 py-2 text-xs font-medium text-[#d72b22] transition-colors hover:bg-[#FF3B30]/8 dark:border-[#FF453A]/40 dark:bg-[#1C1C1E] dark:text-[#FF6961]"
              >
                仍要强制解除
              </button>
              <button
                type="button"
                disabled={unlocking}
                onClick={() => void handleResetTrip(false)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium transition-colors disabled:opacity-60 ${
                  isIpDriftBlocked
                    ? 'border border-[#E2E2E7] bg-white text-neutral-700 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200'
                    : 'bg-[#34C759] text-white hover:bg-[#2fb851]'
                }`}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${unlocking ? 'animate-spin' : ''}`} />
                <span>{unlocking ? '检测中...' : '重新检测并解除'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showLogoutConfirm && (
        <div
          onClick={() => {
            if (!loggingOut) setShowLogoutConfirm(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[430px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF9500]/14 text-[#b86200] dark:text-[#FFB340]">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    确认退出登录？
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    {isWatching || isTripped
                      ? '退出登录将自动停止网络守护'
                      : '退出登录后将不再提供后台网络守护'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setShowLogoutConfirm(false)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 disabled:opacity-40 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 rounded-xl bg-[#FF9500]/10 px-3.5 py-3 text-xs leading-relaxed text-[#9A5B00] dark:bg-[#FF9F0A]/12 dark:text-[#FFD60A]">
              {isWatching || isTripped
                ? '退出登录将自动停止网络守护。请先手动关闭 Claude、Orca 等受保护的海外软件，不要让它们在后台继续运行，以免失去保护导致网络泄露。'
                : '退出登录后将处于无守护状态。请留意先手动关闭 Claude、Orca 等受保护的海外软件，不要让它们在后台继续运行，以免失去保护导致网络泄露。'}
            </div>

            {runningProtectedAppNames.length > 0 && (
              <div className="mb-5 rounded-xl border border-[#ECECF0] bg-[#FAFBFD] px-3.5 py-2.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
                <div className="mb-1.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                  检测到正在运行的受保护海外应用（建议先关闭）：
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {runningProtectedAppNames.map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center rounded-md border border-[#FF9500]/30 bg-[#FF9500]/10 px-2 py-0.5 text-[11px] font-medium text-[#b86200] dark:text-[#FFB340]"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setShowLogoutConfirm(false)}
                className="rounded-xl border border-[#E2E2E7] bg-white px-3.5 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200 dark:hover:bg-[#2C2C2E]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void confirmLogout()}
                className="rounded-xl bg-[#FF3B30] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#e03228] disabled:opacity-60"
              >
                {loggingOut
                  ? '正在退出...'
                  : isWatching || isTripped
                  ? '确认退出并停止守护'
                  : '确认退出登录'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showPauseConfirm && (
        <div
          onClick={() => {
            if (!toggling) setShowPauseConfirm(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[430px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF9500]/14 text-[#b86200] dark:text-[#FFB340]">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    确认暂停网络守护？
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    暂停后将停止实时监测代理断线与虚拟网卡 (TUN) 状态
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={toggling}
                onClick={() => setShowPauseConfirm(false)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 disabled:opacity-40 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 rounded-xl bg-[#FF9500]/10 px-3.5 py-3 text-xs leading-relaxed text-[#9A5B00] dark:bg-[#FF9F0A]/12 dark:text-[#FFD60A]">
              暂停期间，如果虚拟网卡 (TUN) 意外关闭、代理掉线或出口 IP 漂移，CleanKeeper 将
              <strong className="font-semibold">不会自动阻断海外 AI 软件</strong>
              ，请注意保持代理与 TUN 稳定。
            </div>

            {runningProtectedAppNames.length > 0 && (
              <div className="mb-5 rounded-xl border border-[#ECECF0] bg-[#FAFBFD] px-3.5 py-2.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
                <div className="mb-1.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                  当前正在运行的受保护海外应用：
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {runningProtectedAppNames.map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center rounded-md border border-[#FF9500]/30 bg-[#FF9500]/10 px-2 py-0.5 text-[11px] font-medium text-[#b86200] dark:text-[#FFB340]"
                    >
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={toggling}
                onClick={() => void confirmPauseGuard()}
                className="rounded-xl border border-[#FF3B30]/35 bg-white px-3.5 py-2 text-xs font-medium text-[#d72b22] transition-colors hover:bg-[#FF3B30]/8 disabled:opacity-50 dark:border-[#FF453A]/40 dark:bg-[#1C1C1E] dark:text-[#FF6961]"
              >
                {toggling ? '暂停中...' : '确认暂停守护'}
              </button>
              <button
                type="button"
                disabled={toggling}
                onClick={() => setShowPauseConfirm(false)}
                className="rounded-xl bg-[#34C759] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2fb851] disabled:opacity-60"
              >
                继续保持守护
              </button>
            </div>
          </div>
        </div>
      )}

      {showNoProxyModal && (
        <div
          onClick={() => setShowNoProxyModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                    isMissingTunOnly
                      ? 'bg-[#FF3B30]/12 text-[#FF3B30]'
                      : 'bg-[#FF9500]/14 text-[#b86200] dark:text-[#FFB340]'
                  }`}
                >
                  {isMissingTunOnly ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <Clock className="h-4 w-4" />
                  )}
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    {isMissingTunOnly
                      ? '未开启虚拟网卡 (TUN)，暂不放行'
                      : '请先开启代理与虚拟网卡 (TUN)，再使用 AI 软件'}
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    {isMissingTunOnly
                      ? '仅开系统代理无法拦截 UDP/命令行直连泄露 · 必须开启 TUN'
                      : '暂未检测到代理与虚拟网卡 (TUN) · 开启达标后将自动进入守护'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNoProxyModal(false)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className={`mb-5 rounded-xl px-3.5 py-3 text-xs leading-relaxed ${
                isMissingTunOnly
                  ? 'bg-[#FF3B30]/8 text-[#c92a22] dark:bg-[#FF453A]/12 dark:text-[#FF6961]'
                  : 'bg-[#FF9500]/10 text-[#9A5B00] dark:bg-[#FF9F0A]/12 dark:text-[#FFD60A]'
              }`}
            >
              {isMissingTunOnly
                ? '检测到您当前仅开启了系统代理，但未启用「虚拟网卡 (TUN) 模式」。仅靠系统代理时 UDP/WebRTC 与命令行仍会直连国内触发平台风控，CleanKeeper 强制要求开启虚拟网卡 (TUN) 后才放行守护。'
                : 'CleanKeeper 已就绪待命。请先手动打开您的代理工具、连接海外节点并开启「虚拟网卡 (TUN) 模式」，再启动 Claude、Codex、Cursor 等 AI 软件；开启达标后本提示会自动关闭并切换为实时守护。'}
              {config.policy.blockOverseasWhenNoProxy !== false && (
                <div className="mt-1.5 text-[11px] opacity-90">
                  待命期间已自动启用
                  {state.isAdminPrivileged ? ' 0ms 防火墙断网防呆' : ' 500ms 进程拦截防呆'}
                  ，防止未达标前误开海外 AI 软件导致直连。
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={checking}
                onClick={() => void handleInspect()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-4 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-60 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200 dark:hover:bg-[#2C2C2E]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>{checking ? '检测中...' : '已开启，立即检测'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNoProxyModal(false)}
                className="rounded-xl bg-[#34C759] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2fb851]"
              >
                我知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {closeConfirmPayload && (
        <div
          onClick={() => {
            if (!closeActionBusy) setCloseConfirmPayload(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF9500]/14 text-[#b86200] dark:text-[#FFB340]">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    {isCloseNoProxy
                      ? isMissingTunOnly
                        ? '未开启虚拟网卡 (TUN)，守护尚未启动'
                        : '暂未开启代理与 TUN，守护尚未启动'
                      : '您当前未开启网络守护'}
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    关闭窗口前请确认您的守护与退出方式
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={closeActionBusy}
                onClick={() => setCloseConfirmPayload(null)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 disabled:opacity-40 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-5 rounded-xl bg-[#FF9500]/10 px-3.5 py-3 text-xs leading-relaxed text-[#9A5B00] dark:bg-[#FF9F0A]/12 dark:text-[#FFD60A]">
              {isCloseNoProxy ? (
                <>
                  当前未达到零泄露标准（需开启代理与虚拟网卡 TUN），隐藏或退出后 CleanKeeper 不会拦截直连风险，
                  <strong className="font-semibold">
                    请先开启代理与虚拟网卡 (TUN) 后再使用海外 AI 软件
                  </strong>
                  ，以免国内直连或 UDP 泄露触发风控。
                </>
              ) : (
                <>
                  当前未处于实时守护状态，隐藏或退出后 CleanKeeper 不会监测代理掉线或 IP 漂移，
                  <strong className="font-semibold">请注意不要误关代理工具</strong>
                  ，以免海外 AI 软件直连国内触发风控。
                </>
              )}
            </div>

            <div className="flex flex-col gap-2">
              {!isCloseNoProxy ? (
                <button
                  type="button"
                  disabled={closeActionBusy}
                  onClick={() => void handleCloseGuardStartWatching()}
                  className="w-full rounded-xl bg-[#34C759] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#2fb851] disabled:opacity-60"
                >
                  {closeActionBusy ? '正在开启守护...' : '立即开启守护并缩入后台'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={closeActionBusy}
                  onClick={() => setCloseConfirmPayload(null)}
                  className="w-full rounded-xl bg-[#34C759] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#2fb851] disabled:opacity-60"
                >
                  留在界面，先去开代理
                </button>
              )}

              <button
                type="button"
                disabled={closeActionBusy}
                onClick={() => void handleCloseGuardHide()}
                className="w-full rounded-xl border border-[#E2E2E7] bg-white px-4 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200 dark:hover:bg-[#2C2C2E]"
              >
                隐藏到托盘（暂不守护）
              </button>

              <button
                type="button"
                disabled={closeActionBusy}
                onClick={() => void handleCloseGuardQuit()}
                className="mt-0.5 w-full rounded-xl py-1.5 text-xs font-medium text-[#FF3B30] transition-colors hover:bg-[#FF3B30]/8 disabled:opacity-50 dark:text-[#FF453A]"
              >
                直接退出软件
              </button>
            </div>
          </div>
        </div>
      )}

      {showUpdateModal && availableUpdate?.status === 'update_available' && (
        <div
          onClick={() => setShowUpdateModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[80vh] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="flex items-center justify-between border-b border-[#ECECF0] px-6 py-4 dark:border-[#2C2C2E]">
              <div className="flex items-center gap-2.5">
                <CleanKeeperLogo size={26} />
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    发现 CleanKeeper 新版本
                  </h3>
                  <div className="mt-0.5 font-mono text-[11px] text-[#4285F4] dark:text-[#60A5FA]">
                    v{availableUpdate.currentVersion} → v{availableUpdate.latestVersion}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUpdateModal(false)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-6 py-4">
              <div className="whitespace-pre-wrap rounded-xl bg-[#F5F5F7] p-3.5 text-xs leading-relaxed text-neutral-700 dark:bg-[#1C1C1E] dark:text-neutral-300">
                {availableUpdate.releaseNotes?.trim() ||
                  '包含重要稳定性修复、防护策略增强与跨平台体验优化，建议尽快更新。'}
              </div>
              <div className="rounded-xl bg-[#4285F4]/8 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#1d5fd1] dark:bg-[#4285F4]/12 dark:text-[#93C5FD]">
                {state.platform === 'darwin'
                  ? '升级方式：下载对应芯片的 DMG 安装包，拖入「应用程序」替换旧版即可（账号与配置自动保留）。'
                  : '升级方式：下载新版安装程序直接运行即可覆盖升级（账号、受保护应用与配置均自动保留）。'}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-[#ECECF0] bg-[#FBFBFD] px-6 py-3.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
              <button
                type="button"
                onClick={() => setShowUpdateModal(false)}
                className="rounded-xl border border-[#E2E2E7] bg-white px-3.5 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-300"
              >
                稍后再说
              </button>
              {availableUpdate.downloadUrl && (
                <button
                  type="button"
                  onClick={() => {
                    void window.cleanKeeper.openExternal(availableUpdate.downloadUrl!);
                    setShowUpdateModal(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#34C759] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#2fb851]"
                >
                  <span>立即下载新版</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {welcomeModalView && (
        <WelcomeModal
          key={welcomeModalView}
          initialView={welcomeModalView}
          remoteConfig={remoteConfig}
          onClose={() => setWelcomeModalView(null)}
        />
      )}

      {showFeedbackModal && (
        <FeedbackModal
          config={config}
          state={state}
          session={session}
          onClose={() => setShowFeedbackModal(false)}
          onOpenCommunity={() => {
            setShowFeedbackModal(false);
            setShowCommunityModal(true);
          }}
        />
      )}
    </div>
  );
}
