import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Lock,
  Play,
  Radio,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { CleanKeeperLogo } from './BrandLogo';
import { CommunityQrCode } from './Primitives';
import { RemoteAppConfig } from '../types';

interface Props {
  onClose: () => void;
  initialView?: 'intro' | 'guide' | 'qr';
  remoteConfig?: RemoteAppConfig | null;
}

const TOTAL_SECONDS = 10;

const QUICK_STEPS = [
  {
    num: '1',
    title: '先开代理再看体检',
    desc: '确认总览出口为海外、DNS/IPv6 正常，建议点「锁定 IP」防漂移',
    badgeClass: 'bg-[#34C759]/15 text-[#1f8b3c] dark:text-[#30D158]',
  },
  {
    num: '2',
    title: '勾选软件并点 🔒 离线锁',
    desc: '高危 AI 软件点亮小锁，未过体检绝不联网；国内常用放「免熔断」',
    badgeClass: 'bg-[#FF9500]/15 text-[#b86200] dark:text-[#FFB340]',
  },
  {
    num: '3',
    title: '点「启动守护」或 ▶ 安全启动',
    desc: '异常瞬间仅断应用网不关窗口，托盘右键可随时查看状态与改设置',
    badgeClass: 'bg-[#4285F4]/15 text-[#2563EB] dark:text-[#60A5FA]',
  },
];

const GUIDE_SECTIONS = [
  {
    icon: ShieldCheck,
    iconBg: 'bg-[#34C759]/12 text-[#1f8b3c] dark:text-[#30D158]',
    title: '第一步 · 确认代理模式与出口纯净',
    body: '先开启你的代理软件（推荐开启 TUN 虚拟网卡模式），打开 CleanKeeper「总览」确认出口位于非禁区、DNS 与 IPv6 均安全。默认「规则模式」已自动锚定海外出口并放行国内应用直连，也可按需一键切换「全局模式」或「直连模式」。点右上角「锁定 IP」后，节点一旦漂移立刻熔断。',
  },
  {
    icon: Lock,
    iconBg: 'bg-[#FF9500]/14 text-[#b86200] dark:text-[#FFB340]',
    title: '第二步 · 防封守护、免熔断与 🔒 离线锁',
    body: '在「受保护应用」勾选 Claude、Orca 等海外 AI 软件（支持点「+ 添加应用」搜索本机软件）；微信、飞书等放入「免熔断」永不误关。对高危应用点亮 🔒 离线锁后，就算刚开机忘了开代理或关闭 CleanKeeper，系统防火墙也会禁止它发出一字节直连流量。',
  },
  {
    icon: Play,
    iconBg: 'bg-[#4285F4]/12 text-[#2563EB] dark:text-[#60A5FA]',
    title: '第三步 · 推荐用 ▶ 安全启动防冷启动泄露',
    body: '日常打开高危软件时，直接点击该应用右侧的 ▶ 安全启动：CleanKeeper 会先执行实时环境体检，全部通过后再自动放行离线锁、开启守护并拉起软件；环境异常则直接拦截并告知原因。',
  },
  {
    icon: Radio,
    iconBg: 'bg-[#AF52DE]/12 text-[#8944AB] dark:text-[#BF5AF2]',
    title: '第四步 · 托盘常驻、熔断恢复与防卡死退路',
    body: '默认熔断为「仅断应用网」，只断网不关软件窗口；恢复代理后点「解除熔断」核验通过即复网（也可强制解除）。已默认开启开机自启、自动守护与静默后台，可在「软件设置」按需调整；Windows 可将右下角 ^ 里的图标拖出常驻任务栏，右键直接看状态、改设置或「一键解除全部离线锁」。',
  },
];

export default function WelcomeModal({ onClose, initialView = 'intro', remoteConfig }: Props) {
  const [view, setView] = useState<'intro' | 'guide' | 'qr'>(initialView);
  const [secondsLeft, setSecondsLeft] = useState(TOTAL_SECONDS);
  const [paused, setPaused] = useState(initialView !== 'intro');
  const countdownEnabled = initialView === 'intro';

  useEffect(() => {
    if (!countdownEnabled || view !== 'intro' || paused) return;
    if (secondsLeft <= 0) {
      onClose();
      return;
    }
    const timer = setTimeout(() => {
      setSecondsLeft((s) => s - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft, view, paused, onClose, countdownEnabled]);

  const progressPct = Math.max(0, Math.min(100, (secondsLeft / TOTAL_SECONDS) * 100));

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[3px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => {
          if (countdownEnabled && view === 'intro') setPaused(false);
        }}
        className="relative w-full max-w-[510px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
      >
        {countdownEnabled && view === 'intro' && (
          <div className="h-[3px] w-full bg-neutral-100 dark:bg-[#2C2C2E]">
            <div
              style={{ width: `${progressPct}%` }}
              className="h-full bg-[#34C759] transition-[width] duration-1000 ease-linear"
            />
          </div>
        )}

        {view === 'intro' ? (
          <div className="p-6">
            <div className="mb-4 flex items-start justify-between">
              <div className="flex items-center gap-3">
                <CleanKeeperLogo size={38} />
                <div>
                  <h3 className="text-[16px] font-semibold tracking-tight text-neutral-900 dark:text-white">
                    欢迎使用 CleanKeeper
                  </h3>
                  <span className="mt-0.5 inline-flex items-center rounded-md bg-[#34C759]/12 px-2 py-0.5 text-[11px] font-medium text-[#1f8b3c] dark:text-[#30D158]">
                    全部开源 · 永久免费
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md p-1 text-neutral-400 transition-colors hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-300">
              CleanKeeper 坚持开源精神，完全免费开放给每一位伙伴，希望能帮你省去网络排查与防封的琐碎困扰，也由衷希望更多国内的小伙伴能用好这一代 AI 工具，做出属于自己的一份事业。
            </p>

            {remoteConfig?.announcementEnabled && remoteConfig.announcementBody && (
              <div className="mt-3 rounded-xl border border-[#4285F4]/25 bg-[#4285F4]/[0.07] px-3.5 py-2.5 text-xs leading-relaxed text-[#1d5fd1] dark:text-[#60A5FA]">
                {remoteConfig.announcementTitle && (
                  <div className="mb-0.5 font-semibold">{remoteConfig.announcementTitle}</div>
                )}
                <div>{remoteConfig.announcementBody}</div>
              </div>
            )}

            <div className="mt-4 rounded-xl border border-[#ECECF0] bg-[#F7F8FA] p-3.5 dark:border-[#2C2C2E] dark:bg-[#1C1C1E]">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">
                  30 秒快速上手
                </span>
                <button
                  type="button"
                  onClick={() => setView('guide')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4285F4] hover:underline dark:text-[#60A5FA]"
                >
                  <span>查看详细教程</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
              <div className="space-y-2">
                {QUICK_STEPS.map((step) => (
                  <div key={step.num} className="flex items-start gap-2.5">
                    <span
                      className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold ${step.badgeClass}`}
                    >
                      {step.num}
                    </span>
                    <div className="min-w-0 text-xs leading-snug">
                      <span className="font-semibold text-neutral-800 dark:text-neutral-100">
                        {step.title}：
                      </span>
                      <span className="text-neutral-500 dark:text-neutral-400">{step.desc}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setView('qr')}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#4285F4]/10 px-3.5 py-2.5 text-[12.5px] font-medium text-[#2563EB] transition-colors hover:bg-[#4285F4] hover:text-white dark:bg-[#0A84FF]/15 dark:text-[#60A5FA] dark:hover:bg-[#0A84FF] dark:hover:text-white"
              >
                <Users className="h-3.5 w-3.5" />
                <span>加入 AI 交流社群</span>
              </button>

              <button
                type="button"
                onClick={() => setView('guide')}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#E2E2E7] bg-white px-3.5 py-2.5 text-[12.5px] font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#2C2C2E] dark:text-neutral-200 dark:hover:bg-[#3A3A3C]"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>详细教程</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="inline-flex shrink-0 items-center justify-center rounded-xl bg-[#34C759] px-4 py-2.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#2fb851]"
              >
                <span>进入软件</span>
                <span className="ml-1.5 font-mono text-[11px] opacity-85">
                  {paused ? '已暂停' : `${secondsLeft}s`}
                </span>
              </button>
            </div>
          </div>
        ) : view === 'guide' ? (
          <div className="flex max-h-[82vh] flex-col">
            <div className="flex items-center justify-between border-b border-[#ECECF0] px-5 py-3.5 dark:border-[#2C2C2E]">
              <div className="flex items-center gap-2">
                {countdownEnabled && (
                  <button
                    type="button"
                    onClick={() => setView('intro')}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>返回</span>
                  </button>
                )}
                <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                  CleanKeeper 使用教程
                </h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md p-1 text-neutral-400 transition-colors hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {GUIDE_SECTIONS.map((sec) => {
                const Icon = sec.icon;
                return (
                  <div
                    key={sec.title}
                    className="rounded-xl border border-[#ECECF0] bg-[#FAFBFD] p-3.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]"
                  >
                    <div className="mb-1.5 flex items-center gap-2">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${sec.iconBg}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[13px] font-semibold text-neutral-900 dark:text-white">
                        {sec.title}
                      </span>
                    </div>
                    <p className="pl-8 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {sec.body}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#ECECF0] bg-[#FAFBFD] px-5 py-3.5 dark:border-[#2C2C2E] dark:bg-[#1E1E20]">
              <button
                type="button"
                onClick={() => setView('qr')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
              >
                <Users className="h-3.5 w-3.5" />
                <span>有疑问？进 AI 交流社群聊聊</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#34C759] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2fb851]"
              >
                看懂了，开始使用
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6">
            <div className="mb-4 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setView(countdownEnabled ? 'intro' : 'guide')}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>返回</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md p-1 text-neutral-400 transition-colors hover:text-neutral-800 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 text-center">
              <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
                {remoteConfig?.communityTitle || '高质量 AI 资源交流社群'}
              </h3>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                {remoteConfig?.communitySlogan || '一起迈向无限可能的 AI 时代'}
              </p>
            </div>

            <div className="flex flex-col items-center gap-3">
              <CommunityQrCode size={220} srcUrl={remoteConfig?.communityQrUrl || undefined} />
              <span className="text-[11px] text-neutral-400">
                微信扫码添加好友，备注 CleanKeeper 即可交流入群
              </span>
            </div>

            <div className="mt-5">
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl bg-[#34C759] py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-[#2fb851]"
              >
                开始使用 CleanKeeper
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
