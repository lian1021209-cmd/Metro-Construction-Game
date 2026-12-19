import React, { Component, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FileJson2,
  FolderInput,
  MessageSquare,
  RefreshCw,
  Send,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type { MetroBlueprintSnapshot } from '../types/metro';
import { serializeBlueprintToJson } from '../utils/blueprintShare';
import {
  appendLocalPendingFeedbackEntry,
  copyTextSafely,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_LIMITS,
  type FeedbackCategory,
  type FeedbackEntry,
  fetchCloudFeedbackMessages,
  formatFeedbackCopyText,
  generateFeedbackId,
  loadLocalPendingFeedbackEntries,
  postCloudFeedbackMessage,
  removeLocalPendingFeedbackEntry,
  resolveFeedbackApiBase,
  saveLocalPendingFeedbackEntries,
  subscribeFirestoreFeedbackMessages,
} from '../utils/feedbackStorage';

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  cityLabel: string;
  exportSnapshot: () => MetroBlueprintSnapshot;
  onImportJson?: (rawText: string) => { ok: boolean; error?: string };
}

const CATEGORY_TABS: FeedbackCategory[] = ['suggestion', 'bug', 'blueprint'];

type CloudConnectionState = 'checking' | 'online' | 'offline';

function formatShortTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

class FeedbackErrorBoundary extends Component<
  { children: React.ReactNode; onClose: () => void },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; onClose: () => void }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('FeedbackModal render error:', error.message);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-slate-200/90 bg-white/95 p-5 text-slate-900 shadow-2xl backdrop-blur-md">
            <h2 className="text-sm font-semibold">留言箱載入發生異常</h2>
            <p className="text-xs leading-relaxed text-slate-600">
              請重新開啟留言箱或稍後再試；您的城市路線進度不會受到影響。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false })}
                className="h-8 cursor-pointer rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                重試
              </button>
              <button
                type="button"
                onClick={this.props.onClose}
                className="h-8 cursor-pointer rounded-lg bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800"
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const FeedbackModalInner: React.FC<FeedbackModalProps> = ({
  open,
  onClose,
  cityLabel,
  exportSnapshot,
  onImportJson,
}) => {
  const [category, setCategory] = useState<FeedbackCategory>('suggestion');
  const [nickname, setNickname] = useState('');
  const [content, setContent] = useState('');
  const [blueprintCode, setBlueprintCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const [cloudEntries, setCloudEntries] = useState<FeedbackEntry[]>([]);
  const [localPendingEntries, setLocalPendingEntries] = useState<FeedbackEntry[]>(
    () => loadLocalPendingFeedbackEntries()
  );
  const [cloudStatus, setCloudStatus] = useState<CloudConnectionState>('checking');
  const [refreshing, setRefreshing] = useState(false);

  const [offlineFallbackPrompt, setOfflineFallbackPrompt] = useState<{
    entry: FeedbackEntry;
    reason: string;
  } | null>(null);
  const [copiedFeedbackKey, setCopiedFeedbackKey] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    kind: 'ok' | 'info' | 'error';
    text: string;
  } | null>(null);

  const reconcilePendingWithCloud = useCallback((cloudList: FeedbackEntry[]) => {
    const cloudIds = new Set(cloudList.map((item) => item.id));
    setLocalPendingEntries((prev) => {
      const filtered = prev.filter((item) => !cloudIds.has(item.id));
      if (filtered.length !== prev.length) {
        saveLocalPendingFeedbackEntries(filtered);
      }
      return filtered;
    });
  }, []);

  const refreshCloudMessages = useCallback(
    async (signal?: AbortSignal) => {
      setCloudStatus('checking');
      setRefreshing(true);
      const result = await fetchCloudFeedbackMessages(signal);
      if (signal?.aborted) return;

      setRefreshing(false);
      if (result.ok) {
        setCloudEntries(result.entries);
        setCloudStatus('online');
        reconcilePendingWithCloud(result.entries);
      } else {
        setCloudStatus('offline');
      }
    },
    [reconcilePendingWithCloud]
  );

  useEffect(() => {
    if (!open) return;
    setLocalPendingEntries(loadLocalPendingFeedbackEntries());
    setStatusNotice(null);
    setOfflineFallbackPrompt(null);
    setCopiedFeedbackKey(null);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);

    const hasCustomRestApi = Boolean(resolveFeedbackApiBase());
    if (hasCustomRestApi) {
      const controller = new AbortController();
      void refreshCloudMessages(controller.signal);
      return () => {
        controller.abort();
        window.removeEventListener('keydown', onKey);
      };
    }

    // 預設使用內建 Firebase Firestore 即時雲端同步（含 5 秒逾時自動降級）
    setCloudStatus('checking');
    setRefreshing(true);
    const unsubscribe = subscribeFirestoreFeedbackMessages({
      onSynced: (entries, fromServer) => {
        setCloudEntries(entries);
        if (fromServer) {
          setCloudStatus('online');
          setRefreshing(false);
          reconcilePendingWithCloud(entries);
        }
      },
      onOfflineFallback: () => {
        setCloudStatus('offline');
        setRefreshing(false);
      },
    });

    return () => {
      unsubscribe();
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, open, reconcilePendingWithCloud, refreshCloudMessages]);

  const entries = useMemo(() => {
    const cloudIds = new Set(cloudEntries.map((item) => item.id));
    const pendingOnly = localPendingEntries.filter(
      (item) => !cloudIds.has(item.id)
    );
    return [...pendingOnly, ...cloudEntries].sort(
      (a, b) => b.createdAt - a.createdAt
    );
  }, [cloudEntries, localPendingEntries]);

  if (!open) return null;

  const markCopied = (key: string) => {
    setCopiedFeedbackKey(key);
    window.setTimeout(() => {
      setCopiedFeedbackKey((curr) => (curr === key ? null : curr));
    }, 2200);
  };

  const handleAttachCurrentBlueprint = () => {
    const compact = serializeBlueprintToJson(exportSnapshot(), false);
    if (compact.length > FEEDBACK_LIMITS.blueprintMax) {
      setStatusNotice({
        kind: 'error',
        text: `目前路網藍圖長度（${compact.length} 字元）超過上限 ${FEEDBACK_LIMITS.blueprintMax} 字元，請精簡後再附帶。`,
      });
      return;
    }
    setBlueprintCode(compact);
    setStatusNotice({
      kind: 'ok',
      text: '已填入目前城市的路網藍圖代碼。',
    });
  };

  const handleCopyFullMessageText = async (
    entry: FeedbackEntry,
    keyOverride?: string
  ) => {
    const copyText = formatFeedbackCopyText(entry);
    const copied = await copyTextSafely(copyText);
    if (copied) {
      markCopied(keyOverride ?? `msg:${entry.id}`);
      setStatusNotice({
        kind: 'ok',
        text: '已複製完整留言文字，可直接貼至 QQ 群、微信或 B 站評論區給作者。',
      });
    } else {
      setStatusNotice({
        kind: 'error',
        text: '瀏覽器限制剪貼簿讀取，請手動選取留言內容複製。',
      });
    }
  };

  const handleCopyBlueprintCode = async (entry: FeedbackEntry) => {
    if (!entry.blueprintCode) return;
    const copied = await copyTextSafely(entry.blueprintCode);
    if (copied) {
      markCopied(`bp:${entry.id}`);
      setStatusNotice({
        kind: 'ok',
        text: '藍圖代碼已複製到剪貼簿，可在「藍圖導入」中直接貼上使用。',
      });
    } else {
      setStatusNotice({
        kind: 'error',
        text: '無法寫入剪貼簿，請確認瀏覽器權限設定。',
      });
    }
  };

  const handleImportSharedBlueprint = (entry: FeedbackEntry) => {
    if (!entry.blueprintCode || !onImportJson) return;
    const res = onImportJson(entry.blueprintCode);
    if (res.ok) {
      onClose();
    } else {
      setStatusNotice({
        kind: 'error',
        text: res.error || '藍圖代碼格式無法解析，請確認完整性。',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedContent = content.trim();
    const trimmedBlueprint = blueprintCode.trim();

    if (!trimmedContent && !(category === 'blueprint' && trimmedBlueprint)) {
      setStatusNotice({
        kind: 'error',
        text: '請填寫留言內容，或在藍圖分享模式下貼入藍圖代碼。',
      });
      return;
    }

    if (
      category === 'blueprint' &&
      trimmedBlueprint.length > FEEDBACK_LIMITS.blueprintMax
    ) {
      setStatusNotice({
        kind: 'error',
        text: `藍圖代碼超過 ${FEEDBACK_LIMITS.blueprintMax} 字元上限，請精簡後再送出。`,
      });
      return;
    }

    setSubmitting(true);
    setOfflineFallbackPrompt(null);

    try {
      const id = generateFeedbackId();
      const createdAt = Date.now();
      const resolvedNickname = (nickname.trim() || '匿名規劃師').slice(
        0,
        FEEDBACK_LIMITS.nicknameMax
      );
      const resolvedContent = (
        trimmedContent ||
        `分享 ${cityLabel} 軌道交通藍圖方案（共 ${exportSnapshot().lines.length} 條路線）。`
      ).slice(0, FEEDBACK_LIMITS.contentMax);
      const resolvedBlueprint =
        category === 'blueprint' && trimmedBlueprint ? trimmedBlueprint : '';
      const resolvedCity = cityLabel.slice(0, FEEDBACK_LIMITS.cityLabelMax);

      const postResult = await postCloudFeedbackMessage({
        id,
        category,
        nickname: resolvedNickname,
        content: resolvedContent,
        blueprintCode: resolvedBlueprint,
        cityLabel: resolvedCity,
        createdAt,
      });

      if (postResult.ok) {
        setCloudStatus('online');
        setContent('');
        if (category === 'blueprint') {
          setBlueprintCode('');
        }
        setStatusNotice({
          kind: 'ok',
          text: '留言已送出並同步至雲端留言板，所有玩家皆可即時查看。',
        });
        if (resolveFeedbackApiBase()) {
          await refreshCloudMessages();
        }
      } else {
        const pendingEntry: FeedbackEntry = {
          id,
          category,
          nickname: resolvedNickname,
          content: resolvedContent,
          ...(resolvedBlueprint ? { blueprintCode: resolvedBlueprint } : {}),
          ...(resolvedCity ? { cityLabel: resolvedCity } : {}),
          createdAt,
          deliveryStatus: 'local-pending',
          source: 'local',
        };
        const nextPending = appendLocalPendingFeedbackEntry(pendingEntry);
        setLocalPendingEntries(nextPending);
        setCloudStatus('offline');
        setContent('');
        if (category === 'blueprint') {
          setBlueprintCode('');
        }
        setOfflineFallbackPrompt({
          entry: pendingEntry,
          reason:
            postResult.reason ||
            '目前無法連線至雲端伺服器，留言已自動保存至本機待發清單。',
        });
        setStatusNotice({
          kind: 'info',
          text: '雲端連線逾時或網路受限，留言已保存在本機待發清單；您可一鍵複製留言文字發送給作者。',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryPending = async (entry: FeedbackEntry) => {
    if (retryingId) return;
    setRetryingId(entry.id);
    try {
      const res = await postCloudFeedbackMessage({
        id: entry.id,
        category: entry.category,
        nickname: entry.nickname,
        content: entry.content,
        blueprintCode: entry.blueprintCode,
        cityLabel: entry.cityLabel,
        createdAt: entry.createdAt,
      });
      if (res.ok) {
        const remaining = removeLocalPendingFeedbackEntry(entry.id);
        setLocalPendingEntries(remaining);
        setCloudStatus('online');
        setOfflineFallbackPrompt((prev) =>
          prev?.entry.id === entry.id ? null : prev
        );
        setStatusNotice({
          kind: 'ok',
          text: '待發留言已成功同步至雲端共享留言板！',
        });
        if (resolveFeedbackApiBase()) {
          await refreshCloudMessages();
        }
      } else {
        setCloudStatus('offline');
        setOfflineFallbackPrompt({
          entry,
          reason: res.reason || '雲端仍無法連線，留言持續保留於本機待發清單。',
        });
      }
    } finally {
      setRetryingId(null);
    }
  };

  const handleDeleteLocalPending = (entryId: string) => {
    const next = removeLocalPendingFeedbackEntry(entryId);
    setLocalPendingEntries(next);
    if (offlineFallbackPrompt?.entry.id === entryId) {
      setOfflineFallbackPrompt(null);
    }
  };

  const handleClearAllLocalPending = () => {
    saveLocalPendingFeedbackEntries([]);
    setLocalPendingEntries([]);
    setOfflineFallbackPrompt(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="MetroForge 玩家留言箱"
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/28 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 text-slate-900 shadow-2xl"
        style={{
          backgroundColor: 'rgba(255, 255, 255, 0.9)',
          backdropFilter: 'blur(14px)',
          WebkitBackdropFilter: 'blur(14px)',
        }}
      >
        {/* 頂部標題欄 */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <MessageSquare className="h-4 w-4 shrink-0 text-slate-700" />
            <h2 className="truncate text-sm font-semibold tracking-wide text-slate-900">
              玩家留言與藍圖交流箱
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="關閉留言箱"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 離線降級保護彈出提示（支援一鍵複製留言文字貼至 QQ 群 / 微信 / B 站） */}
        {offlineFallbackPrompt && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200/90 bg-amber-50/90 px-5 py-3 text-xs text-amber-950">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-semibold">
                已自動保存至本機待發清單（不會卡死或遺失）
              </p>
              <p className="text-[11px] leading-relaxed text-amber-800">
                {offlineFallbackPrompt.reason}{' '}
                可點擊右側按鈕直接複製完整留言文字，貼到 QQ 群、微信或 B
                站評論區給作者。
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopyFullMessageText(
                    offlineFallbackPrompt.entry,
                    `popup:${offlineFallbackPrompt.entry.id}`
                  )
                }
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 whitespace-nowrap"
              >
                {copiedFeedbackKey ===
                `popup:${offlineFallbackPrompt.entry.id}` ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedFeedbackKey ===
                `popup:${offlineFallbackPrompt.entry.id}`
                  ? '已複製留言文字'
                  : '一鍵複製留言文字'}
              </button>
              <button
                type="button"
                onClick={() => setOfflineFallbackPrompt(null)}
                aria-label="關閉提示"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-amber-300/80 bg-white/80 text-amber-800 hover:bg-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* 一般操作提示條 */}
        {statusNotice && !offlineFallbackPrompt && (
          <div
            className={`border-b px-5 py-2 text-xs ${
              statusNotice.kind === 'ok'
                ? 'border-emerald-200/80 bg-emerald-50/85 text-emerald-800'
                : statusNotice.kind === 'error'
                ? 'border-rose-200/80 bg-rose-50/85 text-rose-800'
                : 'border-slate-200/80 bg-slate-50/85 text-slate-700'
            }`}
          >
            {statusNotice.text}
          </div>
        )}

        {/* 主體雙欄 */}
        <div className="grid flex-1 grid-cols-1 gap-6 overflow-y-auto px-5 py-4 md:grid-cols-12">
          {/* 左欄：發送留言表單 */}
          <form onSubmit={handleSubmit} className="space-y-3.5 md:col-span-5">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-500">
                留言類型
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200/90 bg-slate-100/80 p-1">
                {CATEGORY_TABS.map((tab) => {
                  const active = category === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setCategory(tab)}
                      className={`h-7 cursor-pointer rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap ${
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
                玩家暱稱（選填）
              </label>
              <input
                id="feedback-nickname"
                type="text"
                maxLength={FEEDBACK_LIMITS.nicknameMax}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="例如：申城線網規劃師"
                className="h-9 w-full rounded-lg border border-slate-200 bg-white/90 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="feedback-content"
                className="mb-1.5 block text-xs font-medium text-slate-500"
              >
                留言內容
              </label>
              <textarea
                id="feedback-content"
                rows={5}
                maxLength={FEEDBACK_LIMITS.contentMax}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={
                  category === 'bug'
                    ? '請描述遇到的問題、操作步驟與當時的城市狀況…'
                    : category === 'blueprint'
                    ? '介紹這份地鐵藍圖的路線設計巧思或客流亮點…'
                    : '歡迎分享功能建議、手感回饋或希望新增的城市底圖…'
                }
                className="w-full resize-none rounded-lg border border-slate-200 bg-white/90 p-3 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
              />
            </div>

            {category === 'blueprint' && (
              <div className="space-y-2 rounded-lg border border-slate-200/90 bg-slate-50/80 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-600">
                    附帶藍圖代碼（選填）
                  </span>
                  <button
                    type="button"
                    onClick={handleAttachCurrentBlueprint}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 whitespace-nowrap"
                  >
                    <FileJson2 className="h-3 w-3" />
                    填入目前路網代碼
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={blueprintCode}
                  onChange={(e) => setBlueprintCode(e.target.value)}
                  placeholder="點擊右上方按鈕自動填入，或貼入要分享的藍圖 JSON 代碼…"
                  className="font-mono-tabular w-full resize-none rounded-md border border-slate-200 bg-white p-2 text-[10px] leading-relaxed text-slate-700 focus:border-slate-500 focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? '傳送中（最多 5 秒）…' : '送出留言'}
            </button>
          </form>

          {/* 右欄：共享留言列表 */}
          <section className="flex flex-col space-y-3 md:col-span-7">
            {/* 列表頂部：明確連線狀態標示 + 操作按鈕 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/75 px-3 py-2">
              <div className="flex items-center gap-2.5">
                {cloudStatus === 'online' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                    <span aria-hidden="true" className="text-[11px] leading-none">
                      ●
                    </span>
                    雲端同步中
                  </span>
                ) : cloudStatus === 'checking' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700">
                    <span
                      aria-hidden="true"
                      className="animate-pulse text-[11px] leading-none"
                    >
                      ●
                    </span>
                    正在連接雲端…
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span
                      aria-hidden="true"
                      className="text-[11px] leading-none text-slate-500"
                    >
                      ○
                    </span>
                    離線模式（僅本機可見）
                  </span>
                )}
                <span className="text-[11px] text-slate-400">
                  共 {entries.length} 則
                </span>
              </div>

              <div className="flex items-center gap-2">
                {localPendingEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAllLocalPending}
                    className="cursor-pointer text-[11px] text-slate-500 transition-colors hover:text-rose-600 whitespace-nowrap"
                  >
                    清空本機待發（{localPendingEntries.length}）
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void refreshCloudMessages()}
                  disabled={refreshing}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`}
                  />
                  重新整理
                </button>
              </div>
            </div>

            {entries.length === 0 ? (
              <div className="flex min-h-[260px] flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300/80 bg-slate-50/60 p-5 text-center text-xs text-slate-500">
                <p className="font-medium text-slate-600">
                  {cloudStatus === 'checking'
                    ? '正在向雲端讀取公開留言（逾時 5 秒將自動切換離線模式）…'
                    : '目前尚無留言紀錄'}
                </p>
                <p className="mt-1.5 max-w-sm text-[11px] leading-relaxed text-slate-400">
                  {cloudStatus === 'online'
                    ? '歡迎留下你的第一則建議、問題回報或城市路網藍圖！'
                    : '目前處於離線模式，送出的留言會安全保存於本機待發清單，並可一鍵複製文字傳給作者。'}
                </p>
              </div>
            ) : (
              <div className="max-h-[440px] flex-1 space-y-2.5 overflow-y-auto pr-1">
                {entries.map((entry) => {
                  const isPendingLocal = entry.source === 'local';
                  return (
                    <article
                      key={entry.id}
                      className="space-y-2 rounded-xl border border-slate-200/90 bg-white/85 p-3.5 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                              entry.category === 'bug'
                                ? 'border-rose-200 bg-rose-50 text-rose-700'
                                : entry.category === 'blueprint'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-sky-200 bg-sky-50 text-sky-700'
                            }`}
                          >
                            {FEEDBACK_CATEGORY_LABELS[entry.category]}
                          </span>
                          <span className="truncate text-xs font-semibold text-slate-800">
                            {entry.nickname}
                          </span>
                          {entry.cityLabel && (
                            <span className="shrink-0 text-[10px] text-slate-400">
                              · {entry.cityLabel}
                            </span>
                          )}
                        </div>
                        <span className="font-mono-tabular shrink-0 text-[10px] text-slate-400">
                          {formatShortTime(entry.createdAt)}
                        </span>
                      </div>

                      <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700">
                        {entry.content}
                      </p>

                      {entry.blueprintCode && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/90 bg-slate-50/90 px-2.5 py-1.5">
                          <span className="font-mono-tabular min-w-0 flex-1 truncate text-[10px] text-slate-500">
                            藍圖代碼：{entry.blueprintCode}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyBlueprintCode(entry)}
                            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[10px] font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 whitespace-nowrap"
                          >
                            {copiedFeedbackKey === `bp:${entry.id}` ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedFeedbackKey === `bp:${entry.id}`
                              ? '已複製代碼'
                              : '複製藍圖代碼'}
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2">
                        <span className="text-[10px] text-slate-400">
                          {isPendingLocal
                            ? '○ 本機待發（僅自己可見）'
                            : '● 已同步至雲端公開留言板'}
                        </span>

                        <div className="flex items-center gap-1.5">
                          {entry.blueprintCode && onImportJson && (
                            <button
                              type="button"
                              onClick={() => handleImportSharedBlueprint(entry)}
                              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[10px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 whitespace-nowrap"
                            >
                              <FolderInput className="h-3 w-3" />
                              匯入藍圖
                            </button>
                          )}

                          {isPendingLocal && (
                            <button
                              type="button"
                              onClick={() => void handleRetryPending(entry)}
                              disabled={retryingId === entry.id}
                              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 text-[10px] font-medium text-sky-700 transition-colors hover:bg-sky-100 disabled:opacity-50 whitespace-nowrap"
                            >
                              <UploadCloud className="h-3 w-3" />
                              {retryingId === entry.id ? '重傳中…' : '重試同步'}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyFullMessageText(entry)
                            }
                            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[10px] font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 whitespace-nowrap"
                          >
                            {copiedFeedbackKey === `msg:${entry.id}` ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedFeedbackKey === `msg:${entry.id}`
                              ? '已複製留言'
                              : '複製留言文字'}
                          </button>

                          {isPendingLocal && (
                            <button
                              type="button"
                              onClick={() => handleDeleteLocalPending(entry.id)}
                              aria-label="刪除本機待發留言"
                              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-rose-200 bg-white text-rose-500 transition-colors hover:bg-rose-50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

export const FeedbackModal: React.FC<FeedbackModalProps> = (props) => {
  if (!props.open) return null;
  return (
    <FeedbackErrorBoundary onClose={props.onClose}>
      <FeedbackModalInner {...props} />
    </FeedbackErrorBoundary>
  );
};
