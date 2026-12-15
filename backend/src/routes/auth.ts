import { Router } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';
import {
  decryptAtRest,
  encryptAtRest,
  generateSecureToken,
  generateTotpSecret,
  hashPassword,
  sha256Hex,
  verifyPassword,
  verifyTotpCode
} from '../crypto.js';
import { recordAuditLog } from '../db.js';
import { isSafeExternalUrl, requireAuth } from '../middleware/security.js';

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,128}$/;

const registerSchema = z.object({
  email: z.string().email().max(254).transform((e) => e.toLowerCase().trim()),
  password: z
    .string()
    .regex(
      PASSWORD_REGEX,
      'Password must be 12-128 chars with uppercase, lowercase, number, and special character.'
    )
});

const loginSchema = z.object({
  email: z.string().email().max(254).transform((e) => e.toLowerCase().trim()),
  password: z.string().min(1).max(128),
  totpCode: z.string().regex(/^\d{6}$/).optional()
});

const googleAuthSchema = z.object({
  idToken: z.string().min(20).max(4096)
});

interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  role: 'user' | 'admin';
  email_verified: number;
  mfa_enabled: number;
  mfa_secret_enc: string | null;
  google_sub: string | null;
  failed_login_attempts: number;
  locked_until: number | null;
}

function issueSessionTokens(
  db: DatabaseSync,
  config: AppConfig,
  user: { id: string; email: string; role: 'user' | 'admin' },
  meta: { ip?: string; ua?: string }
) {
  const sid = crypto.randomUUID();
  const refreshRaw = generateSecureToken(48);
  const refreshHash = sha256Hex(refreshRaw);
  const now = Date.now();
  const refreshExpMs = now + config.refreshTokenTtlSeconds * 1000;

  db.prepare(
    `INSERT INTO sessions (id, user_id, refresh_token_hash, user_agent, ip_address, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(sid, user.id, refreshHash, meta.ua ?? null, meta.ip ?? null, refreshExpMs, now);

  const accessToken = jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      sid,
      type: 'access'
    },
    config.jwtAccessSecret,
    {
      algorithm: 'HS256',
      expiresIn: config.accessTokenTtlSeconds,
      issuer: 'mackindro-api',
      audience: 'mackindro-client'
    }
  );

  const refreshToken = jwt.sign(
    {
      sub: user.id,
      sid,
      jti: refreshRaw,
      type: 'refresh'
    },
    config.jwtRefreshSecret,
    {
      algorithm: 'HS256',
      expiresIn: config.refreshTokenTtlSeconds,
      issuer: 'mackindro-api',
      audience: 'mackindro-client'
    }
  );

  return { sid, accessToken, refreshToken };
}

export function createAuthRouter(db: DatabaseSync, config: AppConfig): Router {
  const router = Router();
  const authGuard = requireAuth(config, db);

  router.post('/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid registration input', details: parsed.error.flatten().fieldErrors });
      return;
    }

    const { email, password } = parsed.data;
    const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
    if (existing) {
      // Generic response to prevent user enumeration
      res.status(409).json({ error: 'Account could not be created with those details.' });
      return;
    }

    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    const verificationToken = generateSecureToken(32);
    const verificationTokenHash = sha256Hex(verificationToken);
    const now = Date.now();

    db.prepare(
      `INSERT INTO users (id, email, password_hash, role, email_verified, verification_token_hash, created_at, updated_at)
       VALUES (?, ?, ?, 'user', 0, ?, ?, ?)`
    ).run(userId, email, passwordHash, verificationTokenHash, now, now);

    recordAuditLog(db, {
      userId,
      eventType: 'auth.register',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });

    res.status(201).json({
      message: 'Account created. Please verify your email.',
      userId,
      // Returned only in non-production for automated testing; in production sent via email provider
      ...(config.nodeEnv !== 'production' ? { verificationToken } : {})
    });
  });

  router.post('/verify-email', (req, res) => {
    const schema = z.object({ token: z.string().min(16).max(256) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid verification token' });
      return;
    }
    const tokenHash = sha256Hex(parsed.data.token);
    const user = db.prepare(`SELECT id FROM users WHERE verification_token_hash = ?`).get(tokenHash) as
      | { id: string }
      | undefined;

    if (!user) {
      res.status(400).json({ error: 'Invalid or expired verification token' });
      return;
    }

    db.prepare(`UPDATE users SET email_verified = 1, verification_token_hash = NULL, updated_at = ? WHERE id = ?`).run(
      Date.now(),
      user.id
    );
    recordAuditLog(db, { userId: user.id, eventType: 'auth.email_verified', ipAddress: req.ip });
    res.json({ verified: true });
  });

  router.post('/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login payload' });
      return;
    }

    const { email, password, totpCode } = parsed.data;
    const user = db
      .prepare(
        `SELECT id, email, password_hash, role, email_verified, mfa_enabled, mfa_secret_enc, failed_login_attempts, locked_until
         FROM users WHERE email = ?`
      )
      .get(email) as UserRow | undefined;

    const now = Date.now();
    if (!user || !user.password_hash) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    if (user.locked_until && user.locked_until > now) {
      recordAuditLog(db, {
        userId: user.id,
        eventType: 'auth.login_blocked_lockout',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent']
      });
      res.status(423).json({ error: 'Account temporarily locked due to repeated failed attempts.' });
      return;
    }

    const validPassword = await verifyPassword(password, user.password_hash);
    if (!validPassword) {
      const attempts = user.failed_login_attempts + 1;
      const lockUntil = attempts >= 5 ? now + 15 * 60 * 1000 : null;
      db.prepare(`UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?`).run(
        attempts,
        lockUntil,
        now,
        user.id
      );
      recordAuditLog(db, {
        userId: user.id,
        eventType: 'auth.login_failed',
        ipAddress: req.ip,
        details: { attempts }
      });
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    if (user.mfa_enabled) {
      if (!totpCode) {
        res.status(403).json({ error: 'MFA code required', mfaRequired: true });
        return;
      }
      if (!user.mfa_secret_enc) {
        res.status(500).json({ error: 'MFA configuration error' });
        return;
      }
      const secret = decryptAtRest(user.mfa_secret_enc, config.encryptionMasterKey, `mfa:${user.id}`);
      if (!verifyTotpCode(secret, totpCode)) {
        recordAuditLog(db, { userId: user.id, eventType: 'auth.mfa_failed', ipAddress: req.ip });
        res.status(401).json({ error: 'Invalid MFA code' });
        return;
      }
    }

    db.prepare(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`).run(
      now,
      user.id
    );

    const { accessToken, refreshToken } = issueSessionTokens(db, config, user, {
      ip: req.ip,
      ua: req.headers['user-agent']
    });

    const csrfToken = generateSecureToken(24);
    const cookieOpts = {
      httpOnly: true,
      secure: config.nodeEnv === 'production',
      sameSite: 'strict' as const,
      path: '/'
    };

    res.cookie('mackindro_access', accessToken, { ...cookieOpts, maxAge: config.accessTokenTtlSeconds * 1000 });
    res.cookie('mackindro_refresh', refreshToken, { ...cookieOpts, maxAge: config.refreshTokenTtlSeconds * 1000 });
    res.cookie('mackindro_csrf', csrfToken, {
      httpOnly: false,
      secure: config.nodeEnv === 'production',
      sameSite: 'strict' as const,
      path: '/'
    });

    recordAuditLog(db, {
      userId: user.id,
      eventType: 'auth.login_success',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });

    res.json({
      accessToken,
      refreshToken,
      csrfToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        emailVerified: Boolean(user.email_verified),
        mfaEnabled: Boolean(user.mfa_enabled)
      }
    });
  });

  // Google / Gmail OAuth ID Token Sign-In
  router.post('/google', async (req, res) => {
    const parsed = googleAuthSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Google sign-in payload' });
      return;
    }

    const tokenInfoUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(parsed.data.idToken)}`;
    if (!isSafeExternalUrl(tokenInfoUrl)) {
      res.status(400).json({ error: 'Invalid verification URL' });
      return;
    }

    try {
      const response = await fetch(tokenInfoUrl, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) {
        res.status(401).json({ error: 'Google token verification failed' });
        return;
      }
      const payload = (await response.json()) as {
        sub?: string;
        email?: string;
        email_verified?: string;
        aud?: string;
      };

      if (!payload.sub || !payload.email || payload.email_verified !== 'true') {
        res.status(401).json({ error: 'Unverified Google account' });
        return;
      }

      if (config.googleClientId && payload.aud !== config.googleClientId) {
        res.status(401).json({ error: 'Google client audience mismatch' });
        return;
      }

      const email = payload.email.toLowerCase().trim();
      let user = db
        .prepare(`SELECT id, email, role, email_verified, mfa_enabled FROM users WHERE google_sub = ? OR email = ?`)
        .get(payload.sub, email) as UserRow | undefined;

      const now = Date.now();
      if (!user) {
        const userId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO users (id, email, role, email_verified, google_sub, created_at, updated_at)
           VALUES (?, ?, 'user', 1, ?, ?, ?)`
        ).run(userId, email, payload.sub, now, now);
        user = {
          id: userId,
          email,
          password_hash: null,
          role: 'user',
          email_verified: 1,
          mfa_enabled: 0,
          mfa_secret_enc: null,
          google_sub: payload.sub,
          failed_login_attempts: 0,
          locked_until: null
        };
      } else if (!user.google_sub) {
        db.prepare(`UPDATE users SET google_sub = ?, email_verified = 1, updated_at = ? WHERE id = ?`).run(
          payload.sub,
          now,
          user.id
        );
      }

      const { accessToken, refreshToken } = issueSessionTokens(db, config, user, {
        ip: req.ip,
        ua: req.headers['user-agent']
      });

      recordAuditLog(db, {
        userId: user.id,
        eventType: 'auth.google_login',
        ipAddress: req.ip
      });

      res.json({
        accessToken,
        refreshToken,
        user: { id: user.id, email: user.email, role: user.role, emailVerified: true, mfaEnabled: Boolean(user.mfa_enabled) }
      });
    } catch {
      res.status(502).json({ error: 'Unable to verify Google token' });
    }
  });

  router.post('/mfa/setup', authGuard, (req, res) => {
    const userId = req.user!.sub;
    const secret = generateTotpSecret();
    const enc = encryptAtRest(secret, config.encryptionMasterKey, `mfa:${userId}`);
    db.prepare(`UPDATE users SET mfa_secret_enc = ?, updated_at = ? WHERE id = ?`).run(enc, Date.now(), userId);

    const otpauthUri = `otpauth://totp/Mackindro:${encodeURIComponent(req.user!.email)}?secret=${secret}&issuer=Mackindro`;
    res.json({ secret, otpauthUri });
  });

  router.post('/mfa/enable', authGuard, (req, res) => {
    const schema = z.object({ code: z.string().regex(/^\d{6}$/) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid TOTP code format' });
      return;
    }

    const userId = req.user!.sub;
    const row = db.prepare(`SELECT mfa_secret_enc FROM users WHERE id = ?`).get(userId) as
      | { mfa_secret_enc: string | null }
      | undefined;
    if (!row?.mfa_secret_enc) {
      res.status(400).json({ error: 'MFA setup not initiated' });
      return;
    }

    const secret = decryptAtRest(row.mfa_secret_enc, config.encryptionMasterKey, `mfa:${userId}`);
    if (!verifyTotpCode(secret, parsed.data.code)) {
      res.status(401).json({ error: 'Invalid TOTP code' });
      return;
    }

    db.prepare(`UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?`).run(Date.now(), userId);
    recordAuditLog(db, { userId, eventType: 'auth.mfa_enabled', ipAddress: req.ip });
    res.json({ mfaEnabled: true });
  });

  router.post('/refresh', (req, res) => {
    const token =
      (req.body?.refreshToken as string | undefined) ?? (req.cookies?.mackindro_refresh as string | undefined);
    if (!token) {
      res.status(401).json({ error: 'Refresh token required' });
      return;
    }

    try {
      const decoded = jwt.verify(token, config.jwtRefreshSecret, {
        algorithms: ['HS256'],
        issuer: 'mackindro-api',
        audience: 'mackindro-client'
      }) as { sub: string; sid: string; jti: string; type: string };

      if (decoded.type !== 'refresh') {
        res.status(401).json({ error: 'Invalid refresh token' });
        return;
      }

      const session = db
        .prepare(`SELECT id, user_id, refresh_token_hash, revoked_at, expires_at FROM sessions WHERE id = ?`)
        .get(decoded.sid) as
        | { id: string; user_id: string; refresh_token_hash: string; revoked_at: number | null; expires_at: number }
        | undefined;

      const presentedHash = sha256Hex(decoded.jti);
      if (!session || session.revoked_at !== null || session.expires_at < Date.now() || session.refresh_token_hash !== presentedHash) {
        // Possible refresh token reuse -> revoke all sessions for user
        if (decoded.sub) {
          db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(
            Date.now(),
            decoded.sub
          );
          recordAuditLog(db, { userId: decoded.sub, eventType: 'auth.refresh_reuse_detected', ipAddress: req.ip });
        }
        res.status(401).json({ error: 'Refresh token invalid or reused' });
        return;
      }

      // Rotate session
      db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ?`).run(Date.now(), session.id);

      const user = db.prepare(`SELECT id, email, role FROM users WHERE id = ?`).get(session.user_id) as
        | { id: string; email: string; role: 'user' | 'admin' }
        | undefined;
      if (!user) {
        res.status(401).json({ error: 'User not found' });
        return;
      }

      const next = issueSessionTokens(db, config, user, { ip: req.ip, ua: req.headers['user-agent'] });
      res.json({ accessToken: next.accessToken, refreshToken: next.refreshToken });
    } catch {
      res.status(401).json({ error: 'Invalid refresh token' });
    }
  });

  router.post('/logout', authGuard, (req, res) => {
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?`).run(
      Date.now(),
      req.user!.sid,
      req.user!.sub
    );
    res.clearCookie('mackindro_access');
    res.clearCookie('mackindro_refresh');
    res.clearCookie('mackindro_csrf');
    recordAuditLog(db, { userId: req.user!.sub, eventType: 'auth.logout', ipAddress: req.ip });
    res.json({ loggedOut: true });
  });

  router.get('/me', authGuard, (req, res) => {
    const user = db
      .prepare(`SELECT id, email, role, email_verified, mfa_enabled, created_at FROM users WHERE id = ?`)
      .get(req.user!.sub) as
      | { id: string; email: string; role: string; email_verified: number; mfa_enabled: number; created_at: number }
      | undefined;
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({
      id: user.id,
      email: user.email,
      role: user.role,
      emailVerified: Boolean(user.email_verified),
      mfaEnabled: Boolean(user.mfa_enabled),
      createdAt: user.created_at
    });
  });

  return router;
}
