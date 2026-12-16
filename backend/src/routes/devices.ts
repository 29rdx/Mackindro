import { Router } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';
import { generatePairingCode, generateSecureToken, sha256Hex } from '../crypto.js';
import { consumeReplayNonce, recordAuditLog } from '../db.js';
import { requireAuth, sanitizeFilename } from '../middleware/security.js';
import { notifyDeviceEvent } from '../relay/wsRelay.js';

const registerDeviceSchema = z.object({
  name: z.string().min(1).max(80).trim(),
  platform: z.enum(['macos', 'android']),
  publicKeySpki: z.string().min(32).max(2048)
});

const createPairingSchema = z.object({
  deviceId: z.string().uuid(),
  ecdhPublicKey: z.string().min(32).max(2048)
});

const completePairingSchema = z.object({
  pairingId: z.string().uuid(),
  targetDeviceId: z.string().uuid(),
  securityCode: z.string().regex(/^\d{6}$/),
  qrNonce: z.string().min(16).max(128)
});

const fileManifestSchema = z.object({
  filename: z.string().min(1).max(255),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  mimeType: z.string().min(3).max(120)
});

const BLOCKED_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.scr', '.vbs', '.msi', '.dll']);

export function createDevicesRouter(db: DatabaseSync, config: AppConfig): Router {
  const router = Router();
  const authGuard = requireAuth(config, db);

  router.post('/register', authGuard, (req, res) => {
    const parsed = registerDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid device registration payload' });
      return;
    }

    const { name, platform, publicKeySpki } = parsed.data;
    const deviceId = crypto.randomUUID();
    const fingerprint = sha256Hex(publicKeySpki).slice(0, 16).toUpperCase();
    const now = Date.now();

    db.prepare(
      `INSERT INTO devices (id, user_id, name, platform, public_key_spki, fingerprint, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(deviceId, req.user!.sub, name, platform, publicKeySpki, fingerprint, now, now);

    recordAuditLog(db, {
      userId: req.user!.sub,
      eventType: 'device.registered',
      ipAddress: req.ip,
      details: { deviceId, platform }
    });

    res.status(201).json({ deviceId, name, platform, fingerprint });
  });

  router.get('/', authGuard, (req, res) => {
    const devices = db
      .prepare(
        `SELECT id, name, platform, fingerprint, last_seen_at, created_at
         FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC`
      )
      .all(req.user!.sub);
    res.json({ devices });
  });

  router.delete('/:deviceId', authGuard, (req, res) => {
    const deviceId = req.params.deviceId;
    if (!z.string().uuid().safeParse(deviceId).success) {
      res.status(400).json({ error: 'Invalid device ID' });
      return;
    }
    const result = db.prepare(`DELETE FROM devices WHERE id = ? AND user_id = ?`).run(deviceId, req.user!.sub);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    recordAuditLog(db, { userId: req.user!.sub, eventType: 'device.deleted', details: { deviceId } });
    res.json({ deleted: true });
  });

  router.post('/pairing/create', authGuard, (req, res) => {
    const parsed = createPairingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid pairing request' });
      return;
    }

    const device = db
      .prepare(`SELECT id, platform FROM devices WHERE id = ? AND user_id = ?`)
      .get(parsed.data.deviceId, req.user!.sub) as { id: string; platform: string } | undefined;
    if (!device) {
      res.status(404).json({ error: 'Initiator device not found' });
      return;
    }

    const pairingId = crypto.randomUUID();
    const securityCode = generatePairingCode();
    const codeHash = sha256Hex(securityCode);
    const qrNonce = generateSecureToken(24);
    const now = Date.now();
    const expiresAt = now + 5 * 60 * 1000;

    db.prepare(
      `INSERT INTO pairing_sessions (id, initiator_device_id, initiator_user_id, code_hash, qr_nonce, ecdh_public_key, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(pairingId, device.id, req.user!.sub, codeHash, qrNonce, parsed.data.ecdhPublicKey, expiresAt, now);

    const qrPayload = JSON.stringify({
      v: 1,
      pairingId,
      qrNonce,
      ecdhPublicKey: parsed.data.ecdhPublicKey,
      expiresAt
    });

    res.status(201).json({
      pairingId,
      securityCode,
      qrNonce,
      qrPayload,
      expiresAt
    });
  });

  router.post('/pairing/complete', authGuard, (req, res) => {
    const parsed = completePairingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid pairing completion payload' });
      return;
    }

    const { pairingId, targetDeviceId, securityCode, qrNonce } = parsed.data;
    const targetDevice = db
      .prepare(`SELECT id, platform FROM devices WHERE id = ? AND user_id = ?`)
      .get(targetDeviceId, req.user!.sub) as { id: string; platform: string } | undefined;
    if (!targetDevice) {
      res.status(404).json({ error: 'Target device not found' });
      return;
    }

    const session = db
      .prepare(
        `SELECT id, initiator_device_id, initiator_user_id, code_hash, qr_nonce, ecdh_public_key, status, expires_at
         FROM pairing_sessions WHERE id = ?`
      )
      .get(pairingId) as
      | {
          id: string;
          initiator_device_id: string;
          initiator_user_id: string;
          code_hash: string;
          qr_nonce: string;
          ecdh_public_key: string;
          status: string;
          expires_at: number;
        }
      | undefined;

    if (!session || session.initiator_user_id !== req.user!.sub) {
      res.status(404).json({ error: 'Pairing session not found' });
      return;
    }

    if (session.status !== 'pending' || session.expires_at < Date.now()) {
      res.status(410).json({ error: 'Pairing session expired or already used' });
      return;
    }

    if (!consumeReplayNonce(db, `pair:${pairingId}:${qrNonce}`, 300_000)) {
      res.status(409).json({ error: 'Replay detected for pairing nonce' });
      return;
    }

    const presentedCodeHash = sha256Hex(securityCode);
    const codeMatches = crypto.timingSafeEqual(Buffer.from(presentedCodeHash), Buffer.from(session.code_hash));
    const nonceMatches = crypto.timingSafeEqual(Buffer.from(qrNonce), Buffer.from(session.qr_nonce));
    if (!codeMatches || !nonceMatches) {
      recordAuditLog(db, { userId: req.user!.sub, eventType: 'device.pairing_failed', ipAddress: req.ip });
      res.status(403).json({ error: 'Invalid pairing code or QR nonce' });
      return;
    }

    const initiatorDevice = db
      .prepare(`SELECT id, platform FROM devices WHERE id = ?`)
      .get(session.initiator_device_id) as { id: string; platform: string };

    const macId = initiatorDevice.platform === 'macos' ? initiatorDevice.id : targetDevice.id;
    const androidId = initiatorDevice.platform === 'android' ? initiatorDevice.id : targetDevice.id;

    db.prepare(`UPDATE pairing_sessions SET status = 'paired', target_device_id = ? WHERE id = ?`).run(
      targetDevice.id,
      pairingId
    );
    db.prepare(
      `INSERT OR IGNORE INTO device_links (id, user_id, mac_device_id, android_device_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), req.user!.sub, macId, androidId, Date.now());

    recordAuditLog(db, {
      userId: req.user!.sub,
      eventType: 'device.paired',
      ipAddress: req.ip,
      details: { macId, androidId }
    });

    const targetMeta = db.prepare(`SELECT name, public_key_spki FROM devices WHERE id = ?`).get(targetDevice.id) as
      | { name: string; public_key_spki: string }
      | undefined;

    notifyDeviceEvent(session.initiator_device_id, {
      type: 'pairing_completed',
      androidDeviceId: androidId,
      macDeviceId: macId,
      peerName: targetMeta?.name ?? 'Android Device',
      peerEcdhPublicKey: targetMeta?.public_key_spki ?? ''
    });

    res.json({
      paired: true,
      macDeviceId: macId,
      androidDeviceId: androidId,
      peerEcdhPublicKey: session.ecdh_public_key
    });
  });

  router.post('/pairing/pair-by-code', authGuard, (req, res) => {
    const schema = z.object({
      targetDeviceId: z.string().uuid(),
      securityCode: z.string().regex(/^\d{6}$/)
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid 6-digit security code' });
      return;
    }

    const { targetDeviceId, securityCode } = parsed.data;
    const targetDevice = db
      .prepare(`SELECT id, name, platform, public_key_spki FROM devices WHERE id = ? AND user_id = ?`)
      .get(targetDeviceId, req.user!.sub) as
      | { id: string; name: string; platform: string; public_key_spki: string }
      | undefined;

    if (!targetDevice) {
      res.status(404).json({ error: 'Target device not found' });
      return;
    }

    const codeHash = sha256Hex(securityCode);
    const session = db
      .prepare(
        `SELECT id, initiator_device_id, initiator_user_id, qr_nonce, ecdh_public_key, status, expires_at
         FROM pairing_sessions
         WHERE initiator_user_id = ? AND code_hash = ? AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(req.user!.sub, codeHash) as
      | {
          id: string;
          initiator_device_id: string;
          initiator_user_id: string;
          qr_nonce: string;
          ecdh_public_key: string;
          status: string;
          expires_at: number;
        }
      | undefined;

    if (!session || session.expires_at < Date.now()) {
      res.status(404).json({ error: 'No active pairing session matches that code' });
      return;
    }

    if (!consumeReplayNonce(db, `pair:${session.id}:${session.qr_nonce}`, 300_000)) {
      res.status(409).json({ error: 'Pairing code already used' });
      return;
    }

    const initiatorDevice = db
      .prepare(`SELECT id, platform FROM devices WHERE id = ?`)
      .get(session.initiator_device_id) as { id: string; platform: string };

    const macId = initiatorDevice.platform === 'macos' ? initiatorDevice.id : targetDevice.id;
    const androidId = initiatorDevice.platform === 'android' ? initiatorDevice.id : targetDevice.id;

    db.prepare(`UPDATE pairing_sessions SET status = 'paired', target_device_id = ? WHERE id = ?`).run(
      targetDevice.id,
      session.id
    );
    db.prepare(
      `INSERT OR IGNORE INTO device_links (id, user_id, mac_device_id, android_device_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), req.user!.sub, macId, androidId, Date.now());

    notifyDeviceEvent(session.initiator_device_id, {
      type: 'pairing_completed',
      androidDeviceId: androidId,
      macDeviceId: macId,
      peerName: targetDevice.name,
      peerEcdhPublicKey: targetDevice.public_key_spki
    });

    res.json({
      paired: true,
      macDeviceId: macId,
      androidDeviceId: androidId,
      peerEcdhPublicKey: session.ecdh_public_key
    });
  });

  router.post('/instant-session', (req, res) => {
    const schema = z.object({
      deviceName: z.string().min(1).max(80).default('MacBook'),
      ecdhPublicKey: z.string().min(16).max(2048)
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid instant session request' });
      return;
    }

    const now = Date.now();
    const userId = crypto.randomUUID();
    const email = `instant_${userId}@mackindro.local`;
    const sid = crypto.randomUUID();
    const macDeviceId = crypto.randomUUID();
    const pairingId = crypto.randomUUID();
    const securityCode = generatePairingCode();
    const codeHash = sha256Hex(securityCode);
    const qrNonce = generateSecureToken(24);
    const expiresAt = now + 5 * 60 * 1000;

    db.prepare(
      `INSERT INTO users (id, email, role, email_verified, created_at, updated_at)
       VALUES (?, ?, 'user', 1, ?, ?)`
    ).run(userId, email, now, now);

    db.prepare(
      `INSERT INTO sessions (id, user_id, refresh_token_hash, user_agent, ip_address, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(sid, userId, sha256Hex(generateSecureToken(32)), req.headers['user-agent'] ?? null, req.ip ?? null, now + 86_400_000, now);

    db.prepare(
      `INSERT INTO devices (id, user_id, name, platform, public_key_spki, fingerprint, last_seen_at, created_at)
       VALUES (?, ?, ?, 'macos', ?, ?, ?, ?)`
    ).run(macDeviceId, userId, parsed.data.deviceName, parsed.data.ecdhPublicKey, sha256Hex(parsed.data.ecdhPublicKey).slice(0, 16).toUpperCase(), now, now);

    db.prepare(
      `INSERT INTO pairing_sessions (id, initiator_device_id, initiator_user_id, code_hash, qr_nonce, ecdh_public_key, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(pairingId, macDeviceId, userId, codeHash, qrNonce, parsed.data.ecdhPublicKey, expiresAt, now);

    const accessToken = jwt.sign(
      { sub: userId, email, role: 'user', sid, type: 'access' },
      config.jwtAccessSecret,
      { algorithm: 'HS256', expiresIn: config.accessTokenTtlSeconds, issuer: 'mackindro-api', audience: 'mackindro-client' }
    );

    res.status(201).json({
      accessToken,
      deviceId: macDeviceId,
      pairingId,
      securityCode,
      qrNonce,
      expiresAt
    });
  });

  router.post('/instant-pair', (req, res) => {
    const schema = z.object({
      securityCode: z.string().regex(/^\d{6}$/),
      deviceName: z.string().min(1).max(80).default('Android Phone'),
      ecdhPublicKey: z.string().min(16).max(2048).default('ANDROID_ECDH_KEY_' + '0'.repeat(40))
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid 6-digit security code from your MacBook.' });
      return;
    }

    const codeHash = sha256Hex(parsed.data.securityCode);
    const now = Date.now();
    const session = db
      .prepare(
        `SELECT p.id, p.initiator_device_id, p.initiator_user_id, p.qr_nonce, p.ecdh_public_key, p.status, p.expires_at,
                u.email AS user_email
         FROM pairing_sessions p
         JOIN users u ON u.id = p.initiator_user_id
         WHERE p.code_hash = ? AND p.status = 'pending'
         ORDER BY p.created_at DESC LIMIT 1`
      )
      .get(codeHash) as
      | {
          id: string;
          initiator_device_id: string;
          initiator_user_id: string;
          qr_nonce: string;
          ecdh_public_key: string;
          status: string;
          expires_at: number;
          user_email: string;
        }
      | undefined;

    if (!session || session.expires_at < now) {
      res.status(404).json({ error: 'Code expired or not found. Check the 6-digit code on your MacBook.' });
      return;
    }

    if (!consumeReplayNonce(db, `pair:${session.id}:${session.qr_nonce}`, 300_000)) {
      res.status(409).json({ error: 'This pairing code has already been used. Click Regenerate on MacBook.' });
      return;
    }

    const androidDeviceId = crypto.randomUUID();
    const sid = crypto.randomUUID();

    db.prepare(
      `INSERT INTO sessions (id, user_id, refresh_token_hash, user_agent, ip_address, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(sid, session.initiator_user_id, sha256Hex(generateSecureToken(32)), req.headers['user-agent'] ?? null, req.ip ?? null, now + 86_400_000, now);

    db.prepare(
      `INSERT INTO devices (id, user_id, name, platform, public_key_spki, fingerprint, last_seen_at, created_at)
       VALUES (?, ?, ?, 'android', ?, ?, ?, ?)`
    ).run(androidDeviceId, session.initiator_user_id, parsed.data.deviceName, parsed.data.ecdhPublicKey, sha256Hex(parsed.data.ecdhPublicKey).slice(0, 16).toUpperCase(), now, now);

    db.prepare(`UPDATE pairing_sessions SET status = 'paired', target_device_id = ? WHERE id = ?`).run(
      androidDeviceId,
      session.id
    );

    db.prepare(
      `INSERT OR IGNORE INTO device_links (id, user_id, mac_device_id, android_device_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), session.initiator_user_id, session.initiator_device_id, androidDeviceId, now);

    const accessToken = jwt.sign(
      { sub: session.initiator_user_id, email: session.user_email, role: 'user', sid, type: 'access' },
      config.jwtAccessSecret,
      { algorithm: 'HS256', expiresIn: config.accessTokenTtlSeconds, issuer: 'mackindro-api', audience: 'mackindro-client' }
    );

    notifyDeviceEvent(session.initiator_device_id, {
      type: 'pairing_completed',
      androidDeviceId,
      macDeviceId: session.initiator_device_id,
      peerName: parsed.data.deviceName,
      peerEcdhPublicKey: parsed.data.ecdhPublicKey
    });

    recordAuditLog(db, {
      userId: session.initiator_user_id,
      eventType: 'device.instant_paired',
      ipAddress: req.ip,
      details: { macDeviceId: session.initiator_device_id, androidDeviceId }
    });

    res.json({
      paired: true,
      accessToken,
      deviceId: androidDeviceId,
      macDeviceId: session.initiator_device_id,
      peerEcdhPublicKey: session.ecdh_public_key
    });
  });

  router.post('/files/validate', authGuard, (req, res) => {
    const parsed = fileManifestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid file manifest' });
      return;
    }
    if (parsed.data.sizeBytes > config.maxFileSizeBytes) {
      res.status(413).json({ error: 'File exceeds maximum allowed transfer size (100 MB)' });
      return;
    }
    const safeName = sanitizeFilename(parsed.data.filename);
    const dotIdx = safeName.lastIndexOf('.');
    const ext = dotIdx >= 0 ? safeName.slice(dotIdx).toLowerCase() : '';
    if (BLOCKED_EXTENSIONS.has(ext)) {
      res.status(400).json({ error: 'Blocked potentially unsafe file type' });
      return;
    }

    res.json({
      valid: true,
      sanitizedFilename: safeName,
      sizeBytes: parsed.data.sizeBytes,
      sha256: parsed.data.sha256.toLowerCase()
    });
  });

  return router;
}
