import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';

export type FeedbackCategory = 'suggestion' | 'bug' | 'blueprint';

export interface FeedbackEntry {
  id: string;
  category: FeedbackCategory;
  nickname: string;
  content: string;
  blueprintCode?: string;
  cityLabel?: string;
  createdAt: number;
  deliveryStatus:
    | 'cloud-synced'
    | 'local-only'
    | 'webhook-sent'
    | 'webhook-fallback';
  source?: 'cloud' | 'local';
  authorUid?: string;
  authorVerified?: boolean;
}

export const FEEDBACK_STORAGE_KEY = 'metroforge_feedback_board_v1';
export const FEEDBACK_COLLECTION = 'feedbackEntries';
export const FEEDBACK_ADMIN_EMAIL = 'lian1021209@gmail.com';

export const FEEDBACK_LIMITS = {
  nicknameMax: 24,
  contentMax: 1000,
  blueprintMax: 100000,
  cityLabelMax: 40,
} as const;

const FEEDBACK_QUERY_MIN_TIMESTAMP = Timestamp.fromMillis(
  Date.UTC(2020, 0, 1)
);

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  suggestion: '功能建议',
  bug: 'Bug 回报',
  blueprint: '分享我的蓝图代码',
};

export function generateFeedbackDocId(): string {
  return `fb-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function isValidCategory(value: unknown): value is FeedbackCategory {
  return value === 'suggestion' || value === 'bug' || value === 'blueprint';
}

function resolveTimestampMs(value: unknown): number {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return Date.now();
}

export function subscribeCloudFeedbackEntries(
  onEntries: (entries: FeedbackEntry[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, FEEDBACK_COLLECTION),
    where('createdAt', '>=', FEEDBACK_QUERY_MIN_TIMESTAMP),
    orderBy('createdAt', 'desc'),
    limit(60)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const entries: FeedbackEntry[] = [];
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data({ serverTimestamps: 'estimate' });
        if (typeof data.content !== 'string' || !data.content.trim()) continue;
        entries.push({
          id: docSnap.id,
          category: isValidCategory(data.category) ? data.category : 'suggestion',
          nickname:
            typeof data.nickname === 'string' && data.nickname.trim()
              ? data.nickname.trim()
              : '匿名规划师',
          content: data.content,
          ...(typeof data.blueprintCode === 'string' && data.blueprintCode.trim()
            ? { blueprintCode: data.blueprintCode }
            : {}),
          ...(typeof data.cityLabel === 'string' && data.cityLabel.trim()
            ? { cityLabel: data.cityLabel }
            : {}),
          createdAt: resolveTimestampMs(data.createdAt),
          deliveryStatus: 'cloud-synced',
          source: 'cloud',
          authorUid: typeof data.authorUid === 'string' ? data.authorUid : '',
          authorVerified: Boolean(data.authorVerified),
        });
      }
      entries.sort((a, b) => b.createdAt - a.createdAt);
      onEntries(entries);
    },
    (error) => {
      onError(error);
      handleFirestoreError(error, OperationType.LIST, FEEDBACK_COLLECTION);
    }
  );
}

export async function createCloudFeedbackEntry(input: {
  id: string;
  category: FeedbackCategory;
  nickname: string;
  content: string;
  blueprintCode?: string;
  cityLabel?: string;
}): Promise<FeedbackEntry> {
  const sanitizedNickname = (input.nickname.trim() || '匿名规划师').slice(
    0,
    FEEDBACK_LIMITS.nicknameMax
  );
  const sanitizedContent = input.content
    .trim()
    .slice(0, FEEDBACK_LIMITS.contentMax);
  const sanitizedBlueprint = (input.blueprintCode ?? '')
    .trim()
    .slice(0, FEEDBACK_LIMITS.blueprintMax);
  const sanitizedCity = (input.cityLabel ?? '')
    .trim()
    .slice(0, FEEDBACK_LIMITS.cityLabelMax);

  const currentUser = auth.currentUser;
  const authorUid = currentUser?.uid ?? '';
  const authorVerified = Boolean(currentUser && currentUser.emailVerified);

  const docPath = `${FEEDBACK_COLLECTION}/${input.id}`;
  try {
    await setDoc(doc(db, FEEDBACK_COLLECTION, input.id), {
      category: input.category,
      nickname: sanitizedNickname,
      content: sanitizedContent,
      blueprintCode: sanitizedBlueprint,
      cityLabel: sanitizedCity,
      visibility: 'public',
      authorUid,
      authorVerified,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }

  return {
    id: input.id,
    category: input.category,
    nickname: sanitizedNickname,
    content: sanitizedContent,
    ...(sanitizedBlueprint ? { blueprintCode: sanitizedBlueprint } : {}),
    ...(sanitizedCity ? { cityLabel: sanitizedCity } : {}),
    createdAt: Date.now(),
    deliveryStatus: 'cloud-synced',
    source: 'cloud',
    authorUid,
    authorVerified,
  };
}

export async function deleteCloudFeedbackEntry(entryId: string): Promise<void> {
  const docPath = `${FEEDBACK_COLLECTION}/${entryId}`;
  try {
    await deleteDoc(doc(db, FEEDBACK_COLLECTION, entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export function loadFeedbackEntries(): FeedbackEntry[] {
  try {
    const raw = window.localStorage.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is FeedbackEntry =>
          Boolean(item) &&
          typeof (item as FeedbackEntry).id === 'string' &&
          typeof (item as FeedbackEntry).content === 'string'
      )
      .map((item) => ({
        ...item,
        source: item.source ?? 'local',
      }));
  } catch {
    return [];
  }
}

export function saveFeedbackEntries(entries: FeedbackEntry[]): void {
  try {
    window.localStorage.setItem(
      FEEDBACK_STORAGE_KEY,
      JSON.stringify(entries.slice(0, 50))
    );
  } catch {
    // 静默忽略浏览器存储受限环境
  }
}

export function appendFeedbackEntry(entry: FeedbackEntry): FeedbackEntry[] {
  const current = loadFeedbackEntries();
  const next = [entry, ...current.filter((e) => e.id !== entry.id)].slice(
    0,
    50
  );
  saveFeedbackEntries(next);
  return next;
}

export function deleteFeedbackEntry(id: string): FeedbackEntry[] {
  const next = loadFeedbackEntries().filter((e) => e.id !== id);
  saveFeedbackEntries(next);
  return next;
}

export function formatFeedbackCopyReport(entry: FeedbackEntry): string {
  const timeText = new Date(entry.createdAt).toLocaleString('zh-CN');
  const lines = [
    `【MetroForge 玩家留言报告】`,
    `类型：${FEEDBACK_CATEGORY_LABELS[entry.category]}`,
    `昵称：${entry.nickname || '匿名规划师'}`,
    `城市：${entry.cityLabel || '未标注'}`,
    `时间：${timeText}`,
    `内容：${entry.content}`,
  ];
  if (entry.blueprintCode) {
    lines.push(`蓝图 JSON 代码：\n${entry.blueprintCode}`);
  }
  return lines.join('\n');
}

export function getDefaultFeedbackWebhookUrl(): string {
  try {
    const envObj = (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env;
    return (envObj?.VITE_FEEDBACK_WEBHOOK_URL ?? '').trim();
  } catch {
    return '';
  }
}

export async function submitFeedbackWebhook(
  entry: FeedbackEntry,
  customWebhookUrl?: string
): Promise<{ sent: boolean; reason?: string }> {
  const targetUrl = (customWebhookUrl ?? getDefaultFeedbackWebhookUrl()).trim();
  if (!targetUrl) {
    return {
      sent: false,
      reason: '未配置外部 Webhook 接口，已自动保存至本地留言板。',
    };
  }

  try {
    const parsedUrl = new URL(targetUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return {
        sent: false,
        reason: 'Webhook 地址格式无效，已自动保存至本地留言板。',
      };
    }
  } catch {
    return {
      sent: false,
      reason: 'Webhook 地址格式无效，已自动保存至本地留言板。',
    };
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        app: 'MetroForge',
        id: entry.id,
        category: entry.category,
        categoryLabel: FEEDBACK_CATEGORY_LABELS[entry.category],
        nickname: entry.nickname,
        cityLabel: entry.cityLabel,
        content: entry.content,
        blueprintCode: entry.blueprintCode,
        createdAt: entry.createdAt,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (res.ok) {
      return { sent: true };
    }
    return {
      sent: false,
      reason: `外部接口返回状态 ${res.status}，已自动保存至本地留言板。`,
    };
  } catch {
    return {
      sent: false,
      reason:
        '外部接口暂不可达，已自动保存至本地留言板（可一键复制报告发送给作者）。',
    };
  }
}
