import {
  collection,
  deleteDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  doc,
  Timestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';

/**
 * 自訂國內雲端留言板 REST API 基底網址（選填）：
 * - 留空（預設）時：自動使用內建 Firebase Firestore 雲端資料庫即時同步跨裝置 / 跨 IP 留言，並具備 5 秒逾時自動降級至本機待發清單。
 * - 若填入國內後端網址（例如 LeanCloud / 自建 Node API / 阿里雲・騰訊雲函式）：
 *   將優先透過標準 REST 端點 GET ${FEEDBACK_API_BASE}/messages 與 POST ${FEEDBACK_API_BASE}/messages 同步，確保大陸網路直連可用。
 */
export const FEEDBACK_API_BASE = '';

export const FEEDBACK_REQUEST_TIMEOUT_MS = 5000;
export const FEEDBACK_COLLECTION = 'feedbackEntries';
export const FEEDBACK_PENDING_STORAGE_KEY = 'metroforge_feedback_pending_v1';
export const FEEDBACK_LEGACY_STORAGE_KEY = 'metroforge_feedback_board_v1';

const FEEDBACK_QUERY_MIN_TIMESTAMP = Timestamp.fromMillis(
  Date.UTC(2020, 0, 1)
);

export type FeedbackCategory = 'suggestion' | 'bug' | 'blueprint';

export interface FeedbackEntry {
  id: string;
  category: FeedbackCategory;
  nickname: string;
  content: string;
  blueprintCode?: string;
  cityLabel?: string;
  createdAt: number;
  deliveryStatus: 'cloud-synced' | 'local-pending';
  source: 'cloud' | 'local';
}

export const FEEDBACK_LIMITS = {
  nicknameMax: 24,
  contentMax: 1000,
  blueprintMax: 100000,
  cityLabelMax: 40,
} as const;

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  suggestion: '建議',
  bug: 'Bug',
  blueprint: '藍圖分享',
};

export function generateFeedbackId(): string {
  return `fb-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

export function resolveFeedbackApiBase(): string {
  const inline = FEEDBACK_API_BASE.trim();
  let envBase = '';
  try {
    const envObj = (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env;
    envBase = (envObj?.VITE_FEEDBACK_API_BASE ?? '').trim();
  } catch {
    envBase = '';
  }

  const candidate = inline || envBase;
  if (!candidate) return '';

  if (candidate.startsWith('/')) {
    return candidate.replace(/\/+$/, '');
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return candidate.replace(/\/+$/, '');
    }
  } catch {
    return '';
  }
  return '';
}

function isValidCategory(value: unknown): value is FeedbackCategory {
  return value === 'suggestion' || value === 'bug' || value === 'blueprint';
}

function normalizeTimestampMs(value: unknown): number {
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
    return value > 0 && value < 1e11 ? value * 1000 : value;
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum)) {
      return asNum > 0 && asNum < 1e11 ? asNum * 1000 : asNum;
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return Date.now();
}

function normalizeCloudEntry(raw: unknown): FeedbackEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const content =
    typeof record.content === 'string'
      ? record.content.trim()
      : typeof record.message === 'string'
      ? record.message.trim()
      : '';
  if (!content) return null;

  const idCandidate =
    typeof record.id === 'string' && record.id.trim()
      ? record.id.trim()
      : typeof record.objectId === 'string' && record.objectId.trim()
      ? record.objectId.trim()
      : typeof record._id === 'string' && record._id.trim()
      ? record._id.trim()
      : generateFeedbackId();

  const nicknameCandidate =
    typeof record.nickname === 'string' && record.nickname.trim()
      ? record.nickname.trim().slice(0, FEEDBACK_LIMITS.nicknameMax)
      : '匿名規劃師';

  const blueprintCandidate =
    typeof record.blueprintCode === 'string' && record.blueprintCode.trim()
      ? record.blueprintCode.trim().slice(0, FEEDBACK_LIMITS.blueprintMax)
      : undefined;

  const cityCandidate =
    typeof record.cityLabel === 'string' && record.cityLabel.trim()
      ? record.cityLabel.trim().slice(0, FEEDBACK_LIMITS.cityLabelMax)
      : undefined;

  return {
    id: idCandidate,
    category: isValidCategory(record.category) ? record.category : 'suggestion',
    nickname: nicknameCandidate,
    content: content.slice(0, FEEDBACK_LIMITS.contentMax),
    ...(blueprintCandidate ? { blueprintCode: blueprintCandidate } : {}),
    ...(cityCandidate ? { cityLabel: cityCandidate } : {}),
    createdAt: normalizeTimestampMs(record.createdAt),
    deliveryStatus: 'cloud-synced',
    source: 'cloud',
  };
}

function extractEntriesArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  for (const key of ['messages', 'data', 'results', 'items', 'list']) {
    if (Array.isArray(obj[key])) {
      return obj[key] as unknown[];
    }
  }
  return [];
}

function isFirestorePermissionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'permission-denied' ||
    msg.toLowerCase().includes('missing or insufficient permissions')
  );
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export interface FetchCloudMessagesResult {
  ok: boolean;
  entries: FeedbackEntry[];
  reason?: string;
}

export function subscribeFirestoreFeedbackMessages(callbacks: {
  onSynced: (entries: FeedbackEntry[], fromServer: boolean) => void;
  onOfflineFallback: (reason: string) => void;
}): Unsubscribe {
  const q = query(
    collection(db, FEEDBACK_COLLECTION),
    where('createdAt', '>=', FEEDBACK_QUERY_MIN_TIMESTAMP),
    orderBy('createdAt', 'desc'),
    limit(60)
  );

  let settledServer = false;
  const timeoutTimer = window.setTimeout(() => {
    if (!settledServer) {
      callbacks.onOfflineFallback(
        '雲端連線超過 5 秒未回應，已自動切換為離線模式。'
      );
    }
  }, FEEDBACK_REQUEST_TIMEOUT_MS);

  const unsubscribe = onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const parsed: FeedbackEntry[] = [];
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data({ serverTimestamps: 'estimate' });
        const normalized = normalizeCloudEntry({
          id: docSnap.id,
          ...data,
        });
        if (normalized) {
          parsed.push(normalized);
        }
      }
      parsed.sort((a, b) => b.createdAt - a.createdAt);

      if (!snapshot.metadata.fromCache) {
        settledServer = true;
        window.clearTimeout(timeoutTimer);
        callbacks.onSynced(parsed, true);
      } else if (parsed.length > 0 && !settledServer) {
        callbacks.onSynced(parsed, false);
      }
    },
    (error) => {
      window.clearTimeout(timeoutTimer);
      if (isFirestorePermissionError(error)) {
        try {
          handleFirestoreError(error, OperationType.LIST, FEEDBACK_COLLECTION);
        } catch {
          // handleFirestoreError 已記錄結構化 JSON 診斷資訊；UI 層保持不崩潰並降級離線
        }
      }
      callbacks.onOfflineFallback(
        '雲端留言板暫時無法連線，已自動切換為離線模式。'
      );
    }
  );

  return () => {
    window.clearTimeout(timeoutTimer);
    unsubscribe();
  };
}

export async function fetchCloudFeedbackMessages(
  externalSignal?: AbortSignal
): Promise<FetchCloudMessagesResult> {
  const apiBase = resolveFeedbackApiBase();
  if (!apiBase) {
    // 預設直連內建 Firestore 進行單次主動刷新（含 5 秒逾時保護）
    const q = query(
      collection(db, FEEDBACK_COLLECTION),
      where('createdAt', '>=', FEEDBACK_QUERY_MIN_TIMESTAMP),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    try {
      const snapshot = await withTimeout(
        getDocs(q),
        FEEDBACK_REQUEST_TIMEOUT_MS,
        'Firestore 讀取逾時'
      );
      if (snapshot.metadata.fromCache && snapshot.empty) {
        return {
          ok: false,
          entries: [],
          reason: '目前無法連線至雲端伺服器，已切換為離線模式。',
        };
      }
      const entries: FeedbackEntry[] = [];
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data({ serverTimestamps: 'estimate' });
        const normalized = normalizeCloudEntry({ id: docSnap.id, ...data });
        if (normalized) entries.push(normalized);
      }
      entries.sort((a, b) => b.createdAt - a.createdAt);
      return { ok: true, entries };
    } catch (error) {
      if (isFirestorePermissionError(error)) {
        try {
          handleFirestoreError(error, OperationType.LIST, FEEDBACK_COLLECTION);
        } catch {
          // 降級處理避免崩潰
        }
      }
      return {
        ok: false,
        entries: [],
        reason: '雲端連線逾時或暫不可達，已自動切換為離線模式。',
      };
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FEEDBACK_REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(`${apiBase}/messages`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        entries: [],
        reason: `雲端服務回應異常（HTTP ${res.status}），已自動切換為離線模式。`,
      };
    }

    const json = (await res.json()) as unknown;
    const rawList = extractEntriesArray(json);
    const entries = rawList
      .map(normalizeCloudEntry)
      .filter((item): item is FeedbackEntry => item !== null)
      .sort((a, b) => b.createdAt - a.createdAt);

    return {
      ok: true,
      entries,
    };
  } catch {
    return {
      ok: false,
      entries: [],
      reason: timedOut
        ? '雲端連線超過 5 秒未回應，已自動切換為離線模式。'
        : '無法連線至雲端留言板，已自動切換為離線模式。',
    };
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export interface PostCloudMessageResult {
  ok: boolean;
  entry?: FeedbackEntry;
  reason?: string;
}

export async function postCloudFeedbackMessage(input: {
  id: string;
  category: FeedbackCategory;
  nickname: string;
  content: string;
  blueprintCode?: string;
  cityLabel?: string;
  createdAt: number;
}): Promise<PostCloudMessageResult> {
  const apiBase = resolveFeedbackApiBase();

  if (!apiBase) {
    const currentUser = auth.currentUser;
    const authorUid = currentUser?.uid ?? '';
    const authorVerified = Boolean(currentUser && currentUser.emailVerified);
    const docPath = `${FEEDBACK_COLLECTION}/${input.id}`;

    try {
      await withTimeout(
        setDoc(doc(db, FEEDBACK_COLLECTION, input.id), {
          category: input.category,
          nickname: input.nickname,
          content: input.content,
          blueprintCode: input.blueprintCode ?? '',
          cityLabel: input.cityLabel ?? '',
          visibility: 'public',
          authorUid,
          authorVerified,
          createdAt: serverTimestamp(),
        }),
        FEEDBACK_REQUEST_TIMEOUT_MS,
        '雲端送出超過 5 秒逾時，已保存至本機待發清單。'
      );

      return {
        ok: true,
        entry: {
          id: input.id,
          category: input.category,
          nickname: input.nickname,
          content: input.content,
          ...(input.blueprintCode ? { blueprintCode: input.blueprintCode } : {}),
          ...(input.cityLabel ? { cityLabel: input.cityLabel } : {}),
          createdAt: input.createdAt,
          deliveryStatus: 'cloud-synced',
          source: 'cloud',
        },
      };
    } catch (error) {
      if (isFirestorePermissionError(error)) {
        try {
          handleFirestoreError(error, OperationType.CREATE, docPath);
        } catch {
          // 保留結構化日誌並安全降級至本機待發
        }
      }
      return {
        ok: false,
        reason:
          error instanceof Error && error.message.includes('逾時')
            ? error.message
            : '雲端送出失敗或網路受限，已保存至本機待發清單。',
      };
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FEEDBACK_REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${apiBase}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        id: input.id,
        category: input.category,
        nickname: input.nickname,
        content: input.content,
        blueprintCode: input.blueprintCode ?? '',
        cityLabel: input.cityLabel ?? '',
        createdAt: input.createdAt,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        reason: `雲端送出失敗（HTTP ${res.status}），已保存至本機待發清單。`,
      };
    }

    let normalized: FeedbackEntry | null = null;
    try {
      const json = (await res.json()) as unknown;
      if (json && typeof json === 'object') {
        const obj = json as Record<string, unknown>;
        normalized = normalizeCloudEntry(obj.message ?? obj.data ?? obj);
      }
    } catch {
      normalized = null;
    }

    return {
      ok: true,
      entry: normalized ?? {
        id: input.id,
        category: input.category,
        nickname: input.nickname,
        content: input.content,
        ...(input.blueprintCode ? { blueprintCode: input.blueprintCode } : {}),
        ...(input.cityLabel ? { cityLabel: input.cityLabel } : {}),
        createdAt: input.createdAt,
        deliveryStatus: 'cloud-synced',
        source: 'cloud',
      },
    };
  } catch {
    return {
      ok: false,
      reason: timedOut
        ? '雲端送出超過 5 秒逾時，已保存至本機待發清單。'
        : '網路無法連線至雲端，已保存至本機待發清單。',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function loadLocalPendingFeedbackEntries(): FeedbackEntry[] {
  const collected: FeedbackEntry[] = [];
  const seen = new Set<string>();

  for (const key of [
    FEEDBACK_PENDING_STORAGE_KEY,
    FEEDBACK_LEGACY_STORAGE_KEY,
  ]) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.id !== 'string' || typeof rec.content !== 'string') {
          continue;
        }
        if (seen.has(rec.id)) continue;
        seen.add(rec.id);
        collected.push({
          id: rec.id,
          category: isValidCategory(rec.category) ? rec.category : 'suggestion',
          nickname:
            typeof rec.nickname === 'string' && rec.nickname.trim()
              ? rec.nickname.trim().slice(0, FEEDBACK_LIMITS.nicknameMax)
              : '匿名規劃師',
          content: rec.content.slice(0, FEEDBACK_LIMITS.contentMax),
          ...(typeof rec.blueprintCode === 'string' && rec.blueprintCode.trim()
            ? {
                blueprintCode: rec.blueprintCode
                  .trim()
                  .slice(0, FEEDBACK_LIMITS.blueprintMax),
              }
            : {}),
          ...(typeof rec.cityLabel === 'string' && rec.cityLabel.trim()
            ? {
                cityLabel: rec.cityLabel
                  .trim()
                  .slice(0, FEEDBACK_LIMITS.cityLabelMax),
              }
            : {}),
          createdAt: normalizeTimestampMs(rec.createdAt),
          deliveryStatus: 'local-pending',
          source: 'local',
        });
      }
    } catch {
      // 忽略受限的本地儲存讀取錯誤
    }
  }

  return collected.sort((a, b) => b.createdAt - a.createdAt);
}

export function saveLocalPendingFeedbackEntries(entries: FeedbackEntry[]): void {
  try {
    window.localStorage.setItem(
      FEEDBACK_PENDING_STORAGE_KEY,
      JSON.stringify(entries.slice(0, 50))
    );
    window.localStorage.removeItem(FEEDBACK_LEGACY_STORAGE_KEY);
  } catch {
    // 忽略本地儲存空間或權限限制
  }
}

export function appendLocalPendingFeedbackEntry(
  entry: FeedbackEntry
): FeedbackEntry[] {
  const current = loadLocalPendingFeedbackEntries();
  const next = [entry, ...current.filter((e) => e.id !== entry.id)].slice(
    0,
    50
  );
  saveLocalPendingFeedbackEntries(next);
  return next;
}

export function removeLocalPendingFeedbackEntry(id: string): FeedbackEntry[] {
  const next = loadLocalPendingFeedbackEntries().filter((e) => e.id !== id);
  saveLocalPendingFeedbackEntries(next);
  return next;
}

export function formatFeedbackCopyText(entry: FeedbackEntry): string {
  const timeText = new Date(entry.createdAt).toLocaleString('zh-TW', {
    hour12: false,
  });
  const lines = [
    `【MetroForge 玩家留言】`,
    `類型：${FEEDBACK_CATEGORY_LABELS[entry.category]}`,
    `暱稱：${entry.nickname || '匿名規劃師'}`,
    `城市：${entry.cityLabel || '未標註'}`,
    `時間：${timeText}`,
    `內容：${entry.content}`,
  ];
  if (entry.blueprintCode) {
    lines.push(`藍圖代碼：\n${entry.blueprintCode}`);
  }
  return lines.join('\n');
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 繼續嘗試傳統 execCommand 備援複製
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function deleteFirestoreFeedbackMessage(
  entryId: string
): Promise<void> {
  const safeId = entryId.trim();
  if (!safeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(safeId)) {
    throw new Error('無效的留言編號。');
  }
  const path = `${FEEDBACK_COLLECTION}/${safeId}`;
  try {
    await deleteDoc(doc(db, FEEDBACK_COLLECTION, safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

