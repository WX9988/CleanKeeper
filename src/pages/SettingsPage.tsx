import React, { useEffect, useState } from 'react';
import {
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  ArrowUpCircle,
  Info,
  AlertCircle,
  LogOut,
  Pencil,
  Unlock,
  MessageSquarePlus,
  ShieldCheck,
} from 'lucide-react';
import {
  AppMetaInfo,
  CleanKeeperConfig,
  TripAction,
  UpdateCheckResult,
  UserSession,
} from '../types';
import { AppleSwitch } from '../components/Primitives';
import { CleanKeeperLogo } from '../components/BrandLogo';
import { UserAvatar } from '../components/Avatars';
import { HoverTip, InfoTip } from '../components/Tooltip';

interface Props {
  config: CleanKeeperConfig;
  session: UserSession;
  platform?: string;
  isAdminPrivileged?: boolean;
  availableUpdate?: UpdateCheckResult | null;
  elevatingAdmin?: boolean;
  elevateNotice?: string | null;
  onRelaunchAsAdmin?: () => Promise<void>;
  onUpdateConfig: (next: CleanKeeperConfig) => Promise<void>;
  onOpenProfileEditor: () => void;
  onOpenFeedback: () => void;
  onLogout: () => void;
}

const TRIP_ACTIONS: Array<{ id: TripAction; label: string; tip: string; summary: string }> = [
  {
    id: 'firewall_block',
    label: '仅断应用网 (推荐)',
    tip: '默认推荐：不关闭受保护软件窗口、不丢工作内容。Windows 通过系统防火墙切断联网（需管理员，未提权兜底强杀）；macOS 通过整棵进程树冻结实现 0 发包不断窗，网络恢复后秒解冻',
    summary: '推荐：不断软件窗口、不丢工作内容（Windows 走系统防火墙断网，macOS 走进程树冻结 0 发包，恢复网络秒解冻）',
  },
  {
    id: 'kill_process',
    label: '强杀进程树',
    tip: '免管理员权限：异常时直接强制关闭受保护软件及其派生的全部子进程（软件窗口会被关闭），适合不想开管理员权限时使用',
    summary: '免管理员权限：直接关闭受保护 App 及其子进程，绝不关闭 CleanKeeper 本体与免熔断软件',
  },
  {
    id: 'disable_network',
    label: '整机断网',
    tip: '不关闭任何软件窗口，直接禁用活动网卡类似飞行模式，彻底断绝整机外网，解除熔断后自动恢复联网（需管理员权限）',
    summary: '不关闭任何 App 窗口，直接禁用活动网卡（类似一键飞行模式），解除熔断后自动复网',
  },
];

export default function SettingsPage({
  config,
  session,
  platform,
  isAdminPrivileged,
  availableUpdate,
  elevatingAdmin,
  elevateNotice,
  onRelaunchAsAdmin,
  onUpdateConfig,
  onOpenProfileEditor,
  onOpenFeedback,
  onLogout,
}: Props) {
  const [appMeta, setAppMeta] = useState<AppMetaInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(
    availableUpdate || null
  );
  const [unlockingLocks, setUnlockingLocks] = useState(false);
  const [lockNotice, setLockNotice] = useState<string | null>(null);

  useEffect(() => {
    if (availableUpdate?.status === 'update_available') {
      setUpdateResult((prev) => prev || availableUpdate);
    }
  }, [availableUpdate]);

  const lockedApps = config.apps.filter((a) => a.region !== 'domestic' && Boolean(a.launchLocked));

  const handleUnlockAllLocks = async () => {
    setUnlockingLocks(true);
    try {
      const res = await window.cleanKeeper.unlockAllLaunchLocks();
      setLockNotice(res.message);
      setTimeout(() => setLockNotice(null), 4000);
    } finally {
      setUnlockingLocks(false);
    }
  };

  useEffect(() => {
    void window.cleanKeeper.getAppMeta().then(setAppMeta);
  }, []);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await window.cleanKeeper.checkForUpdates();
      setUpdateResult(res);
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section>
        <h2 className="mb-2.5 px-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          账号与个人资料
        </h2>
        <div className="overflow-hidden rounded-2xl border border-[#E8E8ED] bg-[#FBFBFD] dark:border-[#2C2C2E] dark:bg-[#242426]">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="relative shrink-0">
                <UserAvatar avatarId={session.avatarId} size={44} />
                <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#FBFBFD] bg-[#34C759] dark:border-[#242426]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[15px] font-semibold text-neutral-900 dark:text-white">
                    {session.displayName}
                  </span>
                  <span className="rounded-md bg-[#34C759]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[#1f8b3c] dark:text-[#30D158]">
                    已登录
                  </span>
                </div>
                <div className="mt-0.5 truncate text-xs text-neutral-400">
                  {session.email || '本地账号'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenProfileEditor}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200 dark:hover:bg-[#3A3A3C]"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>更换头像与昵称</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:border-[#FF3B30]/40 hover:text-[#FF3B30] dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-300"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>退出登录</span>
              </button>
            </div>
          </div>
        </div>
      </section>
      <section>
        <h2 className="mb-2.5 px-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          外观
        </h2>
        <div className="overflow-hidden rounded-2xl border border-[#E8E8ED] bg-[#FBFBFD] dark:border-[#2C2C2E] dark:bg-[#242426]">
          <div className="flex items-center justify-between px-5 py-3.5">
            <span className="text-sm font-medium text-neutral-900 dark:text-white">主题外观</span>
            <div className="inline-flex rounded-lg bg-neutral-200/70 p-0.5 dark:bg-[#161618]">
              {(
                [
                  { id: 'system', label: '跟随系统' },
                  { id: 'light', label: '浅色' },
                  { id: 'dark', label: '深色' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  onClick={() =>
                    void onUpdateConfig({
                      ...config,
                      policy: { ...config.policy, theme: opt.id },
                    })
                  }
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    (config.policy.theme || 'system') === opt.id
                      ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-2.5 px-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          守护与熔断策略
        </h2>
        <div className="divide-y divide-[#ECECF0] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-[#FBFBFD] dark:divide-[#2C2C2E] dark:border-[#2C2C2E] dark:bg-[#242426]">
          <div className="px-5 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-neutral-900 dark:text-white">熔断方式</span>
                <InfoTip
                  text="默认推荐「仅断应用网」：只切断受保护软件的网络而不关闭窗口；也可切换为免管理员的「强杀进程树」或「整机断网」"
                  align="left"
                />
              </div>
              <div className="inline-flex rounded-lg bg-neutral-200/70 p-0.5 dark:bg-[#161618]">
                {TRIP_ACTIONS.map((item) => (
                  <HoverTip key={item.id} text={item.tip}>
                    <button
                      onClick={() =>
                        void onUpdateConfig({
                          ...config,
                          policy: { ...config.policy, tripAction: item.id },
                        })
                      }
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        (config.policy.tripAction || 'firewall_block') === item.id
                          ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                          : 'text-neutral-500 dark:text-neutral-400'
                      }`}
                    >
                      {item.label}
                    </button>
                  </HoverTip>
                ))}
              </div>
            </div>
            <div className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">
              {(
                TRIP_ACTIONS.find(
                  (t) => t.id === (config.policy.tripAction || 'firewall_block')
                ) || TRIP_ACTIONS[0]
              ).summary}
            </div>
          </div>

          <div className="flex items-center justify-between px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">守护模式</span>
              <InfoTip
                text="轻量模式免管理员权限；严格模式额外在启动守护时通过防火墙禁止受保护程序直连物理网卡"
                align="left"
              />
            </div>
            <div className="inline-flex rounded-lg bg-neutral-200/70 p-0.5 dark:bg-[#161618]">
              {(['lite', 'strict'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() =>
                    void onUpdateConfig({
                      ...config,
                      policy: { ...config.policy, mode: m },
                    })
                  }
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    config.policy.mode === m
                      ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  {m === 'lite' ? '轻量模式' : '严格模式'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">代理地址</span>
              <InfoTip
                text="填写本地代理端口（如 127.0.0.1:7890），断开将立即触发熔断；使用 TUN/VPN 可留空"
                align="left"
              />
            </div>
            <input
              value={config.policy.proxyAddress}
              onChange={(e) =>
                void onUpdateConfig({
                  ...config,
                  policy: { ...config.policy, proxyAddress: e.target.value },
                })
              }
              placeholder="127.0.0.1:7890"
              className="w-52 rounded-lg border border-[#E2E2E7] bg-white px-2.5 py-1.5 text-right font-mono text-xs text-neutral-900 focus:border-[#34C759] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-white"
            />
          </div>

          <div className="px-5 py-3.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-neutral-900 dark:text-white">
                  锁定出口 IP
                </span>
                <InfoTip text="填写后仅允许该出口 IP，一旦节点漂移立刻触发熔断" align="left" />
              </div>
              <input
                value={config.policy.lockedIp}
                onChange={(e) =>
                  void onUpdateConfig({
                    ...config,
                    policy: { ...config.policy, lockedIp: e.target.value },
                  })
                }
                placeholder="不限"
                className="w-52 rounded-lg border border-[#E2E2E7] bg-white px-2.5 py-1.5 text-right font-mono text-xs text-neutral-900 focus:border-[#34C759] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-white"
              />
            </div>
            <div className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              留空则允许自由切换节点；填写后仅允许该海外出口 IP，节点漂移立即熔断
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">
                最低健康分
              </span>
              <InfoTip text="出口 IP 健康分低于设定分数时自动触发熔断" align="left" />
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={95}
                step={5}
                value={config.policy.minPurityScore}
                onChange={(e) =>
                  void onUpdateConfig({
                    ...config,
                    policy: { ...config.policy, minPurityScore: Number(e.target.value) },
                  })
                }
                className="w-36 accent-[#34C759]"
              />
              <span className="w-8 text-right font-mono text-xs font-medium text-neutral-700 dark:text-neutral-200">
                {config.policy.minPurityScore}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <span className="text-sm font-medium text-neutral-900 dark:text-white">体检间隔</span>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={5}
                max={300}
                value={config.policy.checkIntervalSec}
                onChange={(e) =>
                  void onUpdateConfig({
                    ...config,
                    policy: {
                      ...config.policy,
                      checkIntervalSec: Math.max(5, Number(e.target.value) || 15),
                    },
                  })
                }
                className="w-20 rounded-lg border border-[#E2E2E7] bg-white px-2.5 py-1.5 text-right font-mono text-xs text-neutral-900 focus:border-[#34C759] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-white"
              />
              <span className="text-xs text-neutral-400">秒</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">禁止地区</span>
              <InfoTip text="国际 ISO 地区代码（逗号分隔），出口落入即触发熔断" align="left" />
            </div>
            <input
              value={config.policy.blockedCountries.join(', ')}
              onChange={(e) =>
                void onUpdateConfig({
                  ...config,
                  policy: {
                    ...config.policy,
                    blockedCountries: e.target.value
                      .split(',')
                      .map((s) => s.trim().toUpperCase())
                      .filter(Boolean),
                  },
                })
              }
              className="w-60 rounded-lg border border-[#E2E2E7] bg-white px-2.5 py-1.5 text-right font-mono text-xs text-neutral-900 focus:border-[#34C759] focus:outline-none dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-white"
            />
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-2.5 px-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          启动锁与后台运行
        </h2>
        <div className="divide-y divide-[#ECECF0] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-[#FBFBFD] dark:divide-[#2C2C2E] dark:border-[#2C2C2E] dark:bg-[#242426]">
          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">
                开机自动启动 CleanKeeper
              </span>
              <InfoTip
                text="登录系统时自动启动 CleanKeeper，避免刚开机忘记开软件导致冷启动泄露"
                align="left"
              />
            </div>
            <AppleSwitch
              checked={Boolean(config.policy.autoStartOnLogin)}
              onChange={() =>
                void onUpdateConfig({
                  ...config,
                  policy: { ...config.policy, autoStartOnLogin: !config.policy.autoStartOnLogin },
                })
              }
            />
          </div>

          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">
                打开软件后自动开启守护
              </span>
              <InfoTip
                text="打开 CleanKeeper 或开机自启后自动执行网络体检并进入实时守护，配合静默后台实现零感防泄露"
                align="left"
              />
            </div>
            <AppleSwitch
              checked={Boolean(config.policy.autoGuardOnStart)}
              onChange={() =>
                void onUpdateConfig({
                  ...config,
                  policy: { ...config.policy, autoGuardOnStart: !config.policy.autoGuardOnStart },
                })
              }
            />
          </div>

          {(platform || appMeta?.platform) === 'win32' && (
            <div className="px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-medium text-neutral-900 dark:text-white">
                    启动时自动申请管理员权限 (Windows)
                  </span>
                  <InfoTip
                    text="普通用户手动打开 CleanKeeper 且使用「仅断应用网」或「严格模式」时，自动弹出 UAC 请求管理员权限，并注册免弹窗的高权限开机计划任务"
                    align="left"
                  />
                </div>
                <AppleSwitch
                  checked={config.policy.autoElevateOnWindows !== false}
                  onChange={() =>
                    void onUpdateConfig({
                      ...config,
                      policy: {
                        ...config.policy,
                        autoElevateOnWindows: !(config.policy.autoElevateOnWindows !== false),
                      },
                    })
                  }
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span
                  className={
                    isAdminPrivileged
                      ? 'inline-flex items-center gap-1 font-medium text-[#1f8b3c] dark:text-[#30D158]'
                      : 'text-[#9A5B00] dark:text-[#FFB340]'
                  }
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isAdminPrivileged
                      ? '当前已获管理员权限 · 已启用「仅断应用网不关窗」与高权限开机自启'
                      : elevateNotice ||
                        '当前为普通权限 · 熔断时会自动降级为强杀进程关闭窗口'}
                  </span>
                </span>
                {!isAdminPrivileged && onRelaunchAsAdmin && (
                  <button
                    type="button"
                    disabled={elevatingAdmin}
                    onClick={() => void onRelaunchAsAdmin()}
                    className="rounded-lg bg-[#FF9500] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#e58600] disabled:opacity-60"
                  >
                    {elevatingAdmin ? '申请中...' : '一键以管理员身份重启'}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="px-5 py-3.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-neutral-900 dark:text-white">
                  未达标时自动防呆拦截海外软件
                </span>
                <InfoTip
                  text="检测到未开代理、出口在国内或未开启虚拟网卡 (TUN) 时自动生效；Windows 管理员启用 0ms 防火墙首包阻断，非管理员或 macOS 使用 500ms 进程拦截；绝不拦截微信等国内软件与浏览器，也不影响开启 TUN 后的规则分流"
                  align="left"
                />
              </div>
              <AppleSwitch
                checked={config.policy.blockOverseasWhenNoProxy !== false}
                onChange={() =>
                  void onUpdateConfig({
                    ...config,
                    policy: {
                      ...config.policy,
                      blockOverseasWhenNoProxy: !(config.policy.blockOverseasWhenNoProxy !== false),
                    },
                  })
                }
              />
            </div>
            <div className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">
              未开代理、出口在国内或未开启虚拟网卡 (TUN) 时自动生效；Windows 管理员自动启用 0ms 防火墙首包阻断，绝不拦截微信等国内软件与浏览器，也不影响开启 TUN 后的规则分流
            </div>
          </div>

          <div className="px-5 py-3.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-neutral-900 dark:text-white">
                  开机自动守护时静默到后台托盘
                </span>
                <InfoTip
                  text="仅在开机自启且网络与虚拟网卡 (TUN) 均达标时自动隐藏至后台托盘；手动点击「启动守护」会留在主界面方便确认绿灯，随时可点右上角「静默」隐藏"
                  align="left"
                />
              </div>
              <AppleSwitch
                checked={Boolean(config.policy.silentOnGuard)}
                onChange={() =>
                  void onUpdateConfig({
                    ...config,
                    policy: { ...config.policy, silentOnGuard: !config.policy.silentOnGuard },
                  })
                }
              />
            </div>
            <div className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">
              Windows 可从任务栏右下角 ^ 托盘将 CleanKeeper 图标拖到任务栏常驻显示，右键直接查看状态与修改熔断设置；macOS 自动常驻右上角菜单栏
            </div>
          </div>

          <div className="px-5 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-medium text-neutral-900 dark:text-white">
                    离线断网锁管理
                  </span>
                  <InfoTip
                    text="在「总览 → 受保护应用」为高危软件点亮锁图标后，就算未开启 CleanKeeper，系统防火墙也会禁止该软件直接联网；卸载软件或点击右侧按钮可一键清除全部规则"
                    align="left"
                  />
                </div>
                <div className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                  {lockedApps.length > 0
                    ? `当前已加锁 ${lockedApps.length} 个应用：${lockedApps.map((a) => a.name).join('、')}`
                    : '暂未锁定应用（可在「总览 → 受保护应用」为 Claude、Orca 等高危应用单独点亮小锁）'}
                </div>
              </div>
              <button
                type="button"
                disabled={unlockingLocks}
                onClick={() => void handleUnlockAllLocks()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:border-[#34C759]/50 hover:text-[#1f8b3c] disabled:opacity-60 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200"
              >
                <Unlock className="h-3.5 w-3.5" />
                <span>{unlockingLocks ? '解锁中...' : '一键解除全部离线锁'}</span>
              </button>
            </div>
            {lockNotice && (
              <div className="mt-2.5 rounded-lg bg-[#34C759]/10 px-3 py-2 text-xs font-medium text-[#1f8b3c] dark:text-[#30D158]">
                {lockNotice}
              </div>
            )}
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-2.5 px-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          进阶开关
        </h2>
        <div className="divide-y divide-[#ECECF0] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-[#FBFBFD] dark:divide-[#2C2C2E] dark:border-[#2C2C2E] dark:bg-[#242426]">
          <div className="flex items-center justify-between px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">
                监听网卡与路由变化
              </span>
              <InfoTip text="VPN 掉线或 Wi-Fi/网线切换时毫秒级响应并熔断" align="left" />
            </div>
            <AppleSwitch
              checked={config.policy.watchInterfaceChanges}
              onChange={() =>
                void onUpdateConfig({
                  ...config,
                  policy: {
                    ...config.policy,
                    watchInterfaceChanges: !config.policy.watchInterfaceChanges,
                  },
                })
              }
            />
          </div>

          <div className="px-5 py-3.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-medium text-neutral-900 dark:text-white">
                  要求双出口一致
                </span>
                <InfoTip
                  text="默认关闭以同时兼容规则分流与全局代理；开启后将要求常规出口与海外出口完全一致"
                  align="left"
                />
              </div>
              <AppleSwitch
                checked={Boolean(config.policy.requireConsistentExit)}
                onChange={() =>
                  void onUpdateConfig({
                    ...config,
                    policy: {
                      ...config.policy,
                      requireConsistentExit: !config.policy.requireConsistentExit,
                    },
                  })
                }
              />
            </div>
            <div className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              默认关闭（同时兼容规则分流与全局代理）；若只允许全局代理可手动开启
            </div>
          </div>

          <div className="flex items-center justify-between px-5 py-3.5">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-neutral-900 dark:text-white">
                熔断时自动阻断
              </span>
              <InfoTip text="关闭后仅弹窗提醒，不执行断网或终止进程" align="left" />
            </div>
            <AppleSwitch
              checked={config.policy.killOnTrip}
              onChange={() =>
                void onUpdateConfig({
                  ...config,
                  policy: { ...config.policy, killOnTrip: !config.policy.killOnTrip },
                })
              }
            />
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-2.5 px-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          帮助与反馈
        </h2>
        <div className="overflow-hidden rounded-2xl border border-[#E8E8ED] bg-[#FBFBFD] dark:border-[#2C2C2E] dark:bg-[#242426]">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
            <div>
              <div className="text-sm font-medium text-neutral-900 dark:text-white">
                问题反馈与建议
              </div>
              <div className="mt-0.5 text-xs text-neutral-400">
                反馈 Bug、功能建议或节点兼容问题，支持一键附带脱敏诊断摘要
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenFeedback}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-3.5 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200 dark:hover:bg-[#3A3A3C]"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 text-[#4285F4]" />
              <span>提交反馈</span>
            </button>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-2.5 px-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
          版本与更新
        </h2>
        <div className="overflow-hidden rounded-2xl border border-[#E8E8ED] bg-[#FBFBFD] dark:border-[#2C2C2E] dark:bg-[#242426]">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="flex items-center gap-3">
              <CleanKeeperLogo size={36} />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-neutral-900 dark:text-white">
                    CleanKeeper
                  </span>
                  <span className="rounded-md bg-neutral-200/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-neutral-600 dark:bg-neutral-700 dark:text-neutral-200">
                    v{appMeta?.version || '1.0.0'}
                  </span>
                  <span className="rounded-md bg-[#34C759]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[#1f8b3c] dark:text-[#30D158]">
                    MIT 开源
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-neutral-400">
                  {appMeta?.repoUrl
                    ? '通过 GitHub Releases 检测官方新版本'
                    : '发布至 GitHub 后将自动接入官方更新通道'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {appMeta?.repoUrl && (
                <button
                  type="button"
                  onClick={() => void window.cleanKeeper.openExternal(appMeta.repoUrl)}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E2E2E7] bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200"
                >
                  <span>GitHub</span>
                  <ExternalLink className="h-3 w-3" />
                </button>
              )}

              <button
                type="button"
                disabled={checkingUpdate}
                onClick={() => void handleCheckUpdate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#4285F4] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#3374e0] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                <span>{checkingUpdate ? '检查中...' : '检查更新'}</span>
              </button>
            </div>
          </div>

          {updateResult && (
            <div className="border-t border-[#ECECF0] bg-white px-5 py-3.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  {updateResult.status === 'up_to_date' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34C759]" />
                  ) : updateResult.status === 'update_available' ? (
                    <ArrowUpCircle className="h-4 w-4 shrink-0 text-[#4285F4]" />
                  ) : updateResult.status === 'error' ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-[#FF3B30]" />
                  ) : (
                    <Info className="h-4 w-4 shrink-0 text-[#4285F4]" />
                  )}
                  <span className="font-medium text-neutral-700 dark:text-neutral-200">
                    {updateResult.message}
                  </span>
                  <span className="text-[11px] text-neutral-400">({updateResult.checkedAt})</span>
                </div>

                {updateResult.status === 'update_available' && updateResult.downloadUrl && (
                  <button
                    type="button"
                    onClick={() => void window.cleanKeeper.openExternal(updateResult.downloadUrl!)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#34C759] px-3 py-1 text-xs font-medium text-white hover:bg-[#2fb851]"
                  >
                    <span>前往下载</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                )}
              </div>

              {updateResult.releaseNotes && (
                <div className="mt-2.5 whitespace-pre-wrap rounded-lg bg-[#F5F5F7] p-3 text-xs leading-relaxed text-neutral-600 dark:bg-[#242426] dark:text-neutral-300">
                  {updateResult.releaseNotes}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
