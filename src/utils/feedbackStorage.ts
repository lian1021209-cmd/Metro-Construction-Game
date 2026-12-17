export type FeedbackCategory = 'suggestion' | 'bug' | 'blueprint';

export interface FeedbackEntry {
  id: string;
  category: FeedbackCategory;
  nickname: string;
  content: string;
  blueprintCode?: string;
  cityLabel?: string;
  createdAt: number;
  deliveryStatus: 'local-only' | 'webhook-sent' | 'webhook-fallback';
}

export const FEEDBACK_STORAGE_KEY = 'metroforge_feedback_board_v1';

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  suggestion: '功能建议',
  bug: 'Bug 回报',
  blueprint: '分享我的蓝图代码',
};

export function loadFeedbackEntries(): FeedbackEntry[] {
  try {
    const raw = window.localStorage.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is FeedbackEntry =>
        Boolean(item) &&
        typeof (item as FeedbackEntry).id === 'string' &&
        typeof (item as FeedbackEntry).content === 'string'
    );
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
  const next = [entry, ...current].slice(0, 50);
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
    const envObj = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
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
      reason: '外部接口暂不可达，已自动保存至本地留言板（可一键复制报告发送给作者）。',
    };
  }
}
