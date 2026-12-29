import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Lock,
  Unlock,
  Play,
  RefreshCw,
  ChevronRight,
  ChevronDown,
  Search,
  Plus,
  FolderOpen,
  Trash2,
  ShieldCheck,
  Network,
  EyeOff,
  X,
  Check,
  Radio,
  Globe2,
  Clock,
  Terminal,
  AlertTriangle,
  Info,
  Settings,
} from 'lucide-react';
import {
  AppRegion,
  CleanKeeperConfig,
  DiscoveredApp,
  GuardStateSnapshot,
  ProtectedApp,
  ProxyMode,
} from '../types';
import { AppleSwitch, StatusPill, maskIp } from '../components/Primitives';
import { ScoreGauge } from '../components/ScoreGauge';
import { LatencySparkline } from '../components/LatencySparkline';
import { OfficialAppIcon } from '../components/OfficialAppIcon';
import { HoverTip, InfoTip } from '../components/Tooltip';

interface Props {
  config: CleanKeeperConfig;
  state: GuardStateSnapshot;
  checking: boolean;
  unlocking: boolean;
  hideIp: boolean;
  discoveredApps: DiscoveredApp[];
  scanningApps: boolean;
  onInspect: () => void;
  onLockCurrentIp: () => void;
  onUpdateLockedIpAndUnlock: () => void;
  onClearLockedIpAndUnlock: () => void;
  onScanApps: () => Promise<void>;
  onUpdateConfig: (next: CleanKeeperConfig) => Promise<void>;
  onOpenSettings: () => void;
  onRefreshProcs: () => Promise<void>;
}

interface DefenseCardItem {
  key: string;
  title: string;
  tip: string;
  icon: React.ReactNode;
  iconBg: string;
  tone: 'green' | 'amber' | 'red' | 'blue' | 'neutral';
  badge: string;
  value: string;
  sub: string;
  adviceLevel: 'ok' | 'optional' | 'action';
  adviceTitle: string;
  explanation: string;
  facts: Array<{ label: string; value: string }>;
  steps?: string[];
  actionButton?: { label: string; onClick: () => void };
  secondaryActionButton?: { label: string; onClick: () => void };
}

const PROXY_MODE_OPTIONS: Array<{ id: ProxyMode; label: string; tip: string }> = [
  {
    id: 'rule',
    label: '规则模式',
    tip: '默认推荐：锚定海外代理出口守护 AI 软件，国内应用与常规分流直连放行、绝不误报或误熔断',
  },
  {
    id: 'global',
    label: '全局模式',
    tip: '最严防封：要求常规出口与海外出口完全一致，任何分流不一致都会降分提醒并在守护时熔断',
  },
  {
    id: 'direct',
    label: '直连模式',
    tip: '海外本地或软路由透明代理：跳过本地代理端口检测，仍保留禁区、IP 漂移与纯净度底线防护',
  },
];

const OVERSEAS_PUBLISHERS_RE =
  /(microsoft|google|apple|adobe|nvidia|intel|amd|vmware|oracle|jetbrains|github|openai|anthropic|claude|cursor|telegram|discord|slack|zoom|notion|figma|spotify|steam|epic|blender|python|node\.?js|git\b|docker|vscode|visual studio|office|msedge|edge|chrome|firefox|opera|brave|clash|flclash|v2ray|sing-box|orca|gemini|grok|chatgpt|comfyui|wallpaper engine|7-zip|media player|k-lite|hp |fujifilm|antigravity)/i;

const DOMESTIC_APPS_RE =
  /(weixin|wechat|微信|qq|tim|feishu|飞书|dingtalk|dingding|钉钉|wecom|企业微信|douyin|抖音|jianying|剪映|bilibili|哔哩|baidu|百度|netease|cloudmusic|网易|kugou|酷狗|kwmusic|酷我|wps|kingsoft|金山|quark|夸克|taobao|淘宝|jd|京东|xhs|小红书|tencent|wemeet|腾讯|alibaba|aliyun|alipan|adrive|阿里|360|sogou|搜狗|xunlei|迅雷|youdao|有道|doubao|豆包|kimi|yuanbao|元宝|deepseek|trae|kuaishou|快手|iqiyi|爱奇艺|youku|优酷|alipay|支付宝|meituan|美团|todesk|sunlogin|向日葵|boss-zhipin|zhipin|直聘|shadowbot|影刀|huorong|火绒|yuque|语雀|apifox|hbuilder|finalshell|lingxi|灵犀|mumu|ldplayer|雷电|huya|虎牙|douyu|斗鱼|eastmoney|东方财富|ths|同花顺|tdx|通达信|lenovo|联想|huawei|华为|xiaomi|小米|foxmail|weiyun|微云|2345|ludashi|鲁大师|dida|滴答|flomo|mubu|幕布|modao|墨刀|lanhu|蓝湖|jsdesign|即时设计|ximalaya|喜马拉雅|zhihu|知乎|weibo|微博|amap|高德|ctrip|携程|pinduoduo|拼多多|dewu|得物|cainiao|菜鸟|wepe|微pe|图吧|阿杜)/i;

function inferRegionLocal(name: string, proc: string, filePath?: string): AppRegion {
  const combined = `${name} ${proc} ${filePath || ''}`;
  if (DOMESTIC_APPS_RE.test(combined)) return 'domestic';
  if (/[\u4e00-\u9fff]/.test(name) && !OVERSEAS_PUBLISHERS_RE.test(name)) return 'domestic';
  return 'overseas';
}

function formatUptime(startedAt: string | null, nowMs: number): string {
  if (!startedAt) return '00:00:00';
  const diff = Math.max(0, Math.floor((nowMs - new Date(startedAt).getTime()) / 1000));
  const h = String(Math.floor(diff / 3600)).padStart(2, '0');
  const m = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
  const s = String(diff % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function formatCheckFreshness(checkedAt: string | undefined, nowMs: number): string | null {
  if (!checkedAt) return null;
  const ts = new Date(checkedAt).getTime();
  if (!Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return '刚刚检测';
  if (diffSec < 60) return `${diffSec}秒前检测`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}分钟前检测`;
  return `${Math.floor(mins / 60)}小时前检测`;
}

function CatalogAppIcon({ item }: { item: DiscoveredApp }) {
  const [icon, setIcon] = useState<string | undefined>(item.iconDataUrl);

  useEffect(() => {
    setIcon(item.iconDataUrl);
    if (item.iconDataUrl || !item.executablePath) return;
    let alive = true;
    void window.cleanKeeper.getFileIcon(item.executablePath).then((url) => {
      if (alive && url) setIcon(url);
    });
    return () => {
      alive = false;
    };
  }, [item.executablePath, item.iconDataUrl]);

  return <OfficialAppIcon appId={item.id} name={item.name} iconDataUrl={icon} size={28} />;
}

export default function OverviewPage({
  config,
  state,
  checking,
  unlocking,
  hideIp,
  discoveredApps,
  scanningApps,
  onInspect,
  onLockCurrentIp,
  onUpdateLockedIpAndUnlock,
  onClearLockedIpAndUnlock,
  onScanApps,
  onUpdateConfig,
  onOpenSettings,
  onRefreshProcs,
}: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [selectedDefenseKey, setSelectedDefenseKey] = useState<string | null>(null);
  const [regionFilter, setRegionFilter] = useState<'overseas' | 'domestic' | 'all'>('overseas');
  const [appSearchQuery, setAppSearchQuery] = useState('');

  const [showAddModal, setShowAddModal] = useState(false);
  const [addTargetMode, setAddTargetMode] = useState<'auto' | 'domestic' | 'overseas'>('auto');
  const [catalogRegionOverrides, setCatalogRegionOverrides] = useState<Record<string, AppRegion>>({});
  const [installedCatalog, setInstalledCatalog] = useState<DiscoveredApp[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [newAppName, setNewAppName] = useState('');
  const [newAppProcs, setNewAppProcs] = useState('');
  const [newAppRegion, setNewAppRegion] = useState<AppRegion>('overseas');
  const [addFeedback, setAddFeedback] = useState('');
  const [launchingAppId, setLaunchingAppId] = useState<string | null>(null);
  const [lockingAppId, setLockingAppId] = useState<string | null>(null);
  const [launchNotice, setLaunchNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [launchBlockedModal, setLaunchBlockedModal] = useState<{
    appId: string;
    appName: string;
    reason: string;
  } | null>(null);
  const [browserLockConfirmApp, setBrowserLockConfirmApp] = useState<ProtectedApp | null>(null);

  const showTimedNotice = (tone: 'ok' | 'err', text: string) => {
    setLaunchNotice({ tone, text });
    setTimeout(() => {
      setLaunchNotice((cur) => (cur?.text === text ? null : cur));
    }, 4800);
  };

  const report = state.lastReport;
  const isWatching = state.status === 'watching';

  useEffect(() => {
    if (discoveredApps.length === 0) {
      void onScanApps();
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const openAddModal = async () => {
    const initialMode: 'auto' | 'domestic' | 'overseas' =
      regionFilter === 'domestic' ? 'domestic' : 'auto';
    setAddTargetMode(initialMode);
    setNewAppRegion(regionFilter === 'domestic' ? 'domestic' : 'overseas');
    setCatalogRegionOverrides({});
    setShowAddModal(true);
    setCatalogSearch('');
    setAddFeedback('');
    setShowManualForm(false);
    setLoadingCatalog(true);
    try {
      const list = await window.cleanKeeper.listInstalledApps();
      setInstalledCatalog(list);
    } finally {
      setLoadingCatalog(false);
    }
  };

  const resolveItemRegion = (item: DiscoveredApp): AppRegion => {
    const key = `${item.id}-${item.executablePath || ''}`;
    if (catalogRegionOverrides[key]) return catalogRegionOverrides[key];
    if (addTargetMode === 'domestic') return 'domestic';
    if (addTargetMode === 'overseas') return 'overseas';
    return item.region;
  };

  const score = report?.purityScore ?? 0;

  const ipTypeLabel =
    report?.ipType === 'residential'
      ? '住宅 IP'
      : report?.ipType === 'datacenter'
      ? '机房 IP'
      : report?.ipType === 'business'
      ? '商业 IP'
      : '检测中';

  const verdictText =
    report?.verdict === 'clean'
      ? '环境纯净'
      : report?.verdict === 'caution'
      ? '状态良好'
      : report?.verdict === 'danger'
      ? '存在风险'
      : '检测中';

  const samples = state.latencyHistory || [];
  const latestSample = samples.length > 0 ? samples[samples.length - 1] : null;
  const validLatencies = samples.map((s) => s.ms).filter((v): v is number => v !== null);
  const avgLatency =
    validLatencies.length > 0
      ? Math.round(validLatencies.reduce((a, b) => a + b, 0) / validLatencies.length)
      : null;
  const jitter =
    validLatencies.length >= 2
      ? Math.max(...validLatencies) - Math.min(...validLatencies)
      : 0;
  const disconnected = Boolean(latestSample && latestSample.ms === null);

  const normProcs = (list: string[]) =>
    list.map((p) => p.toLowerCase().replace(/\.exe$/i, '').trim()).filter(Boolean);

  const findDiscoveredMatch = (a: ProtectedApp): DiscoveredApp | undefined => {
    const byId = discoveredApps.find((d) => d.id === a.id);
    if (byId) return byId;
    const aProcs = new Set(normProcs(a.processNames));
    return discoveredApps.find((d) => normProcs(d.processNames).some((p) => aProcs.has(p)));
  };

  const hiddenSet = new Set((config.hiddenAppIds || []).map((s) => s.toLowerCase()));
  const isHiddenApp = (id: string, processNames: string[]) => {
    if (hiddenSet.has(id.toLowerCase())) return true;
    return normProcs(processNames).some((p) => hiddenSet.has(`proc:${p}`));
  };

  const matchedDiscoveredIds = new Set<string>();
  const mergedApps: ProtectedApp[] = config.apps
    .filter((a) => !isHiddenApp(a.id, a.processNames))
    .map((a) => {
      const d = findDiscoveredMatch(a);
      if (d) matchedDiscoveredIds.add(d.id);
      return {
        ...a,
        region: a.region || d?.region || 'overseas',
        executablePath: d?.executablePath || a.executablePath,
        iconDataUrl: d?.iconDataUrl || a.iconDataUrl,
      };
    });
  for (const d of discoveredApps) {
    if (
      !matchedDiscoveredIds.has(d.id) &&
      !mergedApps.some((a) => a.id === d.id) &&
      !isHiddenApp(d.id, d.processNames)
    ) {
      mergedApps.push({
        id: d.id,
        name: d.name,
        category: d.category,
        region: d.region,
        processNames: d.processNames,
        executablePath: d.executablePath,
        iconDataUrl: d.iconDataUrl,
        includeProcessTree: true,
        enabled: false,
      });
    }
  }

  const trimmedAppQuery = appSearchQuery.trim().toLowerCase();
  const visibleApps = mergedApps.filter((a) => {
    const matchesRegion = trimmedAppQuery
      ? true
      : regionFilter === 'all'
      ? true
      : a.region === regionFilter;
    if (!matchesRegion) return false;
    if (!trimmedAppQuery) return true;
    return `${a.name} ${a.processNames.join(' ')} ${a.executablePath || ''}`
      .toLowerCase()
      .includes(trimmedAppQuery);
  });

  const isAppAlreadyAdded = (candidate: DiscoveredApp) => {
    const candProcs = new Set(normProcs(candidate.processNames));
    return config.apps.some(
      (a) =>
        a.id === candidate.id ||
        normProcs(a.processNames).some((p) => candProcs.has(p))
    );
  };

  const handleToggleApp = async (target: ProtectedApp) => {
    const exists = config.apps.some((a) => a.id === target.id);
    const nextApps = exists
      ? config.apps.map((a) =>
          a.id === target.id
            ? {
                ...a,
                enabled: !a.enabled,
                executablePath: target.executablePath || a.executablePath,
                iconDataUrl: target.iconDataUrl || a.iconDataUrl,
              }
            : a
        )
      : [...config.apps, { ...target, enabled: true }];
    await onUpdateConfig({ ...config, apps: nextApps });
    await onRefreshProcs();
  };

  const unhideKeys = (id: string, processNames: string[]) => {
    const drop = new Set([id.toLowerCase(), ...normProcs(processNames).map((p) => `proc:${p}`)]);
    return (config.hiddenAppIds || []).filter((k) => !drop.has(k.toLowerCase()));
  };

  const handleDeleteApp = async (target: ProtectedApp) => {
    const nextHidden = new Set(config.hiddenAppIds || []);
    nextHidden.add(target.id.toLowerCase());
    for (const p of normProcs(target.processNames)) {
      nextHidden.add(`proc:${p}`);
    }
    const nextApps = config.apps.filter(
      (a) =>
        a.id !== target.id &&
        !normProcs(a.processNames).some((p) => normProcs(target.processNames).includes(p))
    );
    setExpandedAppId(null);
    await onUpdateConfig({
      ...config,
      apps: nextApps,
      hiddenAppIds: Array.from(nextHidden),
    });
    await onRefreshProcs();
  };

  const ensureAppPersistedWithPath = async (
    target: ProtectedApp,
    requireExecutable: boolean
  ): Promise<{ app: ProtectedApp; executablePath?: string } | null> => {
    let exePath = target.executablePath;
    let iconDataUrl = target.iconDataUrl;
    if (requireExecutable && !exePath) {
      const picked = await window.cleanKeeper.pickExecutable();
      if (!picked) return null;
      exePath = picked;
      iconDataUrl = (await window.cleanKeeper.getFileIcon(picked)) || iconDataUrl;
    }

    const exists = config.apps.some((a) => a.id === target.id);
    if (!exists || exePath !== target.executablePath) {
      const nextApp: ProtectedApp = {
        ...target,
        executablePath: exePath,
        iconDataUrl,
      };
      const nextApps = exists
        ? config.apps.map((a) => (a.id === target.id ? nextApp : a))
        : [...config.apps, nextApp];
      await onUpdateConfig({ ...config, apps: nextApps });
      return { app: nextApp, executablePath: exePath };
    }
    return { app: target, executablePath: exePath };
  };

  const handleSafeLaunch = async (target: ProtectedApp) => {
    setLaunchingAppId(target.id);
    try {
      const ensured = await ensureAppPersistedWithPath(target, true);
      if (!ensured) return;
      const res = await window.cleanKeeper.safeLaunchApp(ensured.app.id);
      if (res.ok) {
        setLaunchBlockedModal(null);
        showTimedNotice('ok', res.message);
      } else {
        setLaunchBlockedModal({
          appId: ensured.app.id,
          appName: ensured.app.name,
          reason: res.reason || res.message,
        });
      }
    } finally {
      setLaunchingAppId(null);
    }
  };

  const executeToggleLaunchLock = async (target: ProtectedApp, nextLocked: boolean) => {
    setLockingAppId(target.id);
    try {
      const ensured = await ensureAppPersistedWithPath(target, nextLocked);
      if (!ensured) return;
      const res = await window.cleanKeeper.toggleAppLaunchLock(
        ensured.app.id,
        nextLocked,
        ensured.executablePath
      );
      showTimedNotice(res.ok ? 'ok' : 'err', res.message);
    } finally {
      setLockingAppId(null);
    }
  };

  const handleRequestToggleLaunchLock = (target: ProtectedApp) => {
    if (!target.launchLocked && target.category === 'browser') {
      setBrowserLockConfirmApp(target);
      return;
    }
    void executeToggleLaunchLock(target, !target.launchLocked);
  };

  const handleAddFromCatalog = async (item: DiscoveredApp) => {
    if (isAppAlreadyAdded(item)) return;
    const chosenRegion = resolveItemRegion(item);
    const iconDataUrl =
      item.iconDataUrl ||
      (item.executablePath ? await window.cleanKeeper.getFileIcon(item.executablePath) : undefined);
    const nextApp: ProtectedApp = {
      id: item.id,
      name: item.name,
      category: item.category,
      region: chosenRegion,
      processNames: item.processNames,
      executablePath: item.executablePath,
      iconDataUrl,
      includeProcessTree: true,
      enabled: chosenRegion !== 'domestic',
    };
    await onUpdateConfig({
      ...config,
      apps: [...config.apps, nextApp],
      hiddenAppIds: unhideKeys(nextApp.id, nextApp.processNames),
    });
    setRegionFilter(chosenRegion);
    await onRefreshProcs();
  };

  const handleBrowseAndAddExe = async () => {
    const picked = await window.cleanKeeper.pickExecutable();
    if (!picked) return;
    const iconDataUrl = await window.cleanKeeper.getFileIcon(picked);
    const parts = picked.split(/[\\/]/);
    const fileName = parts[parts.length - 1] || 'App';
    const baseName = fileName.replace(/\.(exe|app)$/i, '');
    const region: AppRegion =
      addTargetMode === 'domestic'
        ? 'domestic'
        : addTargetMode === 'overseas'
        ? 'overseas'
        : inferRegionLocal(baseName, fileName, picked);
    const procNames = fileName.toLowerCase().endsWith('.exe')
      ? [baseName, fileName]
      : [baseName];

    const existing = config.apps.find((a) =>
      normProcs(a.processNames).includes(baseName.toLowerCase())
    );
    const nextApps = existing
      ? config.apps.map((a) =>
          a.id === existing.id
            ? {
                ...a,
                region,
                executablePath: picked,
                iconDataUrl: iconDataUrl || a.iconDataUrl,
                enabled: region !== 'domestic',
              }
            : a
        )
      : [
          ...config.apps,
          {
            id: `custom-${Date.now()}`,
            name: baseName,
            category: 'custom' as const,
            region,
            processNames: procNames,
            executablePath: picked,
            iconDataUrl,
            includeProcessTree: true,
            enabled: region !== 'domestic',
          },
        ];

    await onUpdateConfig({
      ...config,
      apps: nextApps,
      hiddenAppIds: unhideKeys(baseName, procNames),
    });
    setRegionFilter(region);
    setShowAddModal(false);
    await onRefreshProcs();
  };

  const handleAddManualApp = async () => {
    const name = newAppName.trim();
    if (!name) {
      setAddFeedback('请先填写应用名称');
      return;
    }
    const rawProcs = newAppProcs
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const procs = rawProcs.length > 0 ? rawProcs : [name, `${name}.exe`];

    const app: ProtectedApp = {
      id: `custom-${Date.now()}`,
      name,
      category: 'custom',
      region: newAppRegion,
      processNames: procs,
      includeProcessTree: true,
      enabled: newAppRegion !== 'domestic',
    };
    await onUpdateConfig({
      ...config,
      apps: [...config.apps, app],
      hiddenAppIds: unhideKeys(app.id, app.processNames),
    });
    setRegionFilter(newAppRegion);
    setNewAppName('');
    setNewAppProcs('');
    setAddFeedback('');
    setShowAddModal(false);
    await onRefreshProcs();
  };

  const lockedIp = config.policy.lockedIp.trim();
  const proxyMode: ProxyMode = config.policy.proxyMode || 'rule';
  const proxyModeLabel =
    proxyMode === 'global'
      ? '全局模式'
      : proxyMode === 'direct'
      ? '直连模式'
      : '规则模式';
  const isRuleSplit =
    proxyMode === 'rule' &&
    Boolean(report?.directIp && report?.cloudflareIp && report.directIp !== report.cloudflareIp);
  const ipDrifted = Boolean(lockedIp && report?.defaultIp && lockedIp !== report.defaultIp);
  const blockedCount = config.policy.blockedCountries.length;
  const tripActionLabel =
    config.policy.tripAction === 'kill_process'
      ? '强杀进程树'
      : config.policy.tripAction === 'disable_network'
      ? '整机网络隔离'
      : '仅断应用网 (推荐)';

  const handleSwitchProxyMode = (nextMode: ProxyMode) => {
    if (nextMode === proxyMode) return;
    void onUpdateConfig({
      ...config,
      policy: {
        ...config.policy,
        proxyMode: nextMode,
        requireConsistentExit: nextMode === 'global',
      },
    });
  };

  const enabledAppsCount = config.apps.filter((a) => a.region !== 'domestic' && a.enabled).length;
  const runningGuardedCount = state.activeProcesses.length;
  const localIpv6Count = report?.publicIpv6Addresses?.length ?? 0;
  const ipv6Status = report?.ipv6Status || (localIpv6Count > 0 ? 'proxied' : 'isolated');
  const tunOrProxyOk =
    report?.proxyAlive === true || (report?.proxyAlive === null && Boolean(report?.tunActive));
  const localTzShort = (report?.localTimezone || '—').split(' ')[0];
  const localTzUtc =
    report?.localTimezone.match(/\((UTC[^)]+)\)/)?.[1] || localTzShort;
  const proxyEnvCount = report?.proxyEnvVars?.length ?? 0;
  const freshnessText = formatCheckFreshness(report?.checkedAt, nowMs);

  const defenseCards: DefenseCardItem[] = [
    {
      key: 'region',
      title: '出口禁区隔离',
      tip:
        proxyMode === 'rule'
          ? '规则模式下仅核验海外守护出口是否落入禁区，国内应用直连不受影响'
          : '核验当前出口国家是否落入受限地区，命中禁区立即熔断',
      icon: <Globe2 className="h-3.5 w-3.5" />,
      iconBg: 'bg-[#ECFDF3] text-[#34A853] dark:bg-[#163322]',
      tone: report?.isBlockedRegion ? 'red' : 'green',
      badge: report?.isBlockedRegion ? '禁区' : '合规',
      value: report?.countryCode
        ? `${report.countryCode} · ${report.isBlockedRegion ? '受限地区' : '非禁区'}`
        : '检测中',
      sub:
        proxyMode === 'rule'
          ? `仅守海外 · 拦截 ${blockedCount} 禁区`
          : `拦截 ${blockedCount} 个受限地区`,
      adviceLevel: report?.isBlockedRegion ? 'action' : 'ok',
      adviceTitle: report?.isBlockedRegion
        ? '建议立即调整：当前出口位于平台受限地区'
        : proxyMode === 'rule'
        ? '无需调整：海外守护出口合规，国内应用直连不受影响'
        : '无需调整：出口国家属于安全支持地区',
      explanation:
        proxyMode === 'rule'
          ? '规则模式下，CleanKeeper 锚定海外代理出口守护 Claude / OpenAI 等海外 AI 应用；微信、飞书等国内应用按代理规则直连国内线路，完全不受影响、不会误触发熔断。'
          : 'Claude / OpenAI 等海外 AI 服务会对中国大陆、港澳及部分受制裁地区的出口直接封号或拦截。一旦 CleanKeeper 监测到出口落入禁区，将在毫秒级切断受保护应用连接。',
      facts: [
        {
          label: '当前代理模式',
          value: proxyMode === 'rule' ? '规则模式（仅守护海外出口）' : proxyModeLabel,
        },
        {
          label: proxyMode === 'rule' ? '海外守护地区' : '当前出口地区',
          value: report?.countryName ? `${report.countryName} (${report.countryCode})` : '检测中',
        },
        { label: '受限拦截列表', value: config.policy.blockedCountries.join(', ') },
      ],
      steps: report?.isBlockedRegion
        ? [
            '在代理客户端（如 Clash Verge）切换至美国、日本、新加坡或欧洲节点。',
            proxyMode === 'rule'
              ? '确认海外节点在线且代理规则正常分流海外流量后，点击「体检」复核。'
              : '确认代理模式已设为「全局」或「虚拟网卡 (TUN)」模式后，点击「体检」复核。',
          ]
        : undefined,
    },
    {
      key: 'ip-lock',
      title: '出口 IP 锁定',
      tip: '绑定当前出口 IP 为基准，防止节点静默切换触发风控',
      icon: <Lock className="h-3.5 w-3.5" />,
      iconBg: 'bg-[#EEF4FF] text-[#4285F4] dark:bg-[#1c283d]',
      tone: ipDrifted
        ? 'red'
        : lockedIp
        ? 'green'
        : proxyMode === 'global'
        ? 'blue'
        : 'green',
      badge: ipDrifted
        ? '已漂移'
        : lockedIp
        ? '已锁定'
        : proxyMode === 'global'
        ? '待锁定'
        : '已放开',
      value: ipDrifted
        ? `旧锁 ${maskIp(lockedIp, hideIp)} ≠ 当前`
        : lockedIp
        ? maskIp(lockedIp, hideIp)
        : proxyMode === 'global'
        ? '未设置锁定'
        : '自由切换节点',
      sub: ipDrifted
        ? `当前 ${maskIp(report?.defaultIp, hideIp)} · 点击更新或处理`
        : !lockedIp
        ? proxyMode === 'global'
          ? '全局模式建议锁定纯净 IP'
          : proxyMode === 'direct'
          ? '直连模式可放开 · 可按需锁定'
          : '规则模式可放开 · 可按需锁定'
        : proxyMode === 'rule'
        ? isRuleSplit
          ? '规则分流 · 海外出口锚定'
          : '海外出口锚定 · 防节点漂移'
        : proxyMode === 'direct'
        ? config.policy.requireConsistentExit && report?.exitConsistent === false
          ? '双出口分流不同'
          : '直连出口锚定'
        : report?.exitConsistent === false
        ? '双出口分流不同'
        : '双出口核验一致',
      adviceLevel: ipDrifted
        ? 'action'
        : lockedIp
        ? 'ok'
        : proxyMode === 'global'
        ? 'optional'
        : 'ok',
      adviceTitle: ipDrifted
        ? `出口已变化：旧锁 ${maskIp(lockedIp, hideIp)} ≠ 当前 ${maskIp(report?.defaultIp, hideIp)}`
        : lockedIp
        ? '无需调整：出口 IP 稳定，未发生漂移'
        : proxyMode === 'global'
        ? '可选优化：全局模式建议锁定当前纯净海外出口以防静默切节点'
        : '无需调整：已放开 IP 锁定，支持自由切换节点',
      explanation: ipDrifted
        ? proxyMode === 'global'
          ? '检测到当前实际出口与历史锁定的 IP 不一致。全局模式下暂不建议放开 IP 锁定，如已主动切换至新节点，请点击下方「更新锁定为当前 IP」；若当前处于熔断状态将同步自动安全解除。'
          : '检测到当前实际出口与历史锁定的 IP 不一致。如已主动更换节点，可点击「更新锁定为当前 IP」；若希望自由切节点，也可点击「放开 IP 锁定（规则模式允许）」，系统会自动同步解除熔断。'
        : !lockedIp
        ? proxyMode === 'global'
          ? '全局模式建议锁定当前纯净海外出口，防止机场自动测速切线路或静默跳转触发账号风控。'
          : '规则模式下默认允许放开 IP 锁定，仅守护禁区隔离与纯净度；若想防止机场自动跳节点，可随时点「一键锁定当前 IP」。'
        : proxyMode === 'rule'
        ? '规则模式下，CleanKeeper 锚定海外代理出口作为守护与锁定基准；常规/国内分流出口直连放行，不会触发 IP 漂移或双出口不一致告警。'
        : '频繁变动出口 IP（尤其机场自动测速切线路）极易触发账号风控。锁定固定节点 IP 后，一旦发生静默跳转，系统会自动触发保护。',
      facts:
        proxyMode === 'rule'
          ? [
              { label: '海外守护出口', value: maskIp(report?.defaultIp, hideIp) },
              {
                label: '常规/国内分流出口',
                value:
                  report?.directIp && report.directIp !== report.defaultIp
                    ? `${maskIp(report.directIp, hideIp)}（直连放行，不触发熔断）`
                    : report?.directIp
                    ? `${maskIp(report.directIp, hideIp)}（与海外一致）`
                    : '检测中',
              },
              {
                label: '当前锁定基准',
                value: lockedIp ? maskIp(lockedIp, hideIp) : '未锁定（已放开）',
              },
            ]
          : [
              { label: '当前实际出口', value: maskIp(report?.defaultIp, hideIp) },
              {
                label: '当前锁定基准',
                value: lockedIp
                  ? maskIp(lockedIp, hideIp)
                  : proxyMode === 'global'
                  ? '未锁定'
                  : '未锁定（已放开）',
              },
              {
                label: 'Cloudflare 出口',
                value:
                  report?.exitConsistent === false
                    ? `${maskIp(report?.cloudflareIp, hideIp)} (不一致)`
                    : '一致',
              },
            ],
      steps: ipDrifted
        ? proxyMode === 'global'
          ? [
              '检查代理客户端是否开启了「自动选择 / 故障转移」导致节点跳变。',
              '全局模式下暂不建议放开 IP 锁定，如已主动切换至新节点，请点击下方「更新锁定为当前 IP」。',
            ]
          : [
              '如果你是主动更换了新节点，点击下方「更新锁定为当前 IP」即可更新锁并自动安全解除熔断。',
              '如果平时需要频繁切节点，可点击「放开 IP 锁定（规则模式允许）」放开锁定并自动解除熔断。',
            ]
        : lockedIp
        ? ['若你准备手动切换代理节点，可先点击下方按钮解除 IP 锁定，换好后再重新锁定。']
        : proxyMode === 'global'
        ? ['确认当前节点稳定干净后，点击下方按钮一键锁定为基准 IP。']
        : ['当前允许自由切换节点；如需锁定固定节点防自动跳转，可随时点击下方按钮一键锁定。'],
      actionButton:
        report?.defaultIp
          ? lockedIp === report.defaultIp
            ? {
                label: '解除 IP 锁定',
                onClick: () => {
                  onLockCurrentIp();
                  setSelectedDefenseKey(null);
                },
              }
            : ipDrifted
            ? {
                label: '更新锁定为当前 IP',
                onClick: () => {
                  onUpdateLockedIpAndUnlock();
                  setSelectedDefenseKey(null);
                },
              }
            : {
                label: '一键锁定当前 IP',
                onClick: () => {
                  onLockCurrentIp();
                  setSelectedDefenseKey(null);
                },
              }
          : undefined,
      secondaryActionButton:
        ipDrifted && proxyMode !== 'global'
          ? {
              label:
                proxyMode === 'direct'
                  ? '放开 IP 锁定（直连模式允许）'
                  : '放开 IP 锁定（规则模式允许）',
              onClick: () => {
                onClearLockedIpAndUnlock();
                setSelectedDefenseKey(null);
              },
            }
          : undefined,
    },
    {
      key: 'tunnel',
      title: '零直连隧道',
      tip:
        proxyMode === 'direct'
          ? '直连模式下自动跳过本地代理端口检测，适用于海外本地网络或软路由透明代理'
          : '监测虚拟网卡 TUN 或本地代理端口在线状态，防止掉线回落直连',
      icon: <Network className="h-3.5 w-3.5" />,
      iconBg: 'bg-[#ECFEFF] text-[#0891B2] dark:bg-[#123138]',
      tone:
        proxyMode === 'direct'
          ? 'green'
          : report?.proxyAlive === false
          ? 'red'
          : tunOrProxyOk
          ? 'green'
          : 'amber',
      badge:
        proxyMode === 'direct'
          ? '直连 / 透明网关'
          : report?.proxyAlive === false
          ? '已断开'
          : report?.proxyAlive === true
          ? '端口在线'
          : report?.tunActive
          ? 'TUN 接管'
          : '常规路由',
      value:
        proxyMode === 'direct'
          ? '无需本地代理端口'
          : config.policy.proxyAddress || (report?.tunActive ? '虚拟网卡隧道' : '系统路由'),
      sub: proxyMode === 'direct' ? '已跳过本地端口检测' : 'Fail-Closed 零回落',
      adviceLevel:
        proxyMode === 'direct'
          ? 'ok'
          : report?.proxyAlive === false
          ? 'action'
          : tunOrProxyOk
          ? 'ok'
          : 'optional',
      adviceTitle:
        proxyMode === 'direct'
          ? '无需调整：当前为直连模式（海外本地 / 软路由透明代理）'
          : report?.proxyAlive === false
          ? '建议立即调整：本地代理端口已断开'
          : tunOrProxyOk
          ? '无需调整：流量已由代理隧道安全接管'
          : '建议优化：未检测到虚拟网卡 TUN 或代理端口监听',
      explanation:
        proxyMode === 'direct'
          ? '直连模式下 CleanKeeper 自动跳过本地代理端口探活，直接通过海外本地网络或软路由透明网关运行；同时继续严格保留禁区拦截、出口 IP 漂移、IPv6 泄露与纯净度底线防护。'
          : '仅依靠系统代理设置容易被命令行工具或底层库绕过直连。开启虚拟网卡（TUN）模式或绑定代理端口探活，才能保证代理一停、业务立断。',
      facts:
        proxyMode === 'direct'
          ? [
              { label: '当前代理模式', value: '直连模式（跳过本地端口探测）' },
              {
                label: '虚拟网卡 (TUN)',
                value: report?.tunActive ? '检测到虚拟网卡' : '未启用（直连模式无需）',
              },
            ]
          : [
              { label: '虚拟网卡 (TUN)', value: report?.tunActive ? '已检测到 TUN 接管' : '未检测到' },
              {
                label: '监听代理端口',
                value: config.policy.proxyAddress || '未指定（按 TUN 自动接管）',
              },
            ],
      steps:
        proxyMode === 'direct'
          ? undefined
          : report?.proxyAlive === false
          ? ['请检查 Clash / v2ray 等代理客户端是否崩溃或退出，重启后点击「体检」。']
          : !tunOrProxyOk
          ? [
              '建议在代理软件中开启「虚拟网卡模式 (TUN)」。',
              '或在「软件设置」填入本地代理端口（如 127.0.0.1:7897），实现 1.5 秒端口掉线熔断。',
            ]
          : undefined,
      actionButton:
        proxyMode !== 'direct' && !tunOrProxyOk
          ? {
              label: '前往配置代理端口',
              onClick: () => {
                setSelectedDefenseKey(null);
                onOpenSettings();
              },
            }
          : undefined,
    },
    {
      key: 'nic-watch',
      title: '网卡切换熔断',
      tip: '每 1.5 秒监听活跃网卡与路由变化，异常立即按策略阻断',
      icon: <Radio className="h-3.5 w-3.5" />,
      iconBg: 'bg-[#FEF2F2] text-[#EA4335] dark:bg-[#3a1d1c]',
      tone: config.policy.watchInterfaceChanges ? 'green' : 'amber',
      badge: config.policy.watchInterfaceChanges ? (isWatching ? '守卫中' : '已就绪') : '未开启',
      value: tripActionLabel,
      sub: `${report?.activeInterfaceCount ?? 0} 路网卡 · 1.5s`,
      adviceLevel: config.policy.watchInterfaceChanges ? 'ok' : 'optional',
      adviceTitle: config.policy.watchInterfaceChanges
        ? '无需调整：网卡防线已就绪，启动守护后自动接管'
        : '建议开启：当前未启用网卡路由变化监测',
      explanation:
        '切换 Wi-Fi、拔插网线或代理虚拟网卡重启的瞬间，系统路由会短暂停摆并回落直连。CleanKeeper 每 1.5 秒对比本机网卡指纹，发现异常立刻按你选定的方式执行熔断。',
      facts: [
        { label: '当前熔断动作', value: tripActionLabel },
        { label: '活跃网卡数量', value: `${report?.activeInterfaceCount ?? 0} 路` },
        { label: '守护状态', value: isWatching ? '实时守护中' : '待机（点右上角「启动守护」生效）' },
      ],
      actionButton: {
        label: '调整熔断方式',
        onClick: () => {
          setSelectedDefenseKey(null);
          onOpenSettings();
        },
      },
    },
    {
      key: 'ipv6',
      title: '公网 IPv6 旁路',
      tip: '同时核验本机网卡公网 IPv6 与真实对外 IPv6 出口，识别是否存在旁路直连',
      icon: <EyeOff className="h-3.5 w-3.5" />,
      iconBg:
        ipv6Status === 'leaked'
          ? 'bg-[#FEF2F2] text-[#FF3B30] dark:bg-[#3a1d1c]'
          : ipv6Status === 'proxied'
          ? 'bg-[#EEF4FF] text-[#4285F4] dark:bg-[#1c283d]'
          : 'bg-[#ECFDF3] text-[#34A853] dark:bg-[#163322]',
      tone: ipv6Status === 'leaked' ? 'red' : ipv6Status === 'proxied' ? 'blue' : 'green',
      badge:
        ipv6Status === 'leaked'
          ? '存在泄露'
          : ipv6Status === 'proxied'
          ? '代理已接管'
          : '已隔离',
      value:
        ipv6Status === 'leaked'
          ? '真实 IPv6 暴露'
          : ipv6Status === 'proxied'
          ? `本机 ${localIpv6Count} 个 · 出口海外`
          : '无公网 IPv6',
      sub:
        ipv6Status === 'leaked'
          ? '点击查看关闭步骤'
          : ipv6Status === 'proxied'
          ? '当前安全 · 点击看详情'
          : 'IPv6 旁路已彻底隔离',
      adviceLevel:
        ipv6Status === 'leaked' ? 'action' : ipv6Status === 'proxied' ? 'optional' : 'ok',
      adviceTitle:
        ipv6Status === 'leaked'
          ? '建议立即调整：检测到真实国内 IPv6 正在直接暴露！'
          : ipv6Status === 'proxied'
          ? '当前无需紧急调整（可选加固）：代理已接管出口，目前未泄露'
          : '无需调整：本机未暴露公网 IPv6，完全安全',
      explanation:
        ipv6Status === 'leaked'
          ? '你的宽带分配了国内公网 IPv6，且代理并未接管 IPv6 流量。访问支持双栈的海外网站（如 Claude / Cloudflare）时，对方会直接看到你的真实国内 IPv6，属于高危防封隐患。'
          : ipv6Status === 'proxied'
          ? '你的本地网卡确实从宽带获取了国内公网 IPv6 地址，但实测对外 IPv6 流量已由代理节点接管到海外（或已被拦截），所以**现在没有泄露**。只要持续保持全局 TUN 开启即可正常使用；若担心以后切回规则模式或关闭 TUN 时产生旁路，可按下方步骤顺手关掉网卡 IPv6。'
          : '本机所有活跃网卡均未分配公网 IPv6，且对外 IPv6 不可直连，不存在绕过 IPv4 代理泄露真实位置的可能。',
      facts: [
        {
          label: '本机网卡公网 IPv6',
          value:
            localIpv6Count > 0
              ? `${report?.publicIpv6Addresses[0]} (共 ${localIpv6Count} 个)`
              : '无',
        },
        {
          label: '实测对外 IPv6 出口',
          value: report?.outboundIpv6 || '不可达 / 已阻断（安全）',
        },
      ],
      steps:
        ipv6Status === 'leaked' || ipv6Status === 'proxied'
          ? [
              '按 Win + R 输入 ncpa.cpl 回车，右键正在使用的「以太网 / WLAN」→ 点击「属性」。',
              '取消勾选「Internet 协议版本 6 (TCP/IPv6)」并点确定，即可彻底消除本机 IPv6 旁路。',
              '或者在代理客户端（Clash Verge）保持「虚拟网卡模式 (TUN)」常开。',
            ]
          : undefined,
    },
    {
      key: 'dns',
      title: 'DNS 泄露隔离',
      tip: '核查系统 DNS 是否被本地代理安全接管，阻断国内明文公共 DNS 泄露',
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
      iconBg: 'bg-[#ECFDF3] text-[#16A34A] dark:bg-[#163322]',
      tone: report?.dnsLeakWarning ? 'amber' : 'green',
      badge: report?.dnsLeakWarning ? '存在风险' : '无泄露',
      value: report?.dnsProvider || '检测中',
      sub: report?.dnsLeakWarning ? '点击查看修复方法' : '代理 DNS 安全接管',
      adviceLevel: report?.dnsLeakWarning ? 'action' : 'ok',
      adviceTitle: report?.dnsLeakWarning
        ? '建议立即调整：检测到国内明文公共 DNS'
        : '无需调整：DNS 解析已由本地代理安全接管',
      explanation:
        '即使网页流量走了代理，如果域名解析（DNS）仍发往国内运营商或 114 / 阿里 DNS，同样会暴露真实归属地。',
      facts: [
        { label: '系统当前 DNS', value: report?.dnsServers?.join(', ') || '自动接管' },
        { label: '识别结果', value: report?.dnsProvider || '—' },
      ],
      steps: report?.dnsLeakWarning
        ? [
            '在代理客户端开启「虚拟网卡模式 (TUN)」和「Fake-IP / DNS 接管」。',
            '将 Windows 网卡的 DNS 改回「自动获取」，不要手动固定 114.114.114.114 或 223.5.5.5。',
          ]
        : undefined,
    },
    {
      key: 'timezone',
      title: '时区指纹一致',
      tip: '比对系统时区偏移与出口 IP 所在时区，避免被检出异地异常',
      icon: <Clock className="h-3.5 w-3.5" />,
      iconBg: 'bg-[#F3EFFE] text-[#7C3AED] dark:bg-[#281e3d]',
      tone: report?.timezoneMatch === false ? 'amber' : 'green',
      badge: report?.timezoneMatch === false ? '有偏差' : '已一致',
      value: localTzUtc,
      sub: localTzShort,
      adviceLevel: report?.timezoneMatch === false ? 'action' : 'ok',
      adviceTitle:
        report?.timezoneMatch === false
          ? '建议调整：系统时区与当前出口 IP 所在时区不一致'
          : '无需调整：系统时区与出口 IP 归属时区完全匹配',
      explanation:
        '很多 AI 桌面端和网页脚本会读取系统的时区（如 Asia/Shanghai）并与出口 IP 归属地（如美国洛杉矶 UTC-8）交叉校验，时区一致能显著降低异常指纹评分。',
      facts: [
        { label: '本机系统时区', value: report?.localTimezone || '—' },
        { label: '出口 IP 时区', value: report?.ipTimezone || '—' },
      ],
      steps:
        report?.timezoneMatch === false
          ? [
              '打开 Windows「设置 → 时间和语言 → 日期和时间」。',
              `关闭「自动设置时区」，手动将时区调整为与出口一致的 ${report?.ipTimezone || '目标节点时区'}。`,
            ]
          : undefined,
    },
    {
      key: 'env-proc',
      title: '代理变量与进程树',
      tip: '核查是否暴露明文 HTTP_PROXY 环境变量，并跟踪受保护应用子进程',
      icon: <Terminal className="h-3.5 w-3.5" />,
      iconBg: 'bg-[#F5F5F7] text-neutral-700 dark:bg-[#2C2C2E] dark:text-neutral-200',
      tone: proxyEnvCount > 0 ? 'amber' : 'green',
      badge: proxyEnvCount > 0 ? `暴露 ${proxyEnvCount} 项` : '干净',
      value: `${enabledAppsCount} 应用 · ${runningGuardedCount} 进程`,
      sub: proxyEnvCount > 0 ? '点击查看变量详情' : '无明文代理变量',
      adviceLevel: proxyEnvCount > 0 ? 'optional' : 'ok',
      adviceTitle:
        proxyEnvCount > 0
          ? '可选优化：系统环境变量中存在明文代理地址'
          : '无需调整：环境变量干净，进程树联防运行正常',
      explanation:
        '部分命令行工具（如 Claude Code）会主动检测环境变量中的 HTTP_PROXY / HTTPS_PROXY 来判断是否处于代理环境。使用 TUN 虚拟网卡全局接管时，不配置明文代理变量更自然隐蔽。',
      facts: [
        {
          label: '明文代理环境变量',
          value: proxyEnvCount > 0 ? report?.proxyEnvVars.join(', ') || '无' : '未检测到（干净）',
        },
        { label: '当前勾选守护应用', value: `${enabledAppsCount} 个` },
        { label: '实时匹配在线进程', value: `${runningGuardedCount} 个（含子进程树）` },
      ],
      steps:
        proxyEnvCount > 0
          ? [
              '若已开启 Clash「虚拟网卡模式 (TUN)」，可在系统环境变量中移除 HTTP_PROXY / HTTPS_PROXY / ALL_PROXY。',
              '若依赖系统代理端口而非 TUN，则保持现状即可，无需删除。',
            ]
          : undefined,
    },
  ];

  const selectedDefense = selectedDefenseKey
    ? defenseCards.find((c) => c.key === selectedDefenseKey) || null
    : null;

  const filteredCatalog = installedCatalog.filter((item) => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return true;
    return `${item.name} ${item.processNames.join(' ')} ${item.executablePath || ''}`
      .toLowerCase()
      .includes(q);
  });

  return (
    <div className="mx-auto max-w-[960px] space-y-5 py-1">
      <section className="overflow-hidden rounded-2xl border border-[#E6E8EC] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:border-[#2C2C2E] dark:bg-[#242426]">
        <div className="flex flex-wrap items-center justify-between gap-5 p-6">
          <div className="flex items-center gap-6">
            <HoverTip text="健康分环：红(高危) → 黄(注意) → 绿(可信)，圆点实时标注当前安全位置">
              <ScoreGauge score={score} isWatching={isWatching} />
            </HoverTip>

            <div>
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[25px] font-bold tracking-tight text-neutral-900 dark:text-white">
                  {maskIp(report?.defaultIp, hideIp)}
                </span>
                {report?.countryCode && (
                  <span className="inline-flex items-center rounded-md bg-neutral-100 px-2 py-0.5 font-mono text-xs font-semibold text-neutral-700 dark:bg-neutral-700/80 dark:text-neutral-200">
                    {report.countryCode}
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[13px] text-neutral-500 dark:text-neutral-400">
                <span className="inline-flex items-center gap-1.5">
                  {report?.verdict === 'danger' ? (
                    <AlertCircle className="h-4 w-4 text-[#FF3B30]" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-[#34C759]" />
                  )}
                  <span>
                    {ipTypeLabel} · {verdictText}
                  </span>
                </span>

                {isRuleSplit && (
                  <HoverTip
                    text={`海外守护出口：${maskIp(report?.cloudflareIp, hideIp)} · 常规/国内分流出口：${maskIp(report?.directIp, hideIp)}（国内直连已放行，不触发熔断）`}
                  >
                    <span className="inline-flex items-center rounded-full bg-[#34C759]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#1f8b3c] dark:bg-[#30D158]/14 dark:text-[#30D158]">
                      规则分流 · 国内直连已放行
                    </span>
                  </HoverTip>
                )}

                {isWatching && (
                  <HoverTip text="每 1.5 秒监测网卡路由与代理状态，一旦异常立即熔断">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#34C759]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#1f8b3c] dark:text-[#30D158]">
                      <span className="relative flex h-2 w-2">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#34C759] opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-[#34C759]" />
                      </span>
                      护航中 {formatUptime(state.startedAt, nowMs)}
                    </span>
                  </HoverTip>
                )}

                {freshnessText && (
                  <HoverTip text="前台可见时自动实时活检，切换代理节点后 2.5 秒内自动感知并刷新">
                    <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
                      <Clock className="h-3 w-3 opacity-70" />
                      <span>{freshnessText}</span>
                    </span>
                  </HoverTip>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2.5">
            <div className="inline-flex rounded-xl bg-neutral-200/70 p-0.5 dark:bg-[#161618]">
              {PROXY_MODE_OPTIONS.map((opt, idx) => (
                <HoverTip
                  key={opt.id}
                  text={opt.tip}
                  align={idx === PROXY_MODE_OPTIONS.length - 1 ? 'right' : 'center'}
                >
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => handleSwitchProxyMode(opt.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-70 ${
                      proxyMode === opt.id
                        ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                        : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                </HoverTip>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {report?.defaultIp && ipDrifted ? (
                <>
                  <HoverTip
                    text={
                      proxyMode === 'global'
                        ? `旧锁 ${maskIp(lockedIp, hideIp)} ≠ 当前 ${maskIp(report.defaultIp, hideIp)}，主动换节点请点击更新锁为当前节点`
                        : `旧锁 ${maskIp(lockedIp, hideIp)} ≠ 当前 ${maskIp(report.defaultIp, hideIp)}，点击更新锁为当前节点`
                    }
                  >
                    <button
                      disabled={unlocking}
                      onClick={onUpdateLockedIpAndUnlock}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#FF9500]/45 bg-[#FF9500]/10 px-3.5 py-2 text-[13px] font-medium text-[#b86200] transition-colors hover:bg-[#FF9500]/18 disabled:opacity-60 dark:border-[#FF9F0A]/45 dark:bg-[#FF9F0A]/15 dark:text-[#FFB340] dark:hover:bg-[#FF9F0A]/25"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      更新锁定
                    </button>
                  </HoverTip>

                  {proxyMode !== 'global' && (
                    <HoverTip text="清空旧的 IP 锁定允许自由切换节点；若当前因漂移熔断将自动安全解除">
                      <button
                        disabled={unlocking}
                        onClick={onClearLockedIpAndUnlock}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-[#FBFBFD] px-3.5 py-2 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100 disabled:opacity-60 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200 dark:hover:bg-[#3A3A3C]"
                      >
                        <Unlock className="h-3.5 w-3.5 text-neutral-500 dark:text-neutral-300" />
                        放开不锁
                      </button>
                    </HoverTip>
                  )}
                </>
              ) : report?.defaultIp ? (
                <HoverTip
                  text={
                    lockedIp === report.defaultIp
                      ? '已锁定当前出口 IP，再次点击可解除锁定'
                      : '将当前出口 IP 设为锁定基准，若出口 IP 发生漂移则立即熔断'
                  }
                >
                  <button
                    onClick={onLockCurrentIp}
                    className={
                      lockedIp === report.defaultIp
                        ? 'inline-flex items-center gap-1.5 rounded-xl border border-[#34C759]/40 bg-[#34C759]/10 px-4 py-2 text-[13px] font-medium text-[#1F7A36] transition-colors hover:bg-[#34C759]/20 dark:border-[#30D158]/40 dark:bg-[#30D158]/15 dark:text-[#6EE7B7] dark:hover:bg-[#30D158]/25'
                        : 'inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-[#FBFBFD] px-4 py-2 text-[13px] font-medium text-neutral-800 transition-colors hover:bg-neutral-100 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-100 dark:hover:bg-[#3A3A3C]'
                    }
                  >
                    {lockedIp === report.defaultIp ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5 text-neutral-500 dark:text-neutral-300" />
                    )}
                    {lockedIp === report.defaultIp ? '已锁定' : '锁定 IP'}
                  </button>
                </HoverTip>
              ) : null}

              <HoverTip text="立即重新体检全部 8 项隔离防线与出口环境" align="right">
                <button
                  disabled={checking}
                  onClick={onInspect}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-[#FBFBFD] px-4 py-2 text-[13px] font-medium text-neutral-800 transition-colors hover:bg-neutral-100 disabled:opacity-60 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-100 dark:hover:bg-[#3A3A3C]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                  {checking ? '体检中' : '体检'}
                </button>
              </HoverTip>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-5 border-t border-[#ECECF0] bg-[#FAFBFD] px-6 py-3.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]/70">
          <div className="flex shrink-0 items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
            <span className="relative flex h-2 w-2">
              <span
                className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${
                  disconnected ? 'bg-[#FF3B30]' : 'bg-[#34C759]'
                }`}
              />
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  disconnected ? 'bg-[#FF3B30]' : 'bg-[#34C759]'
                }`}
              />
            </span>
            <span>线路脉搏</span>
            <InfoTip text="每 2.5 秒实时探测边缘响应，绿色跳动曲线表示代理线路持续在线" align="left" />
          </div>
          <div className="flex-1">
            <LatencySparkline samples={samples} height={34} disconnected={disconnected} />
          </div>
          <div className="flex shrink-0 items-center gap-3 text-xs">
            <span className="text-neutral-400">
              均值{' '}
              <span className="font-mono font-medium text-neutral-700 dark:text-neutral-200">
                {avgLatency !== null ? `${avgLatency}ms` : '—'}
              </span>
            </span>
            <span className="text-neutral-400">
              抖动{' '}
              <span className="font-mono font-medium text-neutral-700 dark:text-neutral-200">
                {validLatencies.length >= 2 ? `${jitter}ms` : '—'}
              </span>
            </span>
            <span
              className={`w-14 text-right font-mono font-semibold ${
                disconnected ? 'text-[#FF3B30]' : 'text-[#1f8b3c] dark:text-[#30D158]'
              }`}
            >
              {latestSample
                ? latestSample.ms !== null
                  ? `${latestSample.ms}ms`
                  : '中断'
                : '监测中'}
            </span>
          </div>
        </div>
      </section>

      <section>
        <div className="mb-2.5 flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5">
            <h2 className="text-[13px] font-semibold text-neutral-700 dark:text-neutral-200">
              隔离防线状态（8 项）
            </h2>
            <InfoTip
              text="点击任意防线卡片可查看实时检测详情、风险解释及是否需要调整"
              align="left"
            />
          </div>
          <span className="text-[11px] text-neutral-400">
            点击任意卡片查看说明 · {isWatching ? '实时熔断中' : '待机监测中'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {defenseCards.map((card, idx) => (
            <button
              type="button"
              key={card.key}
              onClick={() => setSelectedDefenseKey(card.key)}
              className={`group rounded-2xl border bg-white p-3.5 text-left shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-all hover:-translate-y-0.5 hover:shadow-[0_4px_12px_rgba(0,0,0,0.06)] dark:bg-[#242426] ${
                card.adviceLevel === 'action'
                  ? 'border-[#FF3B30]/40 hover:border-[#FF3B30]/70 dark:border-[#FF453A]/40'
                  : card.adviceLevel === 'optional'
                  ? 'border-[#4285F4]/30 hover:border-[#4285F4]/60 dark:border-[#0A84FF]/30'
                  : 'border-[#E6E8EC] hover:border-neutral-300 dark:border-[#2C2C2E] dark:hover:border-[#3A3A3C]'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${card.iconBg}`}>
                  {card.icon}
                </span>
                <StatusPill tone={card.tone} text={card.badge} />
              </div>

              <div className="mt-2.5 flex items-center gap-1 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                <span className="truncate">{card.title}</span>
                <span onClick={(e) => e.stopPropagation()}>
                  <InfoTip
                    text={card.tip}
                    align={idx % 4 === 0 ? 'left' : idx % 4 === 3 ? 'right' : 'center'}
                  />
                </span>
              </div>

              <div className="mt-1 truncate text-[13px] font-semibold text-neutral-900 dark:text-white">
                {card.value}
              </div>

              <div className="mt-0.5 flex items-center justify-between gap-1 text-[11px] text-neutral-400">
                <span className="truncate">{card.sub}</span>
                <ChevronRight className="h-3 w-3 shrink-0 opacity-40 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" />
              </div>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[13px] font-semibold text-neutral-700 dark:text-neutral-200">
                受保护应用
              </h2>
              <InfoTip
                text="点 ▶ 安全启动会先核验网络正常再自动守护并拉起软件；点 🔒 离线锁后就算未开 CleanKeeper 也禁止该软件联网；免熔断应用永久放行"
                align="left"
              />
            </div>

            <div className="inline-flex rounded-lg bg-neutral-200/70 p-0.5 text-[11px] font-medium dark:bg-[#242426]">
              {(
                [
                  { id: 'overseas', label: '防封守护' },
                  { id: 'domestic', label: '免熔断' },
                  { id: 'all', label: '全部' },
                ] as const
              ).map((seg) => (
                <button
                  key={seg.id}
                  onClick={() => setRegionFilter(seg.id)}
                  className={`rounded-md px-2.5 py-1 transition-colors ${
                    regionFilter === seg.id
                      ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#3A3A3C] dark:text-white'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  {seg.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
              <input
                value={appSearchQuery}
                onChange={(e) => setAppSearchQuery(e.target.value)}
                placeholder="筛选应用"
                className="w-[128px] rounded-lg border border-[#E2E2E7] bg-white py-1 pl-7 pr-2 text-xs text-neutral-800 placeholder-neutral-400 transition-all focus:w-[168px] focus:border-[#4285F4] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-neutral-100"
              />
            </div>

            <button
              disabled={scanningApps}
              onClick={() => void onScanApps()}
              className="inline-flex items-center gap-1 text-neutral-500 transition-colors hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
            >
              <RefreshCw className={`h-3 w-3 ${scanningApps ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>

            <button
              onClick={() => void openAddModal()}
              className="inline-flex items-center gap-1 rounded-lg bg-[#4285F4] px-2.5 py-1 font-medium text-white transition-colors hover:bg-[#3374e0]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加应用</span>
            </button>
          </div>
        </div>

        {launchNotice && (
          <div
            className={`mb-2.5 flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${
              launchNotice.tone === 'ok'
                ? 'border-[#34C759]/30 bg-[#34C759]/10 text-[#1f8b3c] dark:text-[#30D158]'
                : 'border-[#FF3B30]/30 bg-[#FF3B30]/10 text-[#c92a22] dark:text-[#FF6961]'
            }`}
          >
            <span>{launchNotice.text}</span>
            <button
              type="button"
              onClick={() => setLaunchNotice(null)}
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="divide-y divide-[#ECECF0] overflow-hidden rounded-2xl border border-[#E6E8EC] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:divide-[#2C2C2E] dark:border-[#2C2C2E] dark:bg-[#242426]">
          {visibleApps.length === 0 ? (
            <div className="py-7 text-center text-xs text-neutral-400">
              {trimmedAppQuery
                ? `未找到「${appSearchQuery}」，可点击右上角「添加应用」从本机软件中搜索`
                : '当前分类暂无应用，可点击右上角「添加应用」'}
            </div>
          ) : (
            visibleApps.map((app) => {
              const matchedProcs = state.activeProcesses.filter((p) => p.appId === app.id);
              const isRunning = matchedProcs.length > 0;
              const expanded = expandedAppId === app.id;

              return (
                <div key={app.id}>
                  <div className="flex items-center justify-between px-5 py-3">
                    <button
                      type="button"
                      onClick={() => setExpandedAppId(expanded ? null : app.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <OfficialAppIcon
                        appId={app.id}
                        name={app.name}
                        iconDataUrl={app.iconDataUrl}
                        size={28}
                      />
                      <span className="truncate text-[13px] font-medium text-neutral-900 dark:text-white">
                        {app.name}
                      </span>
                      {isRunning && (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[#34C759]" title="正在运行" />
                      )}
                      {app.region !== 'domestic' && app.launchLocked && (
                        <HoverTip
                          text={
                            isWatching
                              ? '离线断网锁已开启 · 当前守护检测通过已放行，暂停守护或退出软件后自动重新上锁'
                              : '离线断网锁封禁中 · 就算关闭 CleanKeeper 也禁止该软件联网，点右侧 ▶ 安全启动或「启动守护」放行'
                          }
                        >
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                              isWatching
                                ? 'bg-[#34C759]/12 text-[#1f8b3c] dark:text-[#30D158]'
                                : 'bg-[#FF9500]/14 text-[#b86200] dark:text-[#FFB340]'
                            }`}
                          >
                            <Lock className="h-2.5 w-2.5" />
                            <span>{isWatching ? '已放行' : '离线锁'}</span>
                          </span>
                        </HoverTip>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      {app.region === 'domestic' ? (
                        <HoverTip text="免熔断白名单，触发熔断时绝不会被关闭或断网">
                          <span className="inline-flex items-center rounded-full bg-[#34C759]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#1f8b3c] dark:text-[#30D158]">
                            免熔断
                          </span>
                        </HoverTip>
                      ) : (
                        <>
                          <HoverTip
                            text={
                              app.executablePath
                                ? '安全启动：先体检环境正常，通过后自动开启守护并启动该软件'
                                : '安全启动：选择该软件 .exe 路径后即可先检后启'
                            }
                          >
                            <button
                              type="button"
                              disabled={launchingAppId === app.id}
                              onClick={() => void handleSafeLaunch(app)}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-neutral-400 transition-colors hover:border-[#34C759]/30 hover:bg-[#34C759]/10 hover:text-[#1f8b3c] disabled:opacity-50 dark:hover:text-[#30D158]"
                            >
                              {launchingAppId === app.id ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#34C759]" />
                              ) : (
                                <Play className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </HoverTip>

                          <HoverTip
                            text={
                              app.launchLocked
                                ? '离线断网锁已开启：未通过体检前彻底禁止联网（点击解锁）'
                                : '开启离线断网锁：就算未打开 CleanKeeper，也彻底禁止该软件联网防冷启动泄露'
                            }
                          >
                            <button
                              type="button"
                              disabled={lockingAppId === app.id}
                              onClick={() => handleRequestToggleLaunchLock(app)}
                              className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
                                app.launchLocked
                                  ? 'border-[#FF9500]/35 bg-[#FF9500]/12 text-[#b86200] hover:bg-[#FF9500]/20 dark:text-[#FFB340]'
                                  : 'border-transparent text-neutral-400 hover:border-[#E2E2E7] hover:bg-neutral-100 hover:text-neutral-700 dark:hover:border-[#3A3A3C] dark:hover:bg-neutral-700/60 dark:hover:text-neutral-200'
                              }`}
                            >
                              {lockingAppId === app.id ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : app.launchLocked ? (
                                <Lock className="h-3.5 w-3.5" />
                              ) : (
                                <Unlock className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </HoverTip>

                          <div className="pl-0.5">
                            <AppleSwitch
                              checked={app.enabled}
                              onChange={() => void handleToggleApp(app)}
                            />
                          </div>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedAppId(expanded ? null : app.id)}
                        className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-700/60 dark:hover:text-neutral-200"
                      >
                        {expanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="space-y-2.5 border-t border-[#ECECF0] bg-[#FAFBFD] px-5 py-3 text-xs dark:border-[#2C2C2E] dark:bg-[#1E1E20]/80">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-neutral-500 dark:text-neutral-400">
                        <span className="truncate font-mono text-[11px]">
                          {app.executablePath || app.processNames.join(', ')}
                        </span>
                        <div className="flex items-center gap-2">
                          <HoverTip text="连带监控并熔断该应用派生的所有子进程">
                            <button
                              onClick={() => {
                                const exists = config.apps.some((a) => a.id === app.id);
                                const nextApps = exists
                                  ? config.apps.map((a) =>
                                      a.id === app.id
                                        ? { ...a, includeProcessTree: !a.includeProcessTree }
                                        : a
                                    )
                                  : [
                                      ...config.apps,
                                      { ...app, includeProcessTree: !app.includeProcessTree },
                                    ];
                                void onUpdateConfig({ ...config, apps: nextApps });
                              }}
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                app.includeProcessTree
                                  ? 'border-[#34C759]/40 bg-[#34C759]/10 text-[#1f8b3c] dark:text-[#30D158]'
                                  : 'border-[#E2E2E7] text-neutral-400 dark:border-[#3A3A3C]'
                              }`}
                            >
                              进程树
                            </button>
                          </HoverTip>

                          <HoverTip text="点击切换防封守护 / 免熔断分类">
                            <button
                              onClick={() => {
                                const nextRegion: AppRegion =
                                  app.region === 'overseas' ? 'domestic' : 'overseas';
                                const exists = config.apps.some((a) => a.id === app.id);
                                const nextApps = exists
                                  ? config.apps.map((a) =>
                                      a.id === app.id
                                        ? {
                                            ...a,
                                            region: nextRegion,
                                            enabled: nextRegion === 'domestic' ? false : a.enabled,
                                            launchLocked:
                                              nextRegion === 'domestic' ? false : a.launchLocked,
                                          }
                                        : a
                                    )
                                  : [
                                      ...config.apps,
                                      {
                                        ...app,
                                        region: nextRegion,
                                        enabled: nextRegion === 'domestic' ? false : app.enabled,
                                        launchLocked:
                                          nextRegion === 'domestic' ? false : app.launchLocked,
                                      },
                                    ];
                                void onUpdateConfig({ ...config, apps: nextApps });
                              }}
                              className="rounded-md border border-[#E2E2E7] bg-white px-2 py-0.5 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-300"
                            >
                              {app.region === 'overseas' ? '移至免熔断' : '移至防封守护'}
                            </button>
                          </HoverTip>

                          <HoverTip text="选择程序可执行路径并读取原版图标" align="right">
                            <button
                              onClick={async () => {
                                const picked = await window.cleanKeeper.pickExecutable();
                                if (!picked) return;
                                const iconDataUrl = await window.cleanKeeper.getFileIcon(picked);
                                const exists = config.apps.some((a) => a.id === app.id);
                                const nextApps = exists
                                  ? config.apps.map((a) =>
                                      a.id === app.id
                                        ? {
                                            ...a,
                                            executablePath: picked,
                                            iconDataUrl: iconDataUrl || a.iconDataUrl,
                                          }
                                        : a
                                    )
                                  : [
                                      ...config.apps,
                                      {
                                        ...app,
                                        executablePath: picked,
                                        iconDataUrl: iconDataUrl || app.iconDataUrl,
                                      },
                                    ];
                                await onUpdateConfig({ ...config, apps: nextApps });
                              }}
                              className="rounded-md border border-[#E2E2E7] bg-white p-1 text-neutral-500 hover:text-neutral-800 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-300"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                            </button>
                          </HoverTip>

                          <HoverTip text="从列表中永久移除该应用" align="right">
                            <button
                              type="button"
                              onClick={() => void handleDeleteApp(app)}
                              className="rounded-md p-1 text-neutral-400 transition-colors hover:bg-[#FF3B30]/10 hover:text-[#FF3B30]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </HoverTip>
                        </div>
                      </div>

                      {matchedProcs.length > 0 && (
                        <div className="space-y-1 pt-1">
                          {matchedProcs.map((p) => (
                            <div
                              key={p.pid}
                              className="flex items-center justify-between rounded-lg bg-[#F5F5F7] px-3 py-1.5 font-mono text-[11px] text-neutral-600 dark:bg-[#242426] dark:text-neutral-300"
                            >
                              <span>
                                {p.name}
                                {p.isChild ? ' (子进程)' : ''}
                              </span>
                              <span className="text-neutral-400">PID {p.pid}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {launchBlockedModal && (
        <div
          onClick={() => setLaunchBlockedModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[430px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF3B30]/12 text-[#FF3B30]">
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    已拦截启动 {launchBlockedModal.appName}
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    当前网络环境未通过体检，已阻止直连防封号
                  </p>
                </div>
              </div>
              <button
                onClick={() => setLaunchBlockedModal(null)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-5 rounded-xl bg-[#FF3B30]/8 px-3.5 py-3 text-xs leading-relaxed text-[#c92a22] dark:text-[#FF6961]">
              {launchBlockedModal.reason}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLaunchBlockedModal(null)}
                className="rounded-xl border border-[#E2E2E7] bg-white px-3.5 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200"
              >
                稍后再试
              </button>
              <button
                type="button"
                disabled={launchingAppId === launchBlockedModal.appId}
                onClick={() => {
                  const found = mergedApps.find((a) => a.id === launchBlockedModal.appId);
                  if (found) void handleSafeLaunch(found);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#34C759] px-4 py-2 text-xs font-medium text-white hover:bg-[#2fb851] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    launchingAppId === launchBlockedModal.appId ? 'animate-spin' : ''
                  }`}
                />
                <span>重新检测并启动</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {browserLockConfirmApp && (
        <div
          onClick={() => setBrowserLockConfirmApp(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white p-6 shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF9500]/14 text-[#b86200] dark:text-[#FFB340]">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                    确认锁定浏览器 {browserLockConfirmApp.name}？
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    防误伤提醒 · 建议仅锁定 Claude / Orca 等专用 AI 客户端
                  </p>
                </div>
              </div>
              <button
                onClick={() => setBrowserLockConfirmApp(null)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mb-5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
              开启离线断网锁后，若未打开 CleanKeeper 并通过体检，该浏览器将完全无法联网。你可以随时在「软件设置」或托盘右键点击「一键解除全部离线锁」。
            </p>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBrowserLockConfirmApp(null)}
                className="rounded-xl border border-[#E2E2E7] bg-white px-3.5 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = browserLockConfirmApp;
                  setBrowserLockConfirmApp(null);
                  void executeToggleLaunchLock(target, true);
                }}
                className="rounded-xl bg-[#FF9500] px-4 py-2 text-xs font-medium text-white hover:bg-[#e58600]"
              >
                确认加锁
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedDefense && (
        <div
          onClick={() => setSelectedDefenseKey(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[480px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="flex items-center justify-between border-b border-[#ECECF0] px-5 py-4 dark:border-[#2C2C2E]">
              <div className="flex items-center gap-2.5">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${selectedDefense.iconBg}`}>
                  {selectedDefense.icon}
                </span>
                <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                  {selectedDefense.title}
                </h3>
                <StatusPill tone={selectedDefense.tone} text={selectedDefense.badge} />
              </div>
              <button
                onClick={() => setSelectedDefenseKey(null)}
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-4">
              <div
                className={`flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-xs font-medium ${
                  selectedDefense.adviceLevel === 'action'
                    ? 'bg-[#FF3B30]/10 text-[#c92a22] dark:text-[#FF6961]'
                    : selectedDefense.adviceLevel === 'optional'
                    ? 'bg-[#4285F4]/10 text-[#1d5fd1] dark:text-[#60A5FA]'
                    : 'bg-[#34C759]/12 text-[#1f8b3c] dark:text-[#30D158]'
                }`}
              >
                {selectedDefense.adviceLevel === 'action' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                ) : selectedDefense.adviceLevel === 'optional' ? (
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{selectedDefense.adviceTitle}</span>
              </div>

              <div className="space-y-1.5 rounded-xl border border-[#ECECF0] bg-[#FAFBFD] p-3.5 text-xs dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
                {selectedDefense.facts.map((fact) => (
                  <div key={fact.label} className="flex items-start justify-between gap-3">
                    <span className="shrink-0 text-neutral-400">{fact.label}</span>
                    <span className="break-all text-right font-mono font-medium text-neutral-800 dark:text-neutral-200">
                      {fact.value}
                    </span>
                  </div>
                ))}
              </div>

              <p className="text-[12.5px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                {selectedDefense.explanation.replace(/\*\*/g, '')}
              </p>

              {selectedDefense.steps && selectedDefense.steps.length > 0 && (
                <div className="space-y-1.5 rounded-xl bg-neutral-50 p-3.5 dark:bg-[#1C1C1E]">
                  <div className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-200">
                    如何调整
                  </div>
                  <ol className="space-y-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                    {selectedDefense.steps.map((step, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-neutral-200/80 text-[10px] font-semibold text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200">
                          {i + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#ECECF0] bg-[#FAFBFD] px-5 py-3 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
              {selectedDefense.secondaryActionButton && (
                <button
                  type="button"
                  onClick={selectedDefense.secondaryActionButton.onClick}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#34C759]/45 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1f8b3c] hover:bg-[#34C759]/10 dark:bg-[#2C2C2E] dark:text-[#30D158]"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  <span>{selectedDefense.secondaryActionButton.label}</span>
                </button>
              )}
              {selectedDefense.actionButton && (
                <button
                  type="button"
                  onClick={selectedDefense.actionButton.onClick}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#4285F4] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#3374e0]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>{selectedDefense.actionButton.label}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedDefenseKey(null)}
                className="rounded-lg border border-[#E2E2E7] bg-white px-3.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200"
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddModal && (
        <div
          onClick={() => setShowAddModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[82vh] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#ECECF0] px-5 py-3.5 dark:border-[#2C2C2E]">
              <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                添加受保护应用
              </h3>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg bg-neutral-100 p-0.5 text-[11px] font-medium dark:bg-[#1C1C1E]">
                  {(
                    [
                      { id: 'auto', label: '自动归类' },
                      { id: 'domestic', label: '免熔断' },
                      { id: 'overseas', label: '防封守护' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setAddTargetMode(opt.id);
                        if (opt.id !== 'auto') setNewAppRegion(opt.id);
                      }}
                      className={`rounded-md px-2 py-1 transition-colors ${
                        addTargetMode === opt.id
                          ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#3A3A3C] dark:text-white'
                          : 'text-neutral-500 dark:text-neutral-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => setShowAddModal(false)}
                  className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 border-b border-[#ECECF0] bg-[#FAFBFD] px-5 py-3 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                <input
                  autoFocus
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="搜索本机已安装软件（支持中英文名称）"
                  className="w-full rounded-xl border border-[#E2E2E7] bg-white py-2 pl-8 pr-3 text-xs text-neutral-900 placeholder-neutral-400 focus:border-[#4285F4] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-white"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleBrowseAndAddExe()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-3 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200 dark:hover:bg-[#3A3A3C]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#4285F4]" />
                <span>浏览 .exe</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-2">
              {loadingCatalog ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-neutral-400">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>正在扫描本机已安装软件...</span>
                </div>
              ) : filteredCatalog.length === 0 ? (
                <div className="py-10 text-center text-xs text-neutral-400">
                  未搜索到匹配软件，可点击右上角「浏览 .exe」直接选择程序
                </div>
              ) : (
                <div className="divide-y divide-[#F0F1F4] dark:divide-[#2C2C2E]">
                  {filteredCatalog.map((item) => {
                    const added = isAppAlreadyAdded(item);
                    const rowKey = `${item.id}-${item.executablePath || ''}`;
                    const effectiveRegion = resolveItemRegion(item);
                    return (
                      <div
                        key={rowKey}
                        className="flex items-center justify-between gap-3 rounded-xl px-2.5 py-2.5 hover:bg-neutral-50 dark:hover:bg-white/[0.03]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <CatalogAppIcon item={item} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] font-medium text-neutral-900 dark:text-white">
                                {item.name}
                              </span>
                              <button
                                type="button"
                                title="点击切换归属分类（免熔断 / 防封守护）"
                                onClick={() =>
                                  setCatalogRegionOverrides((prev) => ({
                                    ...prev,
                                    [rowKey]: effectiveRegion === 'domestic' ? 'overseas' : 'domestic',
                                  }))
                                }
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                                  effectiveRegion === 'domestic'
                                    ? 'bg-[#34C759]/12 text-[#1f8b3c] hover:bg-[#34C759]/20 dark:text-[#30D158]'
                                    : 'bg-[#4285F4]/12 text-[#2563EB] hover:bg-[#4285F4]/20 dark:text-[#60A5FA]'
                                }`}
                              >
                                {effectiveRegion === 'domestic' ? '免熔断' : '防封'}
                              </button>
                            </div>
                            <div className="truncate font-mono text-[11px] text-neutral-400">
                              {item.processNames[0]}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={added}
                          onClick={() => void handleAddFromCatalog(item)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                            added
                              ? 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500'
                              : 'bg-[#34C759] text-white hover:bg-[#2fb851]'
                          }`}
                        >
                          {added ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              <span>已添加</span>
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" />
                              <span>添加</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="border-t border-[#ECECF0] bg-[#FAFBFD] px-5 py-3 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
              {!showManualForm ? (
                <button
                  type="button"
                  onClick={() => setShowManualForm(true)}
                  className="text-xs text-neutral-500 hover:text-[#4285F4] dark:text-neutral-400"
                >
                  找不到命令行工具？手动输入名称 / 进程名 →
                </button>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={newAppName}
                      onChange={(e) => {
                        setNewAppName(e.target.value);
                        setAddFeedback('');
                      }}
                      placeholder="应用名称（必填）"
                      className="min-w-[130px] flex-1 rounded-lg border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs text-neutral-900 focus:border-[#34C759] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-white"
                    />
                    <input
                      value={newAppProcs}
                      onChange={(e) => setNewAppProcs(e.target.value)}
                      placeholder="进程名（选填，留空自动匹配）"
                      className="min-w-[150px] flex-1 rounded-lg border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs text-neutral-900 focus:border-[#34C759] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-white"
                    />
                    <select
                      value={newAppRegion}
                      onChange={(e) => setNewAppRegion(e.target.value as AppRegion)}
                      className="rounded-lg border border-[#E2E2E7] bg-white px-2.5 py-1.5 text-xs text-neutral-700 focus:outline-none dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-neutral-200"
                    >
                      <option value="domestic">免熔断</option>
                      <option value="overseas">防封守护</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleAddManualApp()}
                      className="rounded-lg bg-[#34C759] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2fb851]"
                    >
                      确定添加
                    </button>
                  </div>
                  {addFeedback && (
                    <div className="text-[11px] text-[#FF3B30]">{addFeedback}</div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
