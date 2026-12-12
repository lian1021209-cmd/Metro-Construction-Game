# Security Specification — Player Suggestion Box & Comments

## 1. Data Invariants
1. Every document in `/feedback/{feedbackId}` MUST use `authProvider in ['anonymous', 'google']` (`anonymous` requires `guest_*` authorId and 24h `expiresAt <= request.time + 25h`; `google` requires `authorId == request.auth.uid`, `email_verified == true`, and no `expiresAt`), contain no PII (`email`, `phone`, `address`), start with `status == 'open'`, `commentCount == 0`, `upvoteCount == 0`, `visibility == 'public'`, and server timestamps (`request.time`).
2. Every comment in `/feedback/{feedbackId}/comments/{commentId}` MUST reference an existing `public` parent `/feedback/{feedbackId}`, satisfy the same `anonymous` (24h `expiresAt`) or `google` (`request.auth.uid`) identity check, and atomically increment/decrement parent `commentCount` by `1` in the same `writeBatch` (`existsAfter` + `getAfter`).
3. Every upvote in `/feedback/{feedbackId}/upvotes/{userId}` MUST use `userId == request.auth.uid` as the document ID, reference an existing `public` parent `/feedback/{feedbackId}`, and atomically increment/decrement parent `upvoteCount` by `1` in the same `writeBatch`.
4. Non-admin users can only edit `title`, `content`, `category`, `updatedAt` of their own non-closed Google-authored posts; only verified admin (`lian1021209@gmail.com` with `email_verified == true` or `/admins/{uid}`) may change `status` or delete closed/moderated content.
5. List queries on `/feedback` and `/feedback/{feedbackId}/comments` enforce `resource.data.visibility == 'public'`; list/get on `/feedback/{feedbackId}/upvotes` is scoped to `resource.data.userId == request.auth.uid`.

## 2. "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Google Spoof**: Create `/feedback/f1` with `authProvider: "google"` and `request.auth == null`, or `authProvider: "anonymous"` without valid `guest_*` ID / 24h `expiresAt` (or expired / >25h `expiresAt`).
2. **Removed Provider Rejection**: Create `/feedback/f1` with `authProvider: "qq"` or `authProvider: "wechat"`.
3. **Identity Spoofing**: Create `/feedback/f1` with `authorId: "victim_uid"` != `request.auth.uid`.
4. **Ghost / Shadow Field Injection**: Create `/feedback/f1` with extra key `"isVerified": true` or `"role": "admin"`.
5. **Client Timestamp Forgery**: Create `/feedback/f1` with backdated `createdAt` (`timestamp != request.time`).
6. **Admin Spoof via Unverified Email**: Update `/feedback/f1` `status: "resolved"` with `email == "lian1021209@gmail.com"` and `email_verified == false`.
7. **Status Elevation by Author**: Author updates `/feedback/f1` setting `status: "planned"`.
8. **Terminal State Edit**: Author attempts to edit `title` on a post with `status == "closed"`.
9. **Oversized ID Poisoning**: Create `/feedback/{200-char-id}` or non-alphanumeric ID (`../bad`).
10. **Desynced Counter Manipulation**: Update `/feedback/f1` `upvoteCount: 999` or `commentCount: 5` directly without matching atomic subcollection batch write.
11. **Orphaned Comment**: Create `/feedback/missing_id/comments/c1` pointing to a non-existent parent feedback document.
12. **PII / Cross-User Upvote Enumeration**: List `/feedback/f1/upvotes` attempting to read another user's upvote document (`userId != request.auth.uid`).

## 3. Red Team Audit Summary
- Checked shadow field injection (`hasAll`/`hasOnly` on create + `affectedKeys().hasOnly(...)` on every update action branch).
- Verified `isValidFeedback(incoming())` wraps the entire `allow update` rule on `/feedback/{feedbackId}` and `authorId`/`createdAt`/`visibility` remain immutable.
- Verified zero blanket `allow read: if true;` or `allow list: if isSignedIn();` rules exist.
