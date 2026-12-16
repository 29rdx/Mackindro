import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import net from 'node:net';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';

export interface AuthClaims {
  sub: string;
  email: string;
  role: 'user' | 'admin';
  sid: string;
  type: 'access';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthClaims;
    }
  }
}

export function buildSecurityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'wss:', 'https:'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"]
      }
    },
    frameguard: { action: 'deny' },
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
    noSniff: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hidePoweredBy: true
  });
}

export function buildCorsMiddleware(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    const isSameOrigin = Boolean(origin && host && (origin === `https://${host}` || origin === `http://${host}`));

    const middleware = cors({
      origin: (reqOrigin, callback) => {
        if (!reqOrigin || isSameOrigin || config.allowedOrigins.includes(reqOrigin)) {
          return callback(null, true);
        }
        return callback(new Error('CORS origin denied'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Nonce', 'X-Request-Timestamp']
    });
    middleware(req, res, next);
  };
}

export function buildAuthRateLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' }
  });
}

export function buildApiRateLimiter() {
  return rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded.' }
  });
}

export function requireAuth(config: AppConfig, db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.mackindro_access as string | undefined;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookieToken;

    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    try {
      const decoded = jwt.verify(token, config.jwtAccessSecret, {
        algorithms: ['HS256'],
        issuer: 'mackindro-api',
        audience: 'mackindro-client'
      }) as AuthClaims;

      if (decoded.type !== 'access' || !decoded.sub || !decoded.sid) {
        res.status(401).json({ error: 'Invalid token claims' });
        return;
      }

      const session = db
        .prepare(`SELECT id, revoked_at, expires_at FROM sessions WHERE id = ? AND user_id = ?`)
        .get(decoded.sid, decoded.sub) as { id: string; revoked_at: number | null; expires_at: number } | undefined;

      if (!session || session.revoked_at !== null || session.expires_at < Date.now()) {
        res.status(401).json({ error: 'Session expired or revoked' });
        return;
      }

      req.user = decoded;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}

export function requireRole(role: 'user' | 'admin') {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role !== role && req.user.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: insufficient permissions' });
      return;
    }
    next();
  };
}

export function requireCsrfForCookies(req: Request, res: Response, next: NextFunction): void {
  const usesCookie = Boolean(req.cookies?.mackindro_access || req.cookies?.mackindro_refresh);
  const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const hasBearer = req.headers.authorization?.startsWith('Bearer ');
  const isAuthEntry = [
    '/api/v1/auth/login',
    '/api/v1/auth/register',
    '/api/v1/auth/google',
    '/api/v1/devices/instant-session',
    '/api/v1/devices/instant-pair'
  ].includes(req.path);
  if (!usesCookie || safeMethod || hasBearer || isAuthEntry) {
    next();
    return;
  }
  const csrfCookie = req.cookies?.mackindro_csrf as string | undefined;
  const csrfHeader = req.headers['x-csrf-token'] as string | undefined;
  if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
    res.status(403).json({ error: 'CSRF validation failed' });
    return;
  }
  next();
}

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (net.isIP(host) && isPrivateOrReservedIp(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') {
    return 'unnamed_file';
  }
  return base.slice(0, 180);
}
