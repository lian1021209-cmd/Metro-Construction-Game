import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Check,
  Clock,
  Edit3,
  LogIn,
  LogOut,
  MessageSquare,
  Plus,
  Send,
  ThumbsUp,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import {
  ANONYMOUS_RETENTION_HOURS,
  AUTHOR_NAME_MAX,
  COMMENT_MAX,
  CONTENT_MAX,
  FEEDBACK_AUTH_PROVIDER_LABELS,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_LABELS,
  FeedbackCategory,
  FeedbackComment,
  FeedbackPost,
  FeedbackStatus,
  formatRetentionRemaining,
  normalizePublicDisplayName,
  TITLE_MAX,
  validateCommentInput,
  validateFeedbackInput,
} from '../firebase/feedbackSchema';
import {
  addFeedbackComment,
  checkUserUpvotedFeedback,
  createFeedbackPost,
  deleteFeedbackComment,
  deleteFeedbackPost,
  FeedbackAuthorIdentity,
  isFirebaseAdminUser,
  signInPlayerWithGoogle,
  signOutPlayer,
  subscribeFeedbackComments,
  subscribeFirebaseAuth,
  subscribePublicFeedbackPosts,
  toggleFeedbackUpvote,
  updateFeedbackPost,
  updateFeedbackStatus,
} from '../firebase/feedbackService';

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  onPostsCountChange?: (count: number) => void;
}

type UiAuthMode = 'anonymous' | 'google';

function formatTimeLabel(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return '剛剛';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分鐘前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小時前`;
  if (diffSec < 86400 * 14) return `${Math.floor(diffSec / 86400)} 天前`;
  const d = new Date(ms);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function getFriendlyFirebaseError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('popup-closed-by-user')) return '已取消登入視窗';
  if (raw.includes('popup-blocked')) return '登入彈窗被瀏覽器封鎖，請允許彈窗後再試';
  if (raw.includes('Missing or insufficient permissions') || raw.includes('PERMISSION_DENIED')) {
    return '權限驗證未通過或規則檢查失敗，請確認內容字數與欄位格式正確';
  }
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed.error) return parsed.error;
  } catch {
    // non-JSON message
  }
  return raw;
}

const CATEGORIES: FeedbackCategory[] = ['suggestion', 'bug', 'balance', 'map'];
const STATUSES: FeedbackStatus[] = ['open', 'planned', 'resolved', 'closed'];

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  open,
  onClose,
  onPostsCountChange,
}) => {
  const [authMode, setAuthMode] = useState<UiAuthMode>('anonymous');
  const [authReady, setAuthReady] = useState(false);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [posts, setPosts] = useState<FeedbackPost[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<'all' | FeedbackCategory>('all');
  const [sortBy, setSortBy] = useState<'latest' | 'top'>('latest');
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);

  const [composeOpen, setComposeOpen] = useState(false);
  const [nickname, setNickname] = useState('');
  const [newCategory, setNewCategory] = useState<FeedbackCategory>('suggestion');
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [submittingPost, setSubmittingPost] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<FeedbackCategory>('suggestion');
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [comments, setComments] = useState<FeedbackComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [upvotedMap, setUpvotedMap] = useState<Record<string, boolean>>({});
  const [togglingVoteId, setTogglingVoteId] = useState<string | null>(null);

  const isAdmin = useMemo(() => isFirebaseAdminUser(googleUser), [googleUser]);

  useEffect(() => {
    const unsub = subscribeFirebaseAuth(({ ready, user: u }) => {
      setAuthReady(ready);
      setGoogleUser(u);
      if (u?.emailVerified) {
        setAuthMode('google');
        if (u.displayName) {
          setNickname((prev) =>
            prev.trim().length > 0 ? prev : normalizePublicDisplayName(u.displayName, '城市規劃師')
          );
        }
      } else {
        setUpvotedMap({});
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setLoadingPosts(true);
    setListError(null);
    const unsub = subscribePublicFeedbackPosts(
      60,
      (list) => {
        setPosts(list);
        setLoadingPosts(false);
        onPostsCountChange?.(list.length);
      },
      (err) => {
        setListError(getFriendlyFirebaseError(err));
        setLoadingPosts(false);
      }
    );
    return unsub;
  }, [open, onPostsCountChange]);

  const filteredPosts = useMemo(() => {
    const base =
      categoryFilter === 'all' ? posts : posts.filter((p) => p.category === categoryFilter);
    const sorted = [...base];
    if (sortBy === 'top') {
      sorted.sort((a, b) => b.upvoteCount - a.upvoteCount || b.createdAtMs - a.createdAtMs);
    } else {
      sorted.sort((a, b) => b.createdAtMs - a.createdAtMs);
    }
    return sorted;
  }, [posts, categoryFilter, sortBy]);

  useEffect(() => {
    if (!open) return;
    if (filteredPosts.length === 0) {
      setSelectedPostId(null);
      return;
    }
    if (!selectedPostId || !filteredPosts.some((p) => p.id === selectedPostId)) {
      setSelectedPostId(filteredPosts[0].id);
    }
  }, [open, filteredPosts, selectedPostId]);

  const selectedPost = useMemo(
    () => filteredPosts.find((p) => p.id === selectedPostId) ?? null,
    [filteredPosts, selectedPostId]
  );

  useEffect(() => {
    if (!open || !selectedPostId) {
      setComments([]);
      return;
    }
    setLoadingComments(true);
    setActionError(null);
    const unsub = subscribeFeedbackComments(
      selectedPostId,
      60,
      (list) => {
        setComments(list);
        setLoadingComments(false);
      },
      (err) => {
        setActionError(getFriendlyFirebaseError(err));
        setLoadingComments(false);
      }
    );
    return unsub;
  }, [open, selectedPostId]);

  useEffect(() => {
    if (!open || !selectedPostId || !authReady || !googleUser?.emailVerified) return;
    if (selectedPostId in upvotedMap) return;
    let active = true;
    checkUserUpvotedFeedback(selectedPostId)
      .then((voted) => {
        if (active) {
          setUpvotedMap((prev) => ({ ...prev, [selectedPostId]: voted }));
        }
      })
      .catch(() => {
        // silent fallback
      });
    return () => {
      active = false;
    };
  }, [open, selectedPostId, authReady, googleUser, upvotedMap]);

  const handleGoogleSignIn = useCallback(async () => {
    setAuthBusy(true);
    setActionError(null);
    setFormError(null);
    try {
      await signInPlayerWithGoogle();
      setAuthMode('google');
    } catch (err) {
      const msg = getFriendlyFirebaseError(err);
      setActionError(msg);
      setFormError(msg);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signOutPlayer();
      setAuthMode('anonymous');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const currentIdentity = useMemo<FeedbackAuthorIdentity>(() => {
    if (authMode === 'google') {
      return { mode: 'google', customAuthorName: nickname };
    }
    return { mode: 'anonymous', customAuthorName: nickname };
  }, [authMode, nickname]);

  const canCurrentModeSubmit =
    authMode === 'anonymous' || (authMode === 'google' && Boolean(googleUser?.emailVerified));

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const errMsg = validateFeedbackInput(newTitle, newContent, newCategory);
    if (errMsg) {
      setFormError(errMsg);
      return;
    }
    setSubmittingPost(true);
    try {
      const createdId = await createFeedbackPost({
        title: newTitle,
        content: newContent,
        category: newCategory,
        identity: currentIdentity,
      });
      setNewTitle('');
      setNewContent('');
      setComposeOpen(false);
      setCategoryFilter('all');
      setSortBy('latest');
      setSelectedPostId(createdId);
    } catch (err) {
      setFormError(getFriendlyFirebaseError(err));
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleStartEdit = (post: FeedbackPost) => {
    setEditingPostId(post.id);
    setEditCategory(post.category);
    setEditTitle(post.title);
    setEditContent(post.content);
    setActionError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPostId) return;
    const errMsg = validateFeedbackInput(editTitle, editContent, editCategory);
    if (errMsg) {
      setActionError(errMsg);
      return;
    }
    setSavingEdit(true);
    setActionError(null);
    try {
      await updateFeedbackPost(editingPostId, {
        title: editTitle,
        content: editContent,
        category: editCategory,
      });
      setEditingPostId(null);
    } catch (err) {
      setActionError(getFriendlyFirebaseError(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeletePost = async (post: FeedbackPost) => {
    setActionError(null);
    try {
      await deleteFeedbackPost(post.id);
      if (selectedPostId === post.id) {
        setSelectedPostId(null);
      }
    } catch (err) {
      setActionError(getFriendlyFirebaseError(err));
    }
  };

  const handleStatusChange = async (postId: string, nextStatus: FeedbackStatus) => {
    setActionError(null);
    try {
      await updateFeedbackStatus(postId, nextStatus);
    } catch (err) {
      setActionError(getFriendlyFirebaseError(err));
    }
  };

  const handleToggleUpvote = async (post: FeedbackPost) => {
    if (!googleUser?.emailVerified) {
      setActionError('附議投票需先以 Google 帳號登入');
      return;
    }
    setTogglingVoteId(post.id);
    setActionError(null);
    const current = Boolean(upvotedMap[post.id]);
    try {
      const next = await toggleFeedbackUpvote(post.id, current);
      setUpvotedMap((prev) => ({ ...prev, [post.id]: next }));
    } catch (err) {
      setActionError(getFriendlyFirebaseError(err));
    } finally {
      setTogglingVoteId(null);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPost) return;
    setActionError(null);
    const errMsg = validateCommentInput(commentText);
    if (errMsg) {
      setActionError(errMsg);
      return;
    }
    setSubmittingComment(true);
    try {
      await addFeedbackComment(selectedPost.id, {
        content: commentText,
        identity: currentIdentity,
      });
      setCommentText('');
    } catch (err) {
      setActionError(getFriendlyFirebaseError(err));
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (feedbackId: string, commentId: string) => {
    setActionError(null);
    try {
      await deleteFeedbackComment(feedbackId, commentId);
    } catch (err) {
      setActionError(getFriendlyFirebaseError(err));
    }
  };

  if (!open) return null;

  const renderAuthorModeSelector = (compact = false) => (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setAuthMode('anonymous');
              setFormError(null);
              setActionError(null);
            }}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              authMode === 'anonymous'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            匿名留言（無須登入）
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode('google');
              setFormError(null);
              setActionError(null);
            }}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              authMode === 'google'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Google 登入
          </button>
        </div>

        {!compact && (
          <input
            type="text"
            value={nickname}
            maxLength={AUTHOR_NAME_MAX}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={authMode === 'anonymous' ? '匿名暱稱（選填）' : '顯示暱稱（選填）'}
            className="w-36 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-slate-500"
          />
        )}
      </div>

      {authMode === 'anonymous' && (
        <div className="flex items-center gap-1.5 text-[11px] text-amber-800">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>
            匿名模式無須登入即可留言或評論；公開與創作者可見時間較短，將於 {ANONYMOUS_RETENTION_HOURS}{' '}
            小時後自動失效。
          </span>
        </div>
      )}

      {authMode === 'google' && !googleUser?.emailVerified && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>Google 登入可長期保留留言，並支援編輯、刪除與附議投票。</span>
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={authBusy}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{authBusy ? '登入中...' : 'Google 登入'}</span>
          </button>
        </div>
      )}

      {authMode === 'google' && googleUser?.emailVerified && (
        <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            已登入 Google：{normalizePublicDisplayName(nickname || googleUser.displayName, '城市規劃師')} · 長期保留
          </span>
          <button
            type="button"
            onClick={handleGoogleSignOut}
            disabled={authBusy}
            className="text-xs text-slate-500 hover:text-slate-900 whitespace-nowrap cursor-pointer"
          >
            登出 Google
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-xs p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-[min(88vh,780px)] bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col text-slate-900">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 shrink-0 bg-white">
          <div>
            <h2 id="feedback-modal-title" className="text-lg font-bold tracking-tight text-slate-950">
              玩家意見箱
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              支援匿名訪客（24 小時短時效）與 Google 帳號登入留言及互相評論
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-xs text-slate-600 flex items-center gap-1.5 whitespace-nowrap">
              <UserRound className="w-3.5 h-3.5 text-slate-400" />
              <span>
                {authMode === 'google' && googleUser?.emailVerified
                  ? normalizePublicDisplayName(nickname || googleUser.displayName, '城市規劃師')
                  : '匿名訪客模式'}
              </span>
            </span>

            {googleUser?.emailVerified ? (
              <button
                type="button"
                onClick={handleGoogleSignOut}
                disabled={authBusy}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>登出 Google</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authBusy}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Google 登入</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="關閉意見箱"
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body Split */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[1.05fr_1.15fr] divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {/* Left Pane: Filters, New Feedback Composer & Post List */}
          <div className="flex flex-col min-h-0 bg-white">
            {/* Toolbar */}
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  全部
                </button>
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {FEEDBACK_CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setSortBy('latest')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      sortBy === 'latest'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    最新
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortBy('top')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      sortBy === 'top'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    熱門
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setComposeOpen((prev) => !prev);
                    setFormError(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{composeOpen ? '收起表單' : '提交意見'}</span>
                </button>
              </div>
            </div>

            {/* Expandable Compose Form */}
            {composeOpen && (
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 shrink-0 space-y-3">
                {renderAuthorModeSelector(false)}

                {canCurrentModeSubmit && (
                  <form onSubmit={handleCreatePost} className="space-y-3 pt-1">
                    <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg w-fit">
                      {CATEGORIES.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setNewCategory(cat)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            newCategory === cat
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {FEEDBACK_CATEGORY_LABELS[cat]}
                        </button>
                      ))}
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                        <span>標題</span>
                        <span className="tabular-nums">
                          {newTitle.trim().length} / {TITLE_MAX}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={newTitle}
                        maxLength={TITLE_MAX}
                        onChange={(e) => setNewTitle(e.target.value)}
                        placeholder="簡述您的建議或發現的問題"
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-slate-500"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                        <span>詳細說明</span>
                        <span className="tabular-nums">
                          {newContent.trim().length} / {CONTENT_MAX}
                        </span>
                      </div>
                      <textarea
                        rows={3}
                        value={newContent}
                        maxLength={CONTENT_MAX}
                        onChange={(e) => setNewContent(e.target.value)}
                        placeholder="補充情境、期待改善方向或重現步驟..."
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-slate-500 resize-none"
                      />
                    </div>

                    {formError && <p className="text-xs text-rose-700 font-medium">{formError}</p>}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setComposeOpen(false)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap cursor-pointer"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        disabled={submittingPost}
                        className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-60"
                      >
                        {submittingPost ? '提交中...' : '送出意見'}
                      </button>
                    </div>
                  </form>
                )}

                {!canCurrentModeSubmit && formError && (
                  <p className="text-xs text-rose-700 font-medium">{formError}</p>
                )}
              </div>
            )}

            {/* Posts List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
              {loadingPosts ? (
                <div className="p-6 text-xs text-slate-500">正在載入玩家意見列表...</div>
              ) : listError ? (
                <div className="p-6 text-xs text-rose-700 leading-relaxed">{listError}</div>
              ) : filteredPosts.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700">目前尚無此分類的玩家意見</p>
                  <p className="text-xs text-slate-500">
                    點擊上方「提交意見」，可匿名或登入分享想法。
                  </p>
                </div>
              ) : (
                filteredPosts.map((post) => {
                  const isSelected = post.id === selectedPostId;
                  return (
                    <div
                      key={post.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedPostId(post.id);
                        setEditingPostId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedPostId(post.id);
                          setEditingPostId(null);
                        }
                      }}
                      className={`px-5 py-4 transition-colors cursor-pointer ${
                        isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>{FEEDBACK_CATEGORY_LABELS[post.category]}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            post.status === 'resolved'
                              ? 'text-emerald-700 font-medium'
                              : post.status === 'planned'
                              ? 'text-blue-700 font-medium'
                              : post.status === 'closed'
                              ? 'text-slate-500'
                              : 'text-slate-700'
                          }
                        >
                          {FEEDBACK_STATUS_LABELS[post.status]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[120px]">{post.authorName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{FEEDBACK_AUTH_PROVIDER_LABELS[post.authProvider]}</span>
                        {post.authProvider === 'anonymous' && post.expiresAtMs && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700 tabular-nums">
                              {formatRetentionRemaining(post.expiresAtMs)}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatTimeLabel(post.createdAtMs)}</span>
                      </div>

                      <h3 className="text-sm font-semibold text-slate-950 mt-1.5 leading-snug">
                        {post.title}
                      </h3>
                      <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                        {post.content}
                      </p>

                      <div className="flex items-center gap-4 mt-2.5 text-xs text-slate-500 tabular-nums">
                        <span className="flex items-center gap-1">
                          <ThumbsUp className="w-3.5 h-3.5" />
                          <span>附議 {post.upvoteCount}</span>
                        </span>
                        <span className="flex items-center gap-1">
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>{post.commentCount} 則評論</span>
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Selected Post Detail & Player Comments */}
          <div className="flex flex-col min-h-0 bg-slate-50/40">
            {!selectedPost ? (
              <div className="flex-1 flex items-center justify-center p-8 text-center text-xs text-slate-500">
                點選左側任一則玩家意見，即可查看完整內容與討論評論；亦可點擊「提交意見」直接新增建議。
              </div>
            ) : (
              <>
                <div className="px-6 py-5 border-b border-slate-200 bg-white shrink-0 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>{FEEDBACK_CATEGORY_LABELS[selectedPost.category]}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          selectedPost.status === 'resolved'
                            ? 'text-emerald-700 font-medium'
                            : selectedPost.status === 'planned'
                            ? 'text-blue-700 font-medium'
                            : 'text-slate-700 font-medium'
                        }
                      >
                        {FEEDBACK_STATUS_LABELS[selectedPost.status]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedPost.authorName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{FEEDBACK_AUTH_PROVIDER_LABELS[selectedPost.authProvider]}</span>
                      {selectedPost.authProvider === 'anonymous' && selectedPost.expiresAtMs && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 tabular-nums">
                            {formatRetentionRemaining(selectedPost.expiresAtMs)}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatTimeLabel(selectedPost.createdAtMs)}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      {googleUser?.emailVerified &&
                        selectedPost.authProvider === 'google' &&
                        googleUser.uid === selectedPost.authorId &&
                        selectedPost.status !== 'closed' && (
                          <button
                            type="button"
                            onClick={() => handleStartEdit(selectedPost)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                            title="編輯意見"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      {googleUser?.emailVerified &&
                        ((selectedPost.authProvider === 'google' &&
                          googleUser.uid === selectedPost.authorId &&
                          selectedPost.commentCount === 0) ||
                          isAdmin) && (
                          <button
                            type="button"
                            onClick={() => handleDeletePost(selectedPost)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                            title="刪除意見"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                    </div>
                  </div>

                  {editingPostId === selectedPost.id ? (
                    <form onSubmit={handleSaveEdit} className="space-y-2.5">
                      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
                        {CATEGORIES.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setEditCategory(cat)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                              editCategory === cat
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {FEEDBACK_CATEGORY_LABELS[cat]}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={editTitle}
                        maxLength={TITLE_MAX}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                      />
                      <textarea
                        rows={3}
                        value={editContent}
                        maxLength={CONTENT_MAX}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500 resize-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPostId(null)}
                          className="px-3 py-1 rounded-md border border-slate-200 text-xs font-medium text-slate-600 cursor-pointer"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          disabled={savingEdit}
                          className="px-3.5 py-1 rounded-md bg-slate-900 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>儲存變更</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <h3 className="text-base font-bold text-slate-950 leading-snug">
                        {selectedPost.title}
                      </h3>
                      <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed max-h-36 overflow-y-auto">
                        {selectedPost.content}
                      </p>
                    </>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <button
                      type="button"
                      disabled={togglingVoteId === selectedPost.id}
                      onClick={() => handleToggleUpvote(selectedPost)}
                      className={`px-3.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        upvotedMap[selectedPost.id]
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>
                        {upvotedMap[selectedPost.id] ? '已附議' : '附議'} · {selectedPost.upvoteCount}
                      </span>
                    </button>

                    {isAdmin && (
                      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        {STATUSES.map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => handleStatusChange(selectedPost.id, st)}
                            className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                              selectedPost.status === st
                                ? 'bg-white text-slate-950 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {FEEDBACK_STATUS_LABELS[st]}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Comments Thread */}
                <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
                  <div className="text-xs font-semibold text-slate-700 tabular-nums">
                    其他玩家評論（{comments.length}）
                  </div>

                  {loadingComments ? (
                    <div className="text-xs text-slate-500">正在載入評論...</div>
                  ) : comments.length === 0 ? (
                    <div className="text-xs text-slate-500 py-4">
                      目前還沒有玩家評論，可在下方匿名或登入帳號搶先留言交流！
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200/80">
                      {comments.map((cm) => (
                        <div key={cm.id} className="py-3 first:pt-0 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className="font-semibold text-slate-800">{cm.authorName}</span>
                              <span aria-hidden="true">·</span>
                              <span>{FEEDBACK_AUTH_PROVIDER_LABELS[cm.authProvider]}</span>
                              {cm.authProvider === 'anonymous' && cm.expiresAtMs && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-amber-700 tabular-nums">
                                    {formatRetentionRemaining(cm.expiresAtMs)}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">{formatTimeLabel(cm.createdAtMs)}</span>
                            </div>

                            {googleUser?.emailVerified &&
                              ((cm.authProvider === 'google' && googleUser.uid === cm.authorId) ||
                                isAdmin) && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteComment(selectedPost.id, cm.id)}
                                  className="text-xs text-slate-400 hover:text-rose-700 transition-colors cursor-pointer"
                                  title="刪除評論"
                                >
                                  刪除
                                </button>
                              )}
                          </div>
                          <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                            {cm.content}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Comment Input Bar */}
                <div className="px-6 py-3.5 border-t border-slate-200 bg-white shrink-0 space-y-2.5">
                  {renderAuthorModeSelector(true)}

                  {actionError && <p className="text-xs text-rose-700 font-medium">{actionError}</p>}

                  {canCurrentModeSubmit && (
                    <form onSubmit={handleSubmitComment} className="space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={nickname}
                          maxLength={AUTHOR_NAME_MAX}
                          onChange={(e) => setNickname(e.target.value)}
                          placeholder={authMode === 'anonymous' ? '匿名暱稱（選填）' : '顯示暱稱'}
                          className="w-32 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-slate-500"
                        />
                        <span className="text-[11px] text-slate-400 ml-auto tabular-nums">
                          {commentText.trim().length} / {COMMENT_MAX}
                        </span>
                      </div>
                      <div className="flex items-end gap-2">
                        <textarea
                          rows={2}
                          value={commentText}
                          maxLength={COMMENT_MAX}
                          onChange={(e) => setCommentText(e.target.value)}
                          placeholder={
                            authMode === 'anonymous'
                              ? '匿名輸入評論（免登入，保留 24 小時）...'
                              : '輸入您的評論或補充建議（長期保留）...'
                          }
                          className="flex-1 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-slate-500 resize-none"
                        />
                        <button
                          type="submit"
                          disabled={submittingComment}
                          className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{submittingComment ? '送出中' : '發表評論'}</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
