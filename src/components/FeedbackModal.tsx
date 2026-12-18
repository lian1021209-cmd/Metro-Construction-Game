import React, { Component, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Copy,
  FileJson2,
  FolderInput,
  LogIn,
  LogOut,
  MessageSquare,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import type { MetroBlueprintSnapshot } from '../types/metro';
import { serializeBlueprintToJson } from '../utils/blueprintShare';
import {
  appendFeedbackEntry,
  createCloudFeedbackEntry,
  deleteCloudFeedbackEntry,
  deleteFeedbackEntry,
  FEEDBACK_ADMIN_EMAIL,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_LIMITS,
  type FeedbackCategory,
  type FeedbackEntry,
  formatFeedbackCopyReport,
  generateFeedbackDocId,
  getDefaultFeedbackWebhookUrl,
  loadFeedbackEntries,
  saveFeedbackEntries,
  submitFeedbackWebhook,
  subscribeCloudFeedbackEntries,
} from '../utils/feedbackStorage';

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  cityLabel: string;
  exportSnapshot: () => MetroBlueprintSnapshot;
  onImportJson?: (rawText: string) => { ok: boolean; error?: string };
}

const CATEGORY_TABS: FeedbackCategory[] = ['suggestion', 'bug', 'blueprint'];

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
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl space-y-3">
            <h2 className="text-sm font-semibold">留言箱暂时无法连接云端</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              请刷新页面或稍后再试；您的城市规划进度不受影响。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false })}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                重试
              </button>
              <button
                type="button"
                onClick={this.props.onClose}
                className="h-8 rounded-md bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
              >
                关闭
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
  const [webhookExpanded, setWebhookExpanded] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState(() =>
    getDefaultFeedbackWebhookUrl()
  );
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [cloudEntries, setCloudEntries] = useState<FeedbackEntry[]>([]);
  const [localEntries, setLocalEntries] = useState<FeedbackEntry[]>(() =>
    loadFeedbackEntries()
  );
  const [cloudStatus, setCloudStatus] = useState<
    'syncing' | 'connected' | 'fallback'
  >('syncing');

  const [lastSubmitted, setLastSubmitted] = useState<FeedbackEntry | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    kind: 'ok' | 'info' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthReady(true);
      if (user?.displayName) {
        setNickname((prev) => prev || user.displayName!.slice(0, 24));
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!open) return;
    setLocalEntries(loadFeedbackEntries());
    setStatusBanner(null);
    setCopiedId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  useEffect(() => {
    if (!open || !authReady) return;
    setCloudStatus('syncing');
    const unsubscribe = subscribeCloudFeedbackEntries(
      (entries) => {
        setCloudEntries(entries);
        setCloudStatus('connected');
      },
      () => {
        setCloudStatus('fallback');
      }
    );
    return unsubscribe;
  }, [open, authReady]);

  const entries = useMemo(() => {
    const seenIds = new Set(cloudEntries.map((item) => item.id));
    const localOnly = localEntries.filter((item) => !seenIds.has(item.id));
    return [...cloudEntries, ...localOnly].sort(
      (a, b) => b.createdAt - a.createdAt
    );
  }, [cloudEntries, localEntries]);

  const hasLocalOnlyEntries = useMemo(
    () =>
      localEntries.some(
        (localItem) => !cloudEntries.some((c) => c.id === localItem.id)
      ),
    [cloudEntries, localEntries]
  );

  const isAdminUser = Boolean(
    currentUser?.emailVerified &&
      currentUser.email?.toLowerCase() === FEEDBACK_ADMIN_EMAIL
  );

  if (!open) return null;

  const handleGoogleSignIn = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user.displayName && !nickname.trim()) {
        setNickname(cred.user.displayName.slice(0, 24));
      }
      setStatusBanner({
        kind: 'ok',
        text: `已使用 ${cred.user.displayName || cred.user.email || 'Google 账号'} 登录，后续留言将附带认证徽章并可管理删除。`,
      });
    } catch {
      setStatusBanner({
        kind: 'info',
        text: '已取消账号登录，您仍可直接免登录浏览与发布全服留言。',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      await signOut(auth);
      setStatusBanner({
        kind: 'info',
        text: '已退出账号登录，留言箱仍保持全服实时同步。',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAttachCurrentBlueprint = () => {
    const compact = serializeBlueprintToJson(exportSnapshot(), false);
    if (compact.length > FEEDBACK_LIMITS.blueprintMax) {
      setStatusBanner({
        kind: 'error',
        text: `当前路网 JSON 长度（${compact.length} 字符）超过云端单条 ${FEEDBACK_LIMITS.blueprintMax} 字符限制，请先精简后再附带。`,
      });
      return;
    }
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

  const handleImportSharedBlueprint = (entry: FeedbackEntry) => {
    if (!entry.blueprintCode || !onImportJson) return;
    const res = onImportJson(entry.blueprintCode);
    if (res.ok) {
      onClose();
    } else {
      setStatusBanner({
        kind: 'error',
        text: res.error || '该蓝图代码格式异常，无法直接导入。',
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

    if (
      category === 'blueprint' &&
      trimmedBlueprint.length > FEEDBACK_LIMITS.blueprintMax
    ) {
      setStatusBanner({
        kind: 'error',
        text: `蓝图代码超过 ${FEEDBACK_LIMITS.blueprintMax} 字符上限，请精简后再发布。`,
      });
      return;
    }

    setSubmitting(true);
    try {
      const docId = generateFeedbackDocId();
      const resolvedNickname = (nickname.trim() || '匿名规划师').slice(
        0,
        FEEDBACK_LIMITS.nicknameMax
      );
      const resolvedContent = (
        trimmedContent ||
        `分享 ${cityLabel} 轨道交通蓝图方案（共 ${exportSnapshot().lines.length} 条线路）。`
      ).slice(0, FEEDBACK_LIMITS.contentMax);
      const resolvedBlueprint =
        category === 'blueprint' && trimmedBlueprint ? trimmedBlueprint : '';
      const resolvedCity = cityLabel.slice(0, FEEDBACK_LIMITS.cityLabelMax);

      let cloudSavedEntry: FeedbackEntry | null = null;
      let cloudFailed = false;
      try {
        cloudSavedEntry = await createCloudFeedbackEntry({
          id: docId,
          category,
          nickname: resolvedNickname,
          content: resolvedContent,
          blueprintCode: resolvedBlueprint,
          cityLabel: resolvedCity,
        });
      } catch {
        cloudFailed = true;
      }

      const baseEntry: FeedbackEntry = cloudSavedEntry ?? {
        id: docId,
        category,
        nickname: resolvedNickname,
        content: resolvedContent,
        ...(resolvedBlueprint ? { blueprintCode: resolvedBlueprint } : {}),
        ...(resolvedCity ? { cityLabel: resolvedCity } : {}),
        createdAt: Date.now(),
        deliveryStatus: 'local-only',
        source: 'local',
      };

      const webhookResult = await submitFeedbackWebhook(baseEntry, webhookUrl);

      if (cloudSavedEntry) {
        setLastSubmitted(cloudSavedEntry);
        setContent('');
        if (category === 'blueprint') {
          setBlueprintCode('');
        }
        setStatusBanner({
          kind: 'ok',
          text: webhookResult.sent
            ? '已发布至全服云端留言箱（所有访客立即可见），并已同步推送至外部接口。'
            : '已发布至全服云端留言箱，其他设备与 IP 的玩家均可即时查看！',
        });
      } else {
        const fallbackEntry: FeedbackEntry = {
          ...baseEntry,
          deliveryStatus: webhookResult.sent
            ? 'webhook-sent'
            : webhookUrl.trim()
            ? 'webhook-fallback'
            : 'local-only',
          source: 'local',
        };
        const nextLocal = appendFeedbackEntry(fallbackEntry);
        setLocalEntries(nextLocal);
        setLastSubmitted(fallbackEntry);
        setContent('');
        if (category === 'blueprint') {
          setBlueprintCode('');
        }
        setStatusBanner({
          kind: cloudFailed ? 'info' : 'ok',
          text: webhookResult.sent
            ? '云端同步受限，已推送至外部接口并暂存本地留言板。'
            : '当前网络暂无法连接云端，已暂存至本地留言板（可一键复制报告）。',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (entry: FeedbackEntry) => {
    if (entry.source === 'cloud') {
      if (deletingId) return;
      setDeletingId(entry.id);
      try {
        await deleteCloudFeedbackEntry(entry.id);
        if (lastSubmitted?.id === entry.id) setLastSubmitted(null);
        setStatusBanner({
          kind: 'info',
          text: '已从全服留言箱移除该条留言。',
        });
      } catch {
        setStatusBanner({
          kind: 'error',
          text: '无权删除他人的云端留言（仅作者本人或管理员可删除）。',
        });
      } finally {
        setDeletingId(null);
      }
      return;
    }

    const next = deleteFeedbackEntry(entry.id);
    setLocalEntries(next);
    if (lastSubmitted?.id === entry.id) setLastSubmitted(null);
  };

  const handleClearLocalOnly = () => {
    const cloudIds = new Set(cloudEntries.map((e) => e.id));
    const remaining = localEntries.filter((e) => cloudIds.has(e.id));
    saveFeedbackEntries(remaining);
    setLocalEntries(remaining);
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
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white/96 text-slate-900 shadow-2xl backdrop-blur-md">
        {/* 头部 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquare className="h-4 w-4 text-emerald-600 shrink-0" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 truncate">
              全服玩家留言箱（跨设备 / 跨 IP 共享可见）
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium shrink-0 ${
                cloudStatus === 'connected'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : cloudStatus === 'syncing'
                  ? 'border-sky-200 bg-sky-50 text-sky-700'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {cloudStatus === 'connected' ? (
                <Cloud className="h-3 w-3" />
              ) : cloudStatus === 'syncing' ? (
                <Cloud className="h-3 w-3 animate-pulse" />
              ) : (
                <CloudOff className="h-3 w-3" />
              )}
              {cloudStatus === 'connected'
                ? '云端实时同步'
                : cloudStatus === 'syncing'
                ? '同步中…'
                : '本地兼容模式'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {currentUser ? (
              <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700">
                <BadgeCheck className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                <span className="max-w-[140px] truncate">
                  {currentUser.displayName || currentUser.email}
                </span>
                {isAdminUser && (
                  <span className="rounded bg-sky-100 px-1 py-0.2 text-[9px] font-semibold text-sky-700">
                    管理员
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={authBusy}
                  aria-label="退出登录"
                  className="ml-1 inline-flex items-center gap-0.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <LogOut className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={authBusy}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-sky-300 hover:text-sky-700 cursor-pointer whitespace-nowrap"
              >
                <LogIn className="h-3 w-3" />
                Google 登录管理
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭留言箱"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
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
          <form onSubmit={handleSubmit} className="space-y-3.5 md:col-span-5">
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
                玩家昵称（选填，全服公开显示）
              </label>
              <input
                id="feedback-nickname"
                type="text"
                maxLength={FEEDBACK_LIMITS.nicknameMax}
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
                maxLength={FEEDBACK_LIMITS.contentMax}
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
                <span>可选：额外 Webhook / API 推送接口</span>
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
                    placeholder="https://example.com/api/metroforge-feedback（可留空）"
                    className="font-mono-tabular h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
                  />
                  <p className="text-[10px] leading-relaxed text-slate-500">
                    无论是否填写外部接口，留言都会优先同步至全服云端留言墙，所有访客均可看到。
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
              {submitting ? '正在发布至全服…' : '发布至全服留言箱'}
            </button>
          </form>

          {/* 右：全服云端留言墙 */}
          <section className="flex flex-col space-y-2.5 md:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                全服玩家留言墙（{entries.length}）
              </span>
              {hasLocalOnlyEntries && (
                <button
                  type="button"
                  onClick={handleClearLocalOnly}
                  className="text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  清空本地缓存
                </button>
              )}
            </div>

            {entries.length === 0 ? (
              <div className="flex flex-1 min-h-[260px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
                <p>
                  {cloudStatus === 'syncing'
                    ? '正在从云端加载全服玩家留言…'
                    : '暂无留言记录，快来抢沙发！'}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  所有访客发布的建议、Bug 回报与城市蓝图都会在这里跨设备实时共享展示。
                </p>
              </div>
            ) : (
              <div className="max-h-[440px] flex-1 space-y-2.5 overflow-y-auto pr-1">
                {entries.map((entry) => {
                  const canDelete =
                    entry.source === 'local' ||
                    (Boolean(currentUser?.emailVerified) &&
                      (isAdminUser ||
                        (Boolean(entry.authorUid) &&
                          entry.authorUid === currentUser?.uid)));
                  return (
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
                          {entry.authorVerified && (
                            <BadgeCheck
                              aria-label="已验证账号"
                              className="h-3.5 w-3.5 text-sky-600 shrink-0"
                            />
                          )}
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
                          {entry.source === 'cloud'
                            ? '全服云端可见'
                            : entry.deliveryStatus === 'webhook-sent'
                            ? '已推送至外部接口 + 本地暂存'
                            : '本地暂存（未上传云端）'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {entry.blueprintCode && onImportJson && (
                            <button
                              type="button"
                              onClick={() => handleImportSharedBlueprint(entry)}
                              className="inline-flex h-6 items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 text-[10px] font-medium text-emerald-700 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                            >
                              <FolderInput className="h-3 w-3" />
                              导入蓝图
                            </button>
                          )}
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
                            {copiedId === entry.id ? '已复制' : '一键复制'}
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(entry)}
                              disabled={deletingId === entry.id}
                              aria-label="删除此留言"
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-rose-200 bg-white text-rose-500 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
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
