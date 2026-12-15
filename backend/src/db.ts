import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

export function initDatabase(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      email_verified INTEGER NOT NULL DEFAULT 0,
      verification_token_hash TEXT,
      reset_token_hash TEXT,
      reset_token_expires_at INTEGER,
      mfa_enabled INTEGER NOT NULL DEFAULT 0,
      mfa_secret_enc TEXT,
      google_sub TEXT UNIQUE,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      refresh_token_hash TEXT NOT NULL,
      user_agent TEXT,
      ip_address TEXT,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      platform TEXT NOT NULL CHECK(platform IN ('macos', 'android')),
      public_key_spki TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      last_seen_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pairing_sessions (
      id TEXT PRIMARY KEY,
      initiator_device_id TEXT NOT NULL,
      initiator_user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      qr_nonce TEXT NOT NULL,
      ecdh_public_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paired', 'expired')),
      target_device_id TEXT,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (initiator_device_id) REFERENCES devices(id) ON DELETE CASCADE,
      FOREIGN KEY (initiator_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS device_links (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      mac_device_id TEXT NOT NULL,
      android_device_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(mac_device_id, android_device_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (mac_device_id) REFERENCES devices(id) ON DELETE CASCADE,
      FOREIGN KEY (android_device_id) REFERENCES devices(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      event_type TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      details_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS replay_nonces (
      nonce TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_replay_expires ON replay_nonces(expires_at);
  `);

  return db;
}

export function recordAuditLog(
  db: DatabaseSync,
  params: {
    userId?: string | null;
    eventType: string;
    ipAddress?: string;
    userAgent?: string;
    details?: Record<string, unknown>;
  }
): void {
  const stmt = db.prepare(
    `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(
    crypto.randomUUID(),
    params.userId ?? null,
    params.eventType,
    params.ipAddress ?? null,
    params.userAgent ?? null,
    JSON.stringify(params.details ?? {}),
    Date.now()
  );
}

export function consumeReplayNonce(db: DatabaseSync, nonce: string, ttlMs = 300_000): boolean {
  const now = Date.now();
  db.prepare(`DELETE FROM replay_nonces WHERE expires_at < ?`).run(now);
  try {
    db.prepare(`INSERT INTO replay_nonces (nonce, expires_at) VALUES (?, ?)`).run(nonce, now + ttlMs);
    return true;
  } catch {
    return false;
  }
}
