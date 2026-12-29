import React, { useEffect, useState } from 'react';
import { CheckCircle2, Users, X } from 'lucide-react';
import {
  AppMetaInfo,
  CleanKeeperConfig,
  FeedbackCategory,
  GuardStateSnapshot,
  UserSession,
} from '../types';
import { AppleSwitch } from './Primitives';

interface Props {
  config: CleanKeeperConfig;
  state: GuardStateSnapshot;
  session: UserSession;
  onClose: () => void;
  onOpenCommunity?: () => void;
}

const CATEGORIES: Array<{ id: FeedbackCategory; label: string }> = [
  { id: 'bug', label: 'Bug 反馈' },
  { id: 'feature', label: '功能建议' },
  { id: 'compat', label: '节点兼容' },
];

function formatPlatformName(platform?: string): string {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return platform || 'Desktop';
}

export default function FeedbackModal({
  config,
  state,
  session,
  onClose,
  onOpenCommunity,
}: Props) {
  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [content, setContent] = useState('');
  const [contact, setContact] = useState(session.email || '');
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [appMeta, setAppMeta] = useState<AppMetaInfo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{ id?: string; message: string } | null>(null);

  useEffect(() => {
    void window.cleanKeeper.getAppMeta().then(setAppMeta);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  const trimmedLen = content.trim().length;
  const canSubmit = !submitting && trimmedLen >= 5 && trimmedLen <= 2000;

  const platformLabel = formatPlatformName(appMeta?.platform || state.platform);
  const versionLabel = `v${appMeta?.version || '1.0.0'}`;
  const modeLabel = config.policy.mode === 'strict' ? '严格模式' : '轻量模式';
  const proxyModeLabel =
    config.policy.proxyMode === 'global'
      ? '全局代理'
      : config.policy.proxyMode === 'direct'
      ? '直连模式'
      : '规则分流';
  const scoreLabel =
    typeof state.lastReport?.purityScore === 'number'
      ? `评分 ${state.lastReport.purityScore}`
      : '未体检';
  const diagPreview = `${platformLabel} · ${versionLabel} · ${proxyModeLabel} · ${modeLabel} · ${scoreLabel}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmed = content.trim();
    if (trimmed.length < 5) {
      setError('请至少输入 5 个字，方便我们定位问题或理解建议');
      return;
    }
    if (trimmed.length > 2000) {
      setError('反馈内容请控制在 2000 字以内');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await window.cleanKeeper.submitFeedback({
        category,
        content: trimmed,
        contact: contact.trim(),
        includeDiagnostics,
      });
      if (!res.ok) {
        setError(res.error || '提交失败，请稍后重试');
        return;
      }
      setSubmitted({
        id: res.id,
        message: res.message || '感谢反馈，我们已收到并将尽快跟进',
      });
    } catch {
      setError('提交失败，请检查网络连接后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={() => {
        if (!submitting) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] overflow-hidden rounded-2xl border border-[#E8E8ED] bg-white shadow-2xl dark:border-[#3A3A3C] dark:bg-[#242426]"
      >
        <div className="flex items-center justify-between border-b border-[#ECECF0] px-6 py-4 dark:border-[#2C2C2E]">
          <div>
            <h3 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
              问题反馈与建议
            </h3>
            <p className="mt-0.5 text-[11px] text-neutral-400">
              直达开发团队，帮助持续打磨 CleanKeeper
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-md p-1 text-neutral-400 hover:text-neutral-800 disabled:opacity-40 dark:hover:text-neutral-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {submitted ? (
          <div className="flex flex-col items-center px-6 py-9 text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#34C759]/14 text-[#34C759]">
              <CheckCircle2 className="h-6 w-6" />
            </span>
            <h4 className="text-[15px] font-semibold text-neutral-900 dark:text-white">
              反馈已收到
            </h4>
            <p className="mt-1.5 max-w-[300px] text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
              {submitted.message}
            </p>
            {submitted.id && (
              <div className="mt-3 rounded-lg bg-[#F5F5F7] px-2.5 py-1 font-mono text-[11px] text-neutral-400 dark:bg-[#1C1C1E]">
                编号：{submitted.id.slice(0, 8)}
              </div>
            )}
            <div className="mt-6 flex items-center gap-2.5">
              {onOpenCommunity && (
                <button
                  type="button"
                  onClick={onOpenCommunity}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#4285F4]/30 bg-[#4285F4]/10 px-4 py-2 text-xs font-medium text-[#2563EB] transition-colors hover:bg-[#4285F4]/18 dark:text-[#60A5FA]"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>加入 AI 交流社群</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#34C759] px-7 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2fb851]"
              >
                完成
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 px-6 py-5">
            <div>
              <div className="grid grid-cols-3 rounded-xl bg-neutral-200/70 p-0.5 dark:bg-[#161618]">
                {CATEGORIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={submitting}
                    onClick={() => setCategory(item.id)}
                    className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                      category === item.id
                        ? 'bg-white text-neutral-900 shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                        : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  详细描述
                </label>
                <span
                  className={`font-mono text-[11px] ${
                    trimmedLen > 2000
                      ? 'text-[#FF3B30]'
                      : trimmedLen >= 5
                      ? 'text-neutral-400'
                      : 'text-neutral-400'
                  }`}
                >
                  {trimmedLen} / 2000
                </span>
              </div>
              <textarea
                rows={4}
                maxLength={2000}
                disabled={submitting}
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={
                  category === 'bug'
                    ? '请描述遇到的问题、触发操作或报错表现（至少 5 字）...'
                    : category === 'feature'
                    ? '请描述希望新增或改进的功能场景（至少 5 字）...'
                    : '请描述代理工具类型、节点形态或误报/兼容情况（至少 5 字）...'
                }
                className="w-full resize-none rounded-xl border border-[#E2E2E7] bg-[#FBFBFD] px-3.5 py-2.5 text-[13px] leading-relaxed text-neutral-900 placeholder:text-neutral-400 focus:border-[#4285F4] focus:bg-white focus:outline-none disabled:opacity-60 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-white dark:focus:bg-[#1C1C1E]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                联系方式（可选）
              </label>
              <input
                type="text"
                maxLength={160}
                disabled={submitting}
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="邮箱或微信号，方便后续跟进回复"
                className="w-full rounded-xl border border-[#E2E2E7] bg-[#FBFBFD] px-3.5 py-2 text-[13px] text-neutral-900 placeholder:text-neutral-400 focus:border-[#4285F4] focus:bg-white focus:outline-none disabled:opacity-60 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-white dark:focus:bg-[#1C1C1E]"
              />
            </div>

            <div className="rounded-xl border border-[#ECECF0] bg-[#FBFBFD] px-3.5 py-3 dark:border-[#2C2C2E] dark:bg-[#1C1C1E]">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-neutral-700 dark:text-neutral-200">
                  附带匿名网络与防线诊断摘要（不含真实 IP 与隐私信息）
                </span>
                <AppleSwitch
                  checked={includeDiagnostics}
                  onChange={() => {
                    if (!submitting) setIncludeDiagnostics((v) => !v);
                  }}
                />
              </div>
              {includeDiagnostics && (
                <div className="mt-2 inline-flex max-w-full items-center rounded-md bg-neutral-200/60 px-2 py-0.5 text-[11px] text-neutral-500 dark:bg-white/[0.06] dark:text-neutral-400">
                  <span className="truncate">{diagPreview}</span>
                </div>
              )}
            </div>

            {error && (
              <div className="rounded-xl bg-[#FF3B30]/10 px-3.5 py-2.5 text-xs font-medium text-[#d72b22] dark:text-[#FF6961]">
                {error}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {onOpenCommunity ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onOpenCommunity}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4285F4] transition-colors hover:underline disabled:opacity-50 dark:text-[#60A5FA]"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>进交流社群讨论</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="rounded-xl border border-[#E2E2E7] bg-white px-4 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50 dark:border-[#3A3A3C] dark:bg-[#1C1C1E] dark:text-neutral-200 dark:hover:bg-[#2C2C2E]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="rounded-xl bg-[#4285F4] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#3374e0] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? '提交中...' : '提交反馈'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
