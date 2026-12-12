export type FeedbackCategory = 'suggestion' | 'bug' | 'balance' | 'map';
export type FeedbackStatus = 'open' | 'planned' | 'resolved' | 'closed';
export type FeedbackAuthProvider = 'anonymous' | 'google';

export const AUTHOR_NAME_MIN = 1;
export const AUTHOR_NAME_MAX = 40;
export const TITLE_MIN = 2;
export const TITLE_MAX = 80;
export const CONTENT_MIN = 4;
export const CONTENT_MAX = 1000;
export const COMMENT_MIN = 1;
export const COMMENT_MAX = 500;
export const ANONYMOUS_RETENTION_HOURS = 24;
export const ANONYMOUS_RETENTION_MS = ANONYMOUS_RETENTION_HOURS * 60 * 60 * 1000;
export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const ADMIN_EMAIL = 'lian1021209@gmail.com';

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  suggestion: '功能建議',
  bug: '問題回報',
  balance: '平衡調整',
  map: '地圖精度',
};

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  open: '討論中',
  planned: '規劃中',
  resolved: '已改善',
  closed: '已結案',
};

export const FEEDBACK_AUTH_PROVIDER_LABELS: Record<FeedbackAuthProvider, string> = {
  anonymous: '匿名訪客',
  google: 'Google 帳號',
};

export interface FeedbackPost {
  id: string;
  authorId: string;
  authorName: string;
  authProvider: FeedbackAuthProvider;
  category: FeedbackCategory;
  title: string;
  content: string;
  visibility: 'public';
  status: FeedbackStatus;
  commentCount: number;
  upvoteCount: number;
  lastCommentId?: string;
  lastRemovedCommentId?: string;
  expiresAtMs?: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface FeedbackComment {
  id: string;
  feedbackId: string;
  authorId: string;
  authorName: string;
  authProvider: FeedbackAuthProvider;
  content: string;
  visibility: 'public';
  expiresAtMs?: number | null;
  createdAtMs: number;
}

export function normalizePublicDisplayName(
  rawName: string | null | undefined,
  fallback = '匿名訪客'
): string {
  const cleaned = (rawName ?? '').trim().replace(/\s+/g, ' ');
  if (cleaned.length >= AUTHOR_NAME_MIN) {
    return cleaned.slice(0, AUTHOR_NAME_MAX);
  }
  return fallback;
}

export function isFeedbackExpired(
  item: { authProvider: FeedbackAuthProvider; expiresAtMs?: number | null },
  nowMs = Date.now()
): boolean {
  return (
    item.authProvider === 'anonymous' &&
    typeof item.expiresAtMs === 'number' &&
    item.expiresAtMs <= nowMs
  );
}

export function formatRetentionRemaining(expiresAtMs: number, nowMs = Date.now()): string {
  const diffMs = expiresAtMs - nowMs;
  if (diffMs <= 0) return '已過期';
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `剩餘 ${mins} 分鐘`;
  const hrs = Math.ceil(mins / 60);
  return `剩餘 ${hrs} 小時`;
}

export function validateFeedbackInput(
  title: string,
  content: string,
  category: FeedbackCategory
): string | null {
  const t = title.trim();
  const c = content.trim();
  if (t.length < TITLE_MIN) {
    return `標題至少需要 ${TITLE_MIN} 個字`;
  }
  if (t.length > TITLE_MAX) {
    return `標題不可超過 ${TITLE_MAX} 個字`;
  }
  if (c.length < CONTENT_MIN) {
    return `內容至少需要 ${CONTENT_MIN} 個字`;
  }
  if (c.length > CONTENT_MAX) {
    return `內容不可超過 ${CONTENT_MAX} 個字`;
  }
  if (!(category in FEEDBACK_CATEGORY_LABELS)) {
    return '無效的意見分類';
  }
  return null;
}

export function validateCommentInput(content: string): string | null {
  const c = content.trim();
  if (c.length < COMMENT_MIN) {
    return '請輸入評論內容';
  }
  if (c.length > COMMENT_MAX) {
    return `評論不可超過 ${COMMENT_MAX} 個字`;
  }
  return null;
}
