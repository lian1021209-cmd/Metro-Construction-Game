import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Session signing key from env, with ephemeral CSPRNG fallback held only in memory.
const SESSION_SECRET: Buffer = process.env.ADMIN_SESSION_SECRET?.trim()
  ? crypto.createHash('sha256').update(process.env.ADMIN_SESSION_SECRET.trim()).digest()
  : crypto.randomBytes(32);

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const RATE_LIMIT_MAX_FAILS = 8;

interface ClaimedAdminCredential {
  salt: string;
  hash: Buffer;
  claimedAt: number;
}

interface AdminSessionPayload {
  role: 'admin';
  jti: string;
  iat: number;
  exp: number;
  src: 'env' | 'claimed';
}

interface RateBucket {
  fails: number;
  resetAt: number;
}

// First-run fallback hash stored only in server memory (never plaintext, overridden whenever ADMIN_PASSCODE is set).
let claimedCredential: ClaimedAdminCredential | null = null;
const revokedJtis = new Map<string, number>();
const failedAttempts = new Map<string, RateBucket>();

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

function getActiveSource(): 'env' | 'claimed' | 'none' {
  if (getEnvPasscode().length > 0) return 'env';
  if (claimedCredential !== null) return 'claimed';
  return 'none';
}

function hashPasswordScrypt(password: string, saltHex: string): Buffer {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
}

function verifyPasscodeConstantTime(candidate: string, envPasscode: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envPasscode).digest();
  return crypto.timingSafeEqual(a, b);
}

function verifyClaimedPassword(candidate: string): boolean {
  if (!claimedCredential) return false;
  const derived = hashPasswordScrypt(candidate, claimedCredential.salt);
  if (derived.length !== claimedCredential.hash.length) return false;
  return crypto.timingSafeEqual(derived, claimedCredential.hash);
}

function signSessionToken(payload: AdminSessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function pruneRevokedTokens(): void {
  const now = Date.now();
  for (const [jti, exp] of revokedJtis.entries()) {
    if (exp <= now) revokedJtis.delete(jti);
  }
}

function verifySessionToken(rawToken: string): AdminSessionPayload | null {
  if (!rawToken || rawToken.length > 1024) return null;
  const dotIdx = rawToken.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== rawToken.lastIndexOf('.')) return null;

  const encoded = rawToken.slice(0, dotIdx);
  const sigB64 = rawToken.slice(dotIdx + 1);
  if (!encoded || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  if (
    obj.role !== 'admin' ||
    typeof obj.jti !== 'string' ||
    typeof obj.iat !== 'number' ||
    typeof obj.exp !== 'number' ||
    (obj.src !== 'env' && obj.src !== 'claimed')
  ) {
    return null;
  }
  if (obj.exp <= Date.now()) return null;

  pruneRevokedTokens();
  if (revokedJtis.has(obj.jti)) return null;

  // If ADMIN_PASSCODE is configured via env, reject old tokens issued under claimed fallback.
  const activeSource = getActiveSource();
  if (activeSource === 'env' && obj.src !== 'env') return null;
  if (activeSource === 'none') return null;

  return {
    role: 'admin',
    jti: obj.jti,
    iat: obj.iat,
    exp: obj.exp,
    src: obj.src,
  };
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return '';
  if (!header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

function getClientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function isRateLimited(clientKey: string): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = failedAttempts.get(clientKey);
  if (!bucket || bucket.resetAt <= now) {
    if (bucket) failedAttempts.delete(clientKey);
    return { limited: false, retryAfterSec: 0 };
  }
  if (bucket.fails >= RATE_LIMIT_MAX_FAILS) {
    return {
      limited: true,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  return { limited: false, retryAfterSec: 0 };
}

function recordFailedAttempt(clientKey: string): void {
  const now = Date.now();
  const bucket = failedAttempts.get(clientKey);
  if (!bucket || bucket.resetAt <= now) {
    failedAttempts.set(clientKey, { fails: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    bucket.fails += 1;
  }
}

function clearFailedAttempts(clientKey: string): void {
  failedAttempts.delete(clientKey);
}

function issueSession(source: 'env' | 'claimed'): { token: string; expiresAt: number; source: 'env' | 'claimed' } {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload: AdminSessionPayload = {
    role: 'admin',
    jti: crypto.randomBytes(16).toString('hex'),
    iat: now,
    exp: expiresAt,
    src: source,
  };
  return {
    token: signSessionToken(payload),
    expiresAt,
    source,
  };
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: '管理員驗證已失效或未登入。' });
    return;
  }
  res.locals.adminSession = payload;
  next();
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.use('/api/admin', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.get('/api/admin/status', (req: Request, res: Response) => {
    const source = getActiveSource();
    const token = extractBearerToken(req);
    const session = verifySessionToken(token);
    res.json({
      configured: source !== 'none',
      claimed: claimedCredential !== null,
      source,
      authenticated: session !== null,
      expiresAt: session?.exp ?? null,
    });
  });

  app.post('/api/admin/setup', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const limitCheck = isRateLimited(clientKey);
    if (limitCheck.limited) {
      res.status(429).json({
        error: `嘗試次數過多，請在 ${limitCheck.retryAfterSec} 秒後再試。`,
      });
      return;
    }

    if (getEnvPasscode().length > 0 || claimedCredential !== null) {
      res.status(403).json({
        error: '管理員密碼已設定完成，首次設定通道已鎖定。',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : password;

    if (password.length < 8 || password.length > 128) {
      recordFailedAttempt(clientKey);
      res.status(400).json({ error: '密碼長度須介於 8 至 128 個字元之間。' });
      return;
    }
    if (password !== confirmPassword) {
      recordFailedAttempt(clientKey);
      res.status(400).json({ error: '兩次輸入的密碼不一致。' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasswordScrypt(password, salt);
    claimedCredential = {
      salt,
      hash,
      claimedAt: Date.now(),
    };
    clearFailedAttempts(clientKey);

    const session = issueSession('claimed');
    res.status(201).json(session);
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const limitCheck = isRateLimited(clientKey);
    if (limitCheck.limited) {
      res.status(429).json({
        error: `密碼錯誤次數過多，請在 ${limitCheck.retryAfterSec} 秒後再試。`,
      });
      return;
    }

    const source = getActiveSource();
    if (source === 'none') {
      res.status(409).json({
        error: '尚未設定管理員密碼，請先完成首次密碼設定或於 Settings → Secrets 設定 ADMIN_PASSCODE。',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (!password || password.length > 128) {
      recordFailedAttempt(clientKey);
      res.status(401).json({ error: '管理員密碼錯誤。' });
      return;
    }

    const ok =
      source === 'env'
        ? verifyPasscodeConstantTime(password, getEnvPasscode())
        : verifyClaimedPassword(password);

    if (!ok) {
      recordFailedAttempt(clientKey);
      res.status(401).json({ error: '管理員密碼錯誤。' });
      return;
    }

    clearFailedAttempts(clientKey);
    const session = issueSession(source);
    res.json(session);
  });

  app.get('/api/admin/session', requireAdminAuth, (_req: Request, res: Response) => {
    const session = res.locals.adminSession as AdminSessionPayload;
    res.json({
      authenticated: true,
      source: session.src,
      expiresAt: session.exp,
    });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const session = verifySessionToken(token);
    if (session) {
      revokedJtis.set(session.jti, session.exp);
    }
    res.json({ ok: true });
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MetroForge server listening on http://localhost:${PORT}`);
  });
}

void startServer();
