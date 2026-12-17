import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileJson2,
  MessageSquare,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { MetroBlueprintSnapshot } from '../types/metro';
import { serializeBlueprintToJson } from '../utils/blueprintShare';
import {
  appendFeedbackEntry,
  deleteFeedbackEntry,
  FEEDBACK_CATEGORY_LABELS,
  type FeedbackCategory,
  type FeedbackEntry,
  formatFeedbackCopyReport,
  getDefaultFeedbackWebhookUrl,
  loadFeedbackEntries,
  saveFeedbackEntries,
  submitFeedbackWebhook,
} from '../utils/feedbackStorage';

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  cityLabel: string;
  exportSnapshot: () => MetroBlueprintSnapshot;
}

const CATEGORY_TABS: FeedbackCategory[] = ['suggestion', 'bug', 'blueprint'];

function formatShortTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  open,
  onClose,
  cityLabel,
  exportSnapshot,
}) => {
  const [category, setCategory] = useState<FeedbackCategory>('suggestion');
  const [nickname, setNickname] = useState('');
  const [content, setContent] = useState('');
  const [blueprintCode, setBlueprintCode] = useState('');
  const [webhookExpanded, setWebhookExpanded] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState(() =>
    getDefaultFeedbackWebhookUrl()
  );
  const [submitting, setSubmitting] = useState(false);
  const [entries, setEntries] = useState<FeedbackEntry[]>(() =>
    loadFeedbackEntries()
  );
  const [lastSubmitted, setLastSubmitted] = useState<FeedbackEntry | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    kind: 'ok' | 'info' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setEntries(loadFeedbackEntries());
    setStatusBanner(null);
    setCopiedId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const handleAttachCurrentBlueprint = () => {
    const compact = serializeBlueprintToJson(exportSnapshot(), false);
    setBlueprintCode(compact);
    setStatusBanner({
      kind: 'ok',
      text: '已自动填入当前路网 JSON 蓝图代码。',
    });
  };

  const handleCopyReport = async (entry: FeedbackEntry) => {
    const report = formatFeedbackCopyReport(entry);
    try {
      await navigator.clipboard.writeText(report);
      setCopiedId(entry.id);
      setStatusBanner({
        kind: 'ok',
        text: '留言报告已复制到剪贴板，可直接粘贴发送给作者或分享至社群。',
      });
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setStatusBanner({
        kind: 'error',
        text: '当前环境受剪贴板权限限制，请手动展开复制内容。',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmedContent = content.trim();
    const trimmedBlueprint = blueprintCode.trim();

    if (!trimmedContent && !(category === 'blueprint' && trimmedBlueprint)) {
      setStatusBanner({
        kind: 'error',
        text: '请填写留言内容，或在蓝图分享模式下填入蓝图代码。',
      });
      return;
    }

    setSubmitting(true);
    try {
      const baseEntry: FeedbackEntry = {
        id: `fb-${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        category,
        nickname: nickname.trim() || '匿名规划师',
        content:
          trimmedContent ||
          `分享 ${cityLabel} 轨道交通蓝图方案（共 ${exportSnapshot().lines.length} 条线路）。`,
        ...(category === 'blueprint' && trimmedBlueprint
          ? { blueprintCode: trimmedBlueprint }
          : {}),
        cityLabel,
        createdAt: Date.now(),
        deliveryStatus: 'local-only',
      };

      const webhookResult = await submitFeedbackWebhook(baseEntry, webhookUrl);
      const finalEntry: FeedbackEntry = {
        ...baseEntry,
        deliveryStatus: webhookResult.sent
          ? 'webhook-sent'
          : webhookUrl.trim()
          ? 'webhook-fallback'
          : 'local-only',
      };

      const nextList = appendFeedbackEntry(finalEntry);
      setEntries(nextList);
      setLastSubmitted(finalEntry);
      setContent('');
      if (category === 'blueprint') {
        setBlueprintCode('');
      }

      if (webhookResult.sent) {
        setStatusBanner({
          kind: 'ok',
          text: '已成功推送至配置接口，并同步保存至本地留言板。',
        });
      } else {
        setStatusBanner({
          kind: 'info',
          text:
            webhookResult.reason ??
            '已保存至本地留言板，点击「一键复制留言报告」即可发送给作者。',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (id: string) => {
    const next = deleteFeedbackEntry(id);
    setEntries(next);
    if (lastSubmitted?.id === id) setLastSubmitted(null);
  };

  const handleClearAll = () => {
    saveFeedbackEntries([]);
    setEntries([]);
    setLastSubmitted(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="玩家留言箱与蓝图意见箱"
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white/96 text-slate-900 shadow-2xl backdrop-blur-md">
        {/* 头部 */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquare className="h-4 w-4 text-emerald-600 shrink-0" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 truncate">
              玩家留言箱（意见反馈 &amp; 蓝图分享）
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭留言箱"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {statusBanner && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2 text-xs ${
              statusBanner.kind === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : statusBanner.kind === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-sky-200 bg-sky-50 text-sky-900'
            }`}
          >
            <span>{statusBanner.text}</span>
            {lastSubmitted && (
              <button
                type="button"
                onClick={() => void handleCopyReport(lastSubmitted)}
                className="inline-flex h-7 items-center gap-1 rounded border border-sky-300 bg-white px-2.5 text-[11px] font-semibold text-sky-700 transition-colors hover:bg-sky-50 whitespace-nowrap cursor-pointer"
              >
                {copiedId === lastSubmitted.id ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedId === lastSubmitted.id ? '已复制报告' : '一键复制留言报告'}
              </button>
            )}
          </div>
        )}

        {/* 主体双栏 */}
        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto px-5 py-4 md:grid-cols-12">
          {/* 左：提交表单 */}
          <form onSubmit={handleSubmit} className="space-y-3.5 md:col-span-6">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-500">
                留言类型
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-md border border-slate-200/80 bg-slate-100 p-1">
                {CATEGORY_TABS.map((tab) => {
                  const active = category === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setCategory(tab)}
                      className={`h-7 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {FEEDBACK_CATEGORY_LABELS[tab]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="feedback-nickname"
                className="mb-1.5 block text-xs font-medium text-slate-500"
              >
                玩家昵称（选填）
              </label>
              <input
                id="feedback-nickname"
                type="text"
                maxLength={24}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="例如：申城线网规划师"
                className="h-8 w-full rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="feedback-content"
                className="mb-1.5 block text-xs font-medium text-slate-500"
              >
                意见描述 / 蓝图简介
              </label>
              <textarea
                id="feedback-content"
                rows={4}
                maxLength={1000}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={
                  category === 'bug'
                    ? '请描述触发 Bug 的操作步骤、当前城市或线路状况…'
                    : category === 'blueprint'
                    ? '介绍一下你的城市线网亮点（例如：双环放射+快慢车通勤架构）…'
                    : '欢迎提出新功能建议、真实城市参数优化或游玩手感反馈…'
                }
                className="w-full resize-none rounded-md border border-slate-300 bg-white p-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
              />
            </div>

            {category === 'blueprint' && (
              <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50/80 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-600">
                    附带蓝图 JSON 代码
                  </span>
                  <button
                    type="button"
                    onClick={handleAttachCurrentBlueprint}
                    className="inline-flex items-center gap-1 rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-50 cursor-pointer whitespace-nowrap"
                  >
                    <FileJson2 className="h-3 w-3" />
                    填入当前路网代码
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={blueprintCode}
                  onChange={(e) => setBlueprintCode(e.target.value)}
                  placeholder="点击右上方「填入当前路网代码」，或粘贴你想分享的蓝图 JSON…"
                  className="font-mono-tabular w-full resize-none rounded border border-slate-200 bg-white p-2 text-[10px] leading-relaxed text-slate-700 focus:border-sky-500 focus:outline-none"
                />
              </div>
            )}

            <div className="rounded-md border border-slate-200/80 bg-slate-50/70 px-3 py-2">
              <button
                type="button"
                onClick={() => setWebhookExpanded((v) => !v)}
                className="flex w-full items-center justify-between text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <span>可选：外部 Webhook / API 提交接口（直连推送）</span>
                {webhookExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
              {webhookExpanded && (
                <div className="mt-2 space-y-1.5">
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://example.com/api/metroforge-feedback（留空则纯本地存储）"
                    className="font-mono-tabular h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
                  />
                  <p className="text-[10px] leading-relaxed text-slate-500">
                    国内无外部接口或网络受限时将静默保存至本地留言板，绝不阻塞或报错。
                  </p>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? '正在保存…' : '提交并保存至留言板'}
            </button>
          </form>

          {/* 右：本地留言记录清单 */}
          <section className="flex flex-col space-y-2.5 md:col-span-6">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                本地留言记录（{entries.length}）
              </span>
              {entries.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  清空本地记录
                </button>
              )}
            </div>

            {entries.length === 0 ? (
              <div className="flex flex-1 min-h-[240px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
                <p>暂无本地留言记录</p>
                <p className="mt-1 text-[11px] text-slate-400">
                  提交后可随时点击「一键复制留言报告」发给作者，或跨标签页留存蓝图心得。
                </p>
              </div>
            ) : (
              <div className="max-h-[420px] flex-1 space-y-2.5 overflow-y-auto pr-1">
                {entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium shrink-0 ${
                            entry.category === 'bug'
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : entry.category === 'blueprint'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-sky-200 bg-sky-50 text-sky-700'
                          }`}
                        >
                          {FEEDBACK_CATEGORY_LABELS[entry.category]}
                        </span>
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          {entry.nickname}
                        </span>
                        {entry.cityLabel && (
                          <span className="text-[10px] text-slate-500 shrink-0">
                            · {entry.cityLabel}
                          </span>
                        )}
                      </div>
                      <span className="font-mono-tabular text-[10px] text-slate-400 shrink-0">
                        {formatShortTime(entry.createdAt)}
                      </span>
                    </div>

                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700 break-words">
                      {entry.content}
                    </p>

                    {entry.blueprintCode && (
                      <div className="font-mono-tabular rounded border border-slate-200 bg-white px-2 py-1 text-[10px] text-slate-500 truncate">
                        蓝图代码：{entry.blueprintCode}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                      <span className="text-[10px] text-slate-400">
                        {entry.deliveryStatus === 'webhook-sent'
                          ? '已推送至外部接口 + 本地已存'
                          : '已保存至本地留言板'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyReport(entry)}
                          className="inline-flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[10px] font-medium text-slate-700 hover:border-sky-300 hover:text-sky-700 cursor-pointer whitespace-nowrap"
                        >
                          {copiedId === entry.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedId === entry.id ? '已复制' : '一键复制报告'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(entry.id)}
                          aria-label="删除此留言"
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-rose-200 bg-white text-rose-500 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
