import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FastForward,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrainFront,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import type {
  EconomyMode,
  SegmentFault,
  SimSpeed,
} from '../types/metro';
import { isBudgetConstrainedMode } from '../utils/economicsEngine';
import {
  deleteFirestoreFeedbackMessage,
  FEEDBACK_CATEGORY_LABELS,
  type FeedbackEntry,
  subscribeFirestoreFeedbackMessages,
} from '../utils/feedbackStorage';

export interface AdminSessionState {
  token: string;
  expiresAt: number;
  source: 'env' | 'claimed';
}

interface AdminStatusResponse {
  configured: boolean;
  claimed: boolean;
  source: 'env' | 'claimed' | 'none';
  authenticated: boolean;
  expiresAt: number | null;
}

type AdminTabId = 'time' | 'overclock' | 'guestbook' | 'session';

interface AdminModeModalProps {
  open: boolean;
  onClose: () => void;
  session: AdminSessionState | null;
  onSessionChange: (session: AdminSessionState | null) => void;
  economyMode: EconomyMode;
  fundsYi: number;
  onGrantFundsYi: (amountYi: number, reason: string) => void;
  onSetFundsYi: (targetYi: number) => void;
  onCompleteAllConstruction: () => number;
  onMaxOutAllLines: () => number;
  onMaxOutAllStations: () => number;
  activeFaults: SegmentFault[];
  onRepairFault: (faultId: string) => void;
  simSpeed: SimSpeed;
  onSelectSimSpeed: (speed: SimSpeed) => void;
  simDay: number;
  simClockLabel: string;
  onAdvanceMinutes: (deltaMinutes: number) => void;
  onJumpToMinuteOfDay: (targetMinuteOfDay: number) => void;
  onNotify: (msg: string) => void;
}

const ADMIN_EMAIL = 'lian1021209@gmail.com';
const OVERCLOCK_SPEEDS: ReadonlyArray<SimSpeed> = [8, 16, 32, 64];
const TIME_JUMP_PRESETS: ReadonlyArray<{ label: string; minutes: number }> = [
  { label: '+1 小時', minutes: 60 },
  { label: '+6 小時', minutes: 360 },
  { label: '+1 天', minutes: 1440 },
  { label: '+7 天', minutes: 1440 * 7 },
  { label: '+30 天', minutes: 1440 * 30 },
  { label: '+1 年 (365天)', minutes: 1440 * 365 },
];
const TIME_OF_DAY_PRESETS: ReadonlyArray<{ label: string; minuteOfDay: number }> = [
  { label: '07:30 早高峰', minuteOfDay: 7 * 60 + 30 },
  { label: '12:00 平峰', minuteOfDay: 12 * 60 },
  { label: '18:00 晚高峰', minuteOfDay: 18 * 60 },
  { label: '23:30 末班車', minuteOfDay: 23 * 60 + 30 },
  { label: '01:00 深夜', minuteOfDay: 60 },
];

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-TW', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminModeModal: React.FC<AdminModeModalProps> = ({
  open,
  onClose,
  session,
  onSessionChange,
  economyMode,
  fundsYi,
  onGrantFundsYi,
  onSetFundsYi,
  onCompleteAllConstruction,
  onMaxOutAllLines,
  onMaxOutAllStations,
  activeFaults,
  onRepairFault,
  simSpeed,
  onSelectSimSpeed,
  simDay,
  simClockLabel,
  onAdvanceMinutes,
  onJumpToMinuteOfDay,
  onNotify,
}) => {
  const [statusLoading, setStatusLoading] = useState(false);
  const [serverStatus, setServerStatus] = useState<AdminStatusResponse | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmInput, setConfirmInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTabId>('time');
  const [customFundsInput, setCustomFundsInput] = useState('9999');
  const [panelNotice, setPanelNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(auth.currentUser);
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [guestbookEntries, setGuestbookEntries] = useState<FeedbackEntry[]>([]);
  const [guestbookOnline, setGuestbookOnline] = useState<boolean | null>(null);
  const [deletingEntryId, setDeletingEntryId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const refreshServerStatus = useCallback(async () => {
    setStatusLoading(true);
    setAuthError(null);
    try {
      const headers: Record<string, string> = {};
      if (session?.token) {
        headers.Authorization = `Bearer ${session.token}`;
      }
      const res = await fetch('/api/admin/status', {
        method: 'GET',
        headers,
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as AdminStatusResponse;
      setServerStatus(data);
      if (session && !data.authenticated) {
        onSessionChange(null);
      }
    } catch {
      setAuthError('無法連線至後端驗證服務，請確認伺服器正在執行。');
    } finally {
      setStatusLoading(false);
    }
  }, [onSessionChange, session]);

  useEffect(() => {
    if (!open) return;
    setAuthError(null);
    setPanelNotice(null);
    setConfirmDeleteId(null);
    void refreshServerStatus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, refreshServerStatus]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!open || !session || activeTab !== 'guestbook') return;
    setGuestbookOnline(null);
    const unsubscribe = subscribeFirestoreFeedbackMessages({
      onSynced: (entries, fromServer) => {
        setGuestbookEntries(entries);
        if (fromServer) setGuestbookOnline(true);
      },
      onOfflineFallback: () => {
        setGuestbookOnline(false);
      },
    });
    return () => unsubscribe();
  }, [activeTab, open, session]);

  if (!open) return null;

  const isAuthenticated = Boolean(session);
  const isVerifiedGoogleAdmin = Boolean(
    firebaseUser?.emailVerified && firebaseUser.email === ADMIN_EMAIL
  );

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authSubmitting) return;
    setAuthError(null);
    const trimmed = passwordInput.trim();
    if (!trimmed) {
      setAuthError('請輸入管理員密碼。');
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: trimmed }),
      });
      const data = (await res.json()) as {
        token?: string;
        expiresAt?: number;
        source?: 'env' | 'claimed';
        error?: string;
      };
      if (!res.ok || !data.token || !data.expiresAt || !data.source) {
        setAuthError(data.error || '驗證失敗，請確認密碼。');
        return;
      }
      onSessionChange({
        token: data.token,
        expiresAt: data.expiresAt,
        source: data.source,
      });
      setPasswordInput('');
      setConfirmInput('');
      setServerStatus({
        configured: true,
        claimed: data.source === 'claimed' || Boolean(serverStatus?.claimed),
        source: data.source,
        authenticated: true,
        expiresAt: data.expiresAt,
      });
      onNotify('管理員模式已解鎖');
    } catch {
      setAuthError('連線驗證伺服器失敗，請稍後再試。');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleFirstRunSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authSubmitting) return;
    setAuthError(null);
    if (passwordInput.length < 8) {
      setAuthError('密碼長度至少需要 8 個字元。');
      return;
    }
    if (passwordInput !== confirmInput) {
      setAuthError('兩次輸入的密碼不一致。');
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: passwordInput,
          confirmPassword: confirmInput,
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        expiresAt?: number;
        source?: 'env' | 'claimed';
        error?: string;
      };
      if (!res.ok || !data.token || !data.expiresAt || !data.source) {
        setAuthError(data.error || '設定失敗，請重試。');
        return;
      }
      onSessionChange({
        token: data.token,
        expiresAt: data.expiresAt,
        source: data.source,
      });
      setPasswordInput('');
      setConfirmInput('');
      setServerStatus({
        configured: true,
        claimed: true,
        source: 'claimed',
        authenticated: true,
        expiresAt: data.expiresAt,
      });
      onNotify('管理員密碼已設定並解鎖管理員模式');
    } catch {
      setAuthError('連線設定伺服器失敗，請稍後再試。');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    const token = session?.token;
    if (simSpeed > 4) {
      onSelectSimSpeed(4);
    }
    onSessionChange(null);
    setPasswordInput('');
    setConfirmInput('');
    setPanelNotice(null);
    if (token) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // 已清除前端記憶體工作階段
      }
    }
    onNotify('已鎖定管理員模式（超頻倍速已恢復一般上限）');
    void refreshServerStatus();
  };

  const handleGrantAmount = (amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) return;
    onGrantFundsYi(amount, '管理員神級撥款');
    setPanelNotice({
      kind: 'ok',
      text: isBudgetConstrainedMode(economyMode)
        ? `已注入 +¥${amount.toLocaleString('zh-TW')} 億`
        : '目前為無限資金模式（極限／經營模式才啟用資金餘額）',
    });
  };

  const handleSetBalance = (target: number) => {
    if (!Number.isFinite(target) || target < 0 || target > 1e8) {
      setPanelNotice({ kind: 'error', text: '請輸入 0～100,000,000 之間的金額（億）。' });
      return;
    }
    onSetFundsYi(target);
    setPanelNotice({
      kind: 'ok',
      text: `已強制設定資金餘額為 ¥${target.toLocaleString('zh-TW')} 億`,
    });
  };

  const handleCustomBalanceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(customFundsInput);
    handleSetBalance(parsed);
  };

  const handleRepairAllFaults = () => {
    if (activeFaults.length === 0) {
      setPanelNotice({ kind: 'ok', text: '目前全線網無任何故障。' });
      return;
    }
    const count = activeFaults.length;
    activeFaults.forEach((f) => onRepairFault(f.id));
    setPanelNotice({ kind: 'ok', text: `已免費瞬間修復全部 ${count} 處故障。` });
  };

  const handleCompleteAll = () => {
    const count = onCompleteAllConstruction();
    setPanelNotice({
      kind: 'ok',
      text: count > 0 ? `已強制無視工期竣工通車 ${count} 個在建區間。` : '目前無在建區間。',
    });
  };

  const handleMaxOutLines = () => {
    const count = onMaxOutAllLines();
    setPanelNotice({
      kind: 'ok',
      text:
        count > 0
          ? `已將全部 ${count} 條路線升級為 FAO 全自動無人駕駛 · 160 km/h · 8A 編組。`
          : '目前尚無任何路線。',
    });
  };

  const handleMaxOutStations = () => {
    const count = onMaxOutAllStations();
    setPanelNotice({
      kind: 'ok',
      text:
        count > 0
          ? `已將全部 ${count} 座車站滿配（屏蔽門 + 8節月台 + 雙折返線 + TOD Lv.5）。`
          : '目前尚無任何車站。',
    });
  };

  const handleGoogleAdminSignIn = async () => {
    if (googleAuthBusy) return;
    setGoogleAuthBusy(true);
    setPanelNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setPanelNotice({ kind: 'ok', text: 'Google 管理員帳號狀態已更新。' });
    } catch {
      setPanelNotice({ kind: 'error', text: 'Google 登入已取消或視窗被封鎖。' });
    } finally {
      setGoogleAuthBusy(false);
    }
  };

  const handleGoogleSignOut = async () => {
    try {
      await signOut(auth);
      setPanelNotice({ kind: 'ok', text: '已登出 Google 帳號。' });
    } catch {
      setPanelNotice({ kind: 'error', text: '登出 Google 帳號失敗。' });
    }
  };

  const handleDeleteGuestbookEntry = async (entryId: string) => {
    if (!isVerifiedGoogleAdmin) {
      setPanelNotice({
        kind: 'error',
        text: '刪除雲端留言須先使用授權管理員 Google 帳號登入。',
      });
      return;
    }
    setDeletingEntryId(entryId);
    try {
      await deleteFirestoreFeedbackMessage(entryId);
      setConfirmDeleteId(null);
      setPanelNotice({ kind: 'ok', text: '已自雲端留言板移除該則留言。' });
    } catch {
      setPanelNotice({
        kind: 'error',
        text: '刪除失敗，請確認您登入的是授權管理員 Google 帳號且規則已同步。',
      });
    } finally {
      setDeletingEntryId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAuthenticated ? '系統控制台' : '存取驗證'}
      className={`fixed inset-0 z-[1250] flex items-center justify-center p-4 ${
        isAuthenticated
          ? 'bg-slate-900/35 backdrop-blur-xs'
          : 'bg-zinc-950/55 backdrop-blur-md'
      }`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex max-h-[88vh] w-full flex-col overflow-hidden rounded-2xl shadow-2xl ${
          isAuthenticated
            ? 'max-w-3xl border border-slate-200/90 text-slate-900'
            : 'max-w-sm border border-white/12 text-zinc-100 ring-1 ring-emerald-500/15'
        }`}
        style={{
          backgroundColor: isAuthenticated
            ? 'rgba(255, 255, 255, 0.94)'
            : 'rgba(9, 9, 11, 0.94)',
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
        }}
      >
        {/* 頂部標題欄 */}
        <div
          className={`flex items-center justify-between gap-3 border-b px-5 py-3.5 ${
            isAuthenticated ? 'border-slate-200/80' : 'border-white/10'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {isAuthenticated ? (
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            )}
            <h2
              className={`truncate tracking-wide ${
                isAuthenticated
                  ? 'text-sm font-semibold text-slate-900'
                  : 'font-mono-tabular text-[11px] font-semibold tracking-[0.26em] text-zinc-200'
              }`}
            >
              {isAuthenticated ? '管理員專屬特權' : 'RESTRICTED'}
            </h2>
            {isAuthenticated && (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                已解鎖{simSpeed > 4 ? ` · ${simSpeed}x` : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 hover:border-rose-300 hover:text-rose-600"
              >
                <LogOut className="h-3 w-3" />
                <span>鎖定</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉"
              className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                isAuthenticated
                  ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                  : 'text-zinc-500 hover:bg-white/10 hover:text-zinc-100'
              }`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 未解鎖：極簡暗黑驗證終端（不劇透內部特權） */}
        {!isAuthenticated ? (
          <div className="space-y-4 p-5 text-xs">
            {statusLoading && !serverStatus ? (
              <div className="flex items-center justify-center gap-2 py-8 font-mono-tabular text-[11px] tracking-wider text-zinc-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                <span>CONNECTING…</span>
              </div>
            ) : serverStatus && !serverStatus.configured ? (
              <form onSubmit={handleFirstRunSetup} className="space-y-3.5">
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 leading-relaxed text-amber-200">
                  <p className="font-mono-tabular text-[11px] font-semibold tracking-wider">
                    INITIALIZE KEY
                  </p>
                  <p className="mt-1 text-[11px] text-amber-200/80">
                    尚未偵測到 <code className="font-mono-tabular">ADMIN_PASSCODE</code>，請先建立初始密鑰。
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="admin-setup-password"
                    className="mb-1.5 block font-mono-tabular text-[10px] tracking-[0.18em] text-zinc-400"
                  >
                    NEW KEY（至少 8 碼）
                  </label>
                  <div className="relative">
                    <input
                      id="admin-setup-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="••••••••"
                      className="font-mono-tabular h-10 w-full rounded-lg border border-white/12 bg-white/[0.04] pr-9 pl-3 text-xs tracking-widest text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? '隱藏' : '顯示'}
                      className="absolute top-0 right-0 inline-flex h-10 w-9 cursor-pointer items-center justify-center text-zinc-500 hover:text-zinc-200"
                    >
                      {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="admin-setup-confirm"
                    className="mb-1.5 block font-mono-tabular text-[10px] tracking-[0.18em] text-zinc-400"
                  >
                    CONFIRM KEY
                  </label>
                  <input
                    id="admin-setup-confirm"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    placeholder="••••••••"
                    className="font-mono-tabular h-10 w-full rounded-lg border border-white/12 bg-white/[0.04] px-3 text-xs tracking-widest text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/60 focus:outline-none"
                  />
                </div>

                {authError && (
                  <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                    {authError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="font-mono-tabular inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-emerald-500 text-[11px] font-semibold tracking-[0.2em] text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {authSubmitting ? 'INITIALIZING…' : 'SET & ENTER'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="flex flex-col items-center py-2 text-center">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-emerald-500/25 bg-emerald-500/10">
                    <Lock className="h-4.5 w-4.5 text-emerald-400" />
                  </div>
                  <p className="font-mono-tabular text-[11px] tracking-[0.24em] text-zinc-400">
                    ACCESS KEY REQUIRED
                  </p>
                </div>

                <div className="relative">
                  <input
                    id="admin-login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoFocus
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="••••••••"
                    aria-label="授權金鑰"
                    className="font-mono-tabular h-10 w-full rounded-lg border border-white/12 bg-white/[0.04] pr-9 pl-3.5 text-center text-xs tracking-[0.28em] text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? '隱藏' : '顯示'}
                    className="absolute top-0 right-0 inline-flex h-10 w-9 cursor-pointer items-center justify-center text-zinc-500 hover:text-zinc-200"
                  >
                    {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {authError && (
                  <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-center font-mono-tabular text-[11px] text-rose-300">
                    {authError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="font-mono-tabular inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-emerald-500 text-[11px] font-semibold tracking-[0.22em] text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                >
                  {authSubmitting ? 'VERIFYING…' : 'UNLOCK'}
                </button>
              </form>
            )}
          </div>
        ) : (
          /* 已解鎖：僅保留普通玩家無法使用的專屬管理員特權 */
          <>
            <div className="flex items-center gap-1 border-b border-slate-200/80 bg-slate-50/80 px-5 pt-2">
              {(
                [
                  { id: 'time', label: '時間超頻與躍遷', icon: FastForward },
                  { id: 'overclock', label: '神級金庫與滿級改造', icon: Sparkles },
                  { id: 'guestbook', label: '雲端刪留言', icon: MessageSquare },
                  { id: 'session', label: '安全設定', icon: KeyRound },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTab(id);
                      setPanelNotice(null);
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-sky-600 text-sky-700'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {panelNotice && (
              <div
                className={`border-b px-5 py-2 text-xs ${
                  panelNotice.kind === 'ok'
                    ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                    : 'border-rose-200 bg-rose-50/90 text-rose-800'
                }`}
              >
                {panelNotice.text}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5 text-xs space-y-4">
              {activeTab === 'time' && (
                <div className="space-y-4">
                  {/* 超頻倍速 8x ~ 64x */}
                  <section className="rounded-xl border border-slate-200/90 bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">
                        專屬超頻倍速（突破一般 4x 上限）
                      </span>
                      <span className="font-mono-tabular text-xs font-semibold text-emerald-700">
                        D{simDay} · {simClockLabel} · {simSpeed === 0 ? '暫停' : `${simSpeed}x`}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      {OVERCLOCK_SPEEDS.map((spd) => {
                        const active = simSpeed === spd;
                        return (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => {
                              onSelectSimSpeed(spd);
                              setPanelNotice({
                                kind: 'ok',
                                text: `時間引擎已切換至 ${spd}x 超頻模式（每秒推進 ${spd} 模擬分鐘）。`,
                              });
                            }}
                            className={`h-10 cursor-pointer rounded-xl border font-mono-tabular text-sm font-semibold transition-colors ${
                              active
                                ? spd === 64
                                  ? 'border-amber-500 bg-amber-500 text-white shadow-sm'
                                  : 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                                : spd === 64
                                ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-emerald-300 hover:bg-emerald-50'
                            }`}
                          >
                            {spd}x
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSimSpeed(1);
                          setPanelNotice({ kind: 'ok', text: '已恢復正常 1x 倍速。' });
                        }}
                        className="h-10 cursor-pointer rounded-xl border border-slate-200 bg-white font-medium text-slate-600 hover:bg-slate-50"
                      >
                        恢復 1x
                      </button>
                    </div>
                  </section>

                  {/* 任意快轉躍遷 */}
                  <section className="rounded-xl border border-slate-200/90 bg-white p-4 space-y-3">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                      <Clock className="h-3.5 w-3.5 text-sky-600" />
                      <span>時間快轉躍遷</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {TIME_JUMP_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            onAdvanceMinutes(preset.minutes);
                            setPanelNotice({
                              kind: 'ok',
                              text: `時間已快轉 ${preset.label}。`,
                            });
                          }}
                          className="h-8 cursor-pointer rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-medium text-sky-800 hover:bg-sky-100"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </section>

                  {/* 指定時段直達 */}
                  <section className="rounded-xl border border-slate-200/90 bg-white p-4 space-y-3">
                    <span className="block font-semibold text-slate-800">
                      直達指定營運時段（跳至下一個該時刻）
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {TIME_OF_DAY_PRESETS.map((slot) => (
                        <button
                          key={slot.label}
                          type="button"
                          onClick={() => {
                            onJumpToMinuteOfDay(slot.minuteOfDay);
                            setPanelNotice({
                              kind: 'ok',
                              text: `已躍遷至 ${slot.label}。`,
                            });
                          }}
                          className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50"
                        >
                          {slot.label}
                        </button>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {activeTab === 'overclock' && (
                <div className="space-y-4">
                  {/* 神級金庫 */}
                  <section className="rounded-xl border border-slate-200/90 bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                        <Banknote className="h-3.5 w-3.5 text-emerald-600" />
                        <span>經營模式神級金庫</span>
                      </div>
                      <span className="font-mono-tabular text-xs font-semibold text-sky-700">
                        {isBudgetConstrainedMode(economyMode)
                          ? `¥${fundsYi.toLocaleString('zh-TW', { maximumFractionDigits: 1 })} 億`
                          : '無限資金模式'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[100, 1000, 10000].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => handleGrantAmount(amt)}
                          className="h-8 cursor-pointer rounded-lg border border-emerald-200 bg-emerald-50 px-3 font-mono-tabular text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          +¥{amt.toLocaleString('zh-TW')} 億
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => handleSetBalance(99999)}
                        className="h-8 cursor-pointer rounded-lg border border-amber-300 bg-amber-50 px-3 font-mono-tabular text-xs font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        設為 ¥99,999 億
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetBalance(0)}
                        className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        歸零測試
                      </button>
                    </div>
                    <form onSubmit={handleCustomBalanceSubmit} className="flex items-center gap-2 pt-1">
                      <span className="text-[11px] text-slate-500">直接指定總資金：</span>
                      <input
                        type="number"
                        min={0}
                        max={100000000}
                        step="1"
                        value={customFundsInput}
                        onChange={(e) => setCustomFundsInput(e.target.value)}
                        aria-label="指定總資金餘額（億）"
                        className="h-8 w-32 rounded-lg border border-slate-200 bg-white px-2.5 font-mono-tabular text-xs focus:border-sky-500 focus:outline-none"
                      />
                      <span className="text-[11px] text-slate-500">億</span>
                      <button
                        type="submit"
                        className="h-8 cursor-pointer rounded-lg bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        強制套用
                      </button>
                    </form>
                  </section>

                  {/* 全線網一鍵滿級改造 */}
                  <section className="rounded-xl border border-slate-200/90 bg-white p-4 space-y-3">
                    <span className="block font-semibold text-slate-800">
                      全線網一鍵滿級改造（免費用 · 無視一般模式限制）
                    </span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={handleMaxOutLines}
                        className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 font-medium text-sky-900 hover:bg-sky-100"
                      >
                        <TrainFront className="h-4 w-4 text-sky-600" />
                        <span>全線 FAO 訊號 + 160km/h + 8A</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleMaxOutStations}
                        className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 font-medium text-indigo-900 hover:bg-indigo-100"
                      >
                        <Building2 className="h-4 w-4 text-indigo-600" />
                        <span>全站屏蔽門 + 8節 + TOD Lv.5</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleCompleteAll}
                        className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 font-medium text-emerald-900 hover:bg-emerald-100"
                      >
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        <span>經營模式強制全部竣工</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRepairAllFaults}
                        className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 font-medium text-amber-900 hover:bg-amber-100"
                      >
                        <Wrench className="h-4 w-4 text-amber-600" />
                        <span>免費清除全部故障（{activeFaults.length}）</span>
                      </button>
                    </div>
                  </section>
                </div>
              )}

              {activeTab === 'guestbook' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white p-3.5">
                    <div className="space-y-0.5">
                      <p className="font-semibold text-slate-800">
                        雲端留言刪除權限（Firestore 安全規則驗證）
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {isVerifiedGoogleAdmin
                          ? `已登入授權管理員帳號：${firebaseUser?.email}`
                          : firebaseUser
                          ? `目前登入：${firebaseUser.email || '未驗證帳號'}（非授權刪除帳號）`
                          : '請先以 Google 管理員帳號登入，即可直接刪除公開留言板訊息。'}
                      </p>
                    </div>
                    {firebaseUser ? (
                      <button
                        type="button"
                        onClick={() => void handleGoogleSignOut()}
                        className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        登出 Google
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={googleAuthBusy}
                        onClick={() => void handleGoogleAdminSignIn()}
                        className="h-8 cursor-pointer rounded-lg bg-sky-600 px-3 text-xs font-medium text-white hover:bg-sky-700 disabled:opacity-60"
                      >
                        {googleAuthBusy ? '登入中…' : 'Google 管理員登入'}
                      </button>
                    )}
                  </div>

                  {guestbookOnline === false && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                      雲端留言板連線逾時，目前無法載入即時清單。
                    </p>
                  )}

                  {guestbookEntries.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center text-slate-500">
                      {guestbookOnline === null ? '正在讀取雲端留言…' : '目前無任何雲端留言'}
                    </div>
                  ) : (
                    <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1">
                      {guestbookEntries.map((entry) => (
                        <article
                          key={entry.id}
                          className="flex items-start justify-between gap-3 rounded-xl border border-slate-200/80 bg-white p-3"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                                {FEEDBACK_CATEGORY_LABELS[entry.category]}
                              </span>
                              <span className="font-semibold text-slate-800">{entry.nickname}</span>
                              {entry.cityLabel && (
                                <span className="text-slate-400">· {entry.cityLabel}</span>
                              )}
                              <span className="font-mono-tabular text-slate-400">
                                {formatDateTime(entry.createdAt)}
                              </span>
                            </div>
                            <p className="whitespace-pre-wrap break-words text-xs text-slate-700">
                              {entry.content}
                            </p>
                          </div>
                          <div className="shrink-0">
                            {confirmDeleteId === entry.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="h-7 cursor-pointer rounded border border-slate-200 bg-white px-2 text-[11px] text-slate-600"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingEntryId === entry.id}
                                  onClick={() => void handleDeleteGuestbookEntry(entry.id)}
                                  className="h-7 cursor-pointer rounded bg-rose-600 px-2 text-[11px] font-medium text-white disabled:opacity-50"
                                >
                                  {deletingEntryId === entry.id ? '刪除中…' : '刪除'}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!isVerifiedGoogleAdmin}
                                onClick={() => setConfirmDeleteId(entry.id)}
                                title={
                                  isVerifiedGoogleAdmin
                                    ? '刪除此則留言'
                                    : '需先登入授權管理員 Google 帳號'
                                }
                                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-rose-300 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'session' && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-slate-200/90 bg-white p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">密碼驗證來源</span>
                      <span className="font-medium text-slate-900">
                        {session?.source === 'env'
                          ? '環境變數 ADMIN_PASSCODE'
                          : '首次啟動已設定密碼（伺服器記憶體雜湊）'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">工作階段到期時間</span>
                      <span className="font-mono-tabular font-medium text-slate-900">
                        {session ? formatDateTime(session.expiresAt) : '-'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">權杖保存位置</span>
                      <span className="font-medium text-slate-900">僅保留於頁面記憶體</span>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => void refreshServerStatus()}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>重新驗證狀態</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>鎖定並恢復 4x 上限</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
