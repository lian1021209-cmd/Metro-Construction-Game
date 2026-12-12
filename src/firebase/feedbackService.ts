import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './client';
import {
  ADMIN_EMAIL,
  ANONYMOUS_RETENTION_MS,
  COMMENT_MAX,
  CONTENT_MAX,
  FeedbackAuthProvider,
  FeedbackCategory,
  FeedbackComment,
  FeedbackPost,
  FeedbackStatus,
  ID_PATTERN,
  isFeedbackExpired,
  normalizePublicDisplayName,
  TITLE_MAX,
  validateCommentInput,
  validateFeedbackInput,
} from './feedbackSchema';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function toOptionalMillis(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return null;
}

function normalizeProvider(raw: unknown): FeedbackAuthProvider {
  if (raw === 'anonymous' || raw === 'google') {
    return raw;
  }
  return 'google';
}

function mapFeedbackDoc(id: string, data: Record<string, unknown>): FeedbackPost {
  return {
    id,
    authorId: String(data.authorId ?? ''),
    authorName: String(data.authorName ?? '玩家'),
    authProvider: normalizeProvider(data.authProvider),
    category: (data.category as FeedbackCategory) ?? 'suggestion',
    title: String(data.title ?? ''),
    content: String(data.content ?? ''),
    visibility: 'public',
    status: (data.status as FeedbackStatus) ?? 'open',
    commentCount: typeof data.commentCount === 'number' ? data.commentCount : 0,
    upvoteCount: typeof data.upvoteCount === 'number' ? data.upvoteCount : 0,
    lastCommentId: typeof data.lastCommentId === 'string' ? data.lastCommentId : undefined,
    lastRemovedCommentId:
      typeof data.lastRemovedCommentId === 'string' ? data.lastRemovedCommentId : undefined,
    expiresAtMs: toOptionalMillis(data.expiresAt),
    createdAtMs: toMillis(data.createdAt),
    updatedAtMs: toMillis(data.updatedAt),
  };
}

function mapCommentDoc(id: string, data: Record<string, unknown>): FeedbackComment {
  return {
    id,
    feedbackId: String(data.feedbackId ?? ''),
    authorId: String(data.authorId ?? ''),
    authorName: String(data.authorName ?? '玩家'),
    authProvider: normalizeProvider(data.authProvider),
    content: String(data.content ?? ''),
    visibility: 'public',
    expiresAtMs: toOptionalMillis(data.expiresAt),
    createdAtMs: toMillis(data.createdAt),
  };
}

function getOrCreateAnonymousGuestId(): string {
  const key = 'metroforge_guest_id';
  if (typeof window !== 'undefined') {
    const existing = window.sessionStorage.getItem(key);
    if (existing && /^guest_[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(12);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const created = `guest_${hex}`;
    window.sessionStorage.setItem(key, created);
    return created;
  }
  return `guest_${Date.now()}_anon`;
}

export function isFirebaseAdminUser(user: User | null): boolean {
  return Boolean(user && user.emailVerified && user.email === ADMIN_EMAIL);
}

export function subscribeFirebaseAuth(
  cb: (state: { ready: boolean; user: User | null }) => void
): Unsubscribe {
  return onAuthStateChanged(auth, (user) => {
    cb({ ready: true, user });
  });
}

export async function signInPlayerWithGoogle(): Promise<User | null> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutPlayer(): Promise<void> {
  await signOut(auth);
}

export async function fetchPublicFeedbackPosts(maxCount = 60): Promise<FeedbackPost[]> {
  const path = 'feedback';
  try {
    const q = query(
      collection(db, path),
      where('visibility', '==', 'public'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    const now = Date.now();
    const list = snap.docs
      .map((d) => mapFeedbackDoc(d.id, d.data() as Record<string, unknown>))
      .filter((item) => !isFeedbackExpired(item, now));
    list.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribePublicFeedbackPosts(
  maxCount: number,
  onPosts: (posts: FeedbackPost[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'feedback';
  const q = query(
    collection(db, path),
    where('visibility', '==', 'public'),
    limit(maxCount)
  );
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const list = snap.docs
        .map((d) => mapFeedbackDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item) => !isFeedbackExpired(item, now));
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onPosts(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeFeedbackComments(
  feedbackId: string,
  maxCount: number,
  onComments: (comments: FeedbackComment[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!ID_PATTERN.test(feedbackId)) {
    onComments([]);
    return () => {};
  }
  const path = `feedback/${feedbackId}/comments`;
  const q = query(
    collection(db, 'feedback', feedbackId, 'comments'),
    where('visibility', '==', 'public'),
    limit(maxCount)
  );
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const list = snap.docs
        .map((d) => mapCommentDoc(d.id, d.data() as Record<string, unknown>))
        .filter((item) => !isFeedbackExpired(item, now));
      list.sort((a, b) => a.createdAtMs - b.createdAtMs);
      onComments(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function checkUserUpvotedFeedback(feedbackId: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !ID_PATTERN.test(feedbackId)) return false;
  const path = `feedback/${feedbackId}/upvotes/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'feedback', feedbackId, 'upvotes', user.uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface FeedbackAuthorIdentity {
  mode: 'anonymous' | 'google';
  customAuthorName?: string;
}

function resolvePostAuthor(identity: FeedbackAuthorIdentity): {
  authProvider: FeedbackAuthProvider;
  authorId: string;
  authorName: string;
  expiresAt?: Timestamp;
} {
  if (identity.mode === 'anonymous') {
    return {
      authProvider: 'anonymous',
      authorId: getOrCreateAnonymousGuestId(),
      authorName: normalizePublicDisplayName(identity.customAuthorName, '匿名訪客'),
      expiresAt: Timestamp.fromMillis(Date.now() + ANONYMOUS_RETENTION_MS),
    };
  }
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('請先以 Google 帳號登入後再提交');
  }
  return {
    authProvider: 'google',
    authorId: user.uid,
    authorName: normalizePublicDisplayName(
      identity.customAuthorName || user.displayName,
      '城市規劃師'
    ),
  };
}

export async function createFeedbackPost(input: {
  title: string;
  content: string;
  category: FeedbackCategory;
  identity: FeedbackAuthorIdentity;
}): Promise<string> {
  const validationError = validateFeedbackInput(input.title, input.content, input.category);
  if (validationError) {
    throw new Error(validationError);
  }

  const author = resolvePostAuthor(input.identity);
  const path = 'feedback';
  const safeTitle = input.title.trim().slice(0, TITLE_MAX);
  const safeContent = input.content.trim().slice(0, CONTENT_MAX);

  try {
    const docRef = await addDoc(collection(db, path), {
      authorId: author.authorId,
      authorName: author.authorName,
      authProvider: author.authProvider,
      category: input.category,
      title: safeTitle,
      content: safeContent,
      visibility: 'public',
      status: 'open',
      commentCount: 0,
      upvoteCount: 0,
      ...(author.expiresAt ? { expiresAt: author.expiresAt } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFeedbackPost(
  feedbackId: string,
  input: { title: string; content: string; category: FeedbackCategory }
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('僅限 Google 登入作者修改自己提交的意見');
  }
  if (!ID_PATTERN.test(feedbackId)) {
    throw new Error('無效的意見識別碼');
  }
  const validationError = validateFeedbackInput(input.title, input.content, input.category);
  if (validationError) {
    throw new Error(validationError);
  }

  const path = `feedback/${feedbackId}`;
  try {
    await updateDoc(doc(db, 'feedback', feedbackId), {
      title: input.title.trim().slice(0, TITLE_MAX),
      content: input.content.trim().slice(0, CONTENT_MAX),
      category: input.category,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateFeedbackStatus(
  feedbackId: string,
  status: FeedbackStatus
): Promise<void> {
  const user = auth.currentUser;
  if (!isFirebaseAdminUser(user)) {
    throw new Error('僅管理員可變更意見處理狀態');
  }
  if (!ID_PATTERN.test(feedbackId)) {
    throw new Error('無效的意見識別碼');
  }
  const path = `feedback/${feedbackId}`;
  try {
    await updateDoc(doc(db, 'feedback', feedbackId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFeedbackPost(feedbackId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('僅 Google 登入作者或管理員可刪除意見');
  }
  if (!ID_PATTERN.test(feedbackId)) {
    throw new Error('無效的意見識別碼');
  }
  const path = `feedback/${feedbackId}`;
  try {
    await deleteDoc(doc(db, 'feedback', feedbackId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addFeedbackComment(
  feedbackId: string,
  input: { content: string; identity: FeedbackAuthorIdentity }
): Promise<string> {
  if (!ID_PATTERN.test(feedbackId)) {
    throw new Error('無效的意見識別碼');
  }
  const validationError = validateCommentInput(input.content);
  if (validationError) {
    throw new Error(validationError);
  }

  const author = resolvePostAuthor(input.identity);
  const commentRef = doc(collection(db, 'feedback', feedbackId, 'comments'));
  const path = `feedback/${feedbackId}/comments/${commentRef.id}`;
  const safeContent = input.content.trim().slice(0, COMMENT_MAX);

  try {
    const batch = writeBatch(db);
    batch.set(commentRef, {
      feedbackId,
      authorId: author.authorId,
      authorName: author.authorName,
      authProvider: author.authProvider,
      content: safeContent,
      visibility: 'public',
      ...(author.expiresAt ? { expiresAt: author.expiresAt } : {}),
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'feedback', feedbackId), {
      commentCount: increment(1),
      lastCommentId: commentRef.id,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return commentRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFeedbackComment(feedbackId: string, commentId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('僅 Google 登入作者或管理員可刪除評論');
  }
  if (!ID_PATTERN.test(feedbackId) || !ID_PATTERN.test(commentId)) {
    throw new Error('無效的識別碼');
  }
  const path = `feedback/${feedbackId}/comments/${commentId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'feedback', feedbackId, 'comments', commentId));
    batch.update(doc(db, 'feedback', feedbackId), {
      commentCount: increment(-1),
      lastRemovedCommentId: commentId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleFeedbackUpvote(
  feedbackId: string,
  currentlyUpvoted: boolean
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('請先以 Google 帳號登入才能附議投票');
  }
  if (!ID_PATTERN.test(feedbackId)) {
    throw new Error('無效的意見識別碼');
  }

  const voteRef = doc(db, 'feedback', feedbackId, 'upvotes', user.uid);
  const postRef = doc(db, 'feedback', feedbackId);
  const path = `feedback/${feedbackId}/upvotes/${user.uid}`;

  try {
    const batch = writeBatch(db);
    if (currentlyUpvoted) {
      batch.delete(voteRef);
      batch.update(postRef, { upvoteCount: increment(-1) });
    } else {
      batch.set(voteRef, {
        feedbackId,
        userId: user.uid,
        createdAt: serverTimestamp(),
      });
      batch.update(postRef, { upvoteCount: increment(1) });
    }
    await batch.commit();
    return !currentlyUpvoted;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
