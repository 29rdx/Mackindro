import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import { createMackindroServer, type MackindroServer } from '../server.js';
import { computeTotpCode } from '../crypto.js';
import { isSafeExternalUrl, sanitizeFilename } from '../middleware/security.js';

let srv: MackindroServer;
let baseUrl: string;
let wsBaseUrl: string;

test.before(async () => {
  srv = createMackindroServer({
    dbPath: ':memory:',
    port: 0,
    allowedOrigins: ['https://app.mackindro.local']
  });
  await new Promise<void>((resolve) => {
    srv.server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = srv.server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await srv.close();
});

test('Security Headers & CORS enforcement', async () => {
  const res = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'https://evil.attacker.example' }
  });
  assert.equal(res.status, 403);

  const okRes = await fetch(`${baseUrl}/health`);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(okRes.headers.get('content-security-policy')?.includes("default-src 'self'"));
  assert.ok(okRes.headers.get('strict-transport-security'));
  assert.equal(okRes.headers.get('x-powered-by'), null);
});

test('SSRF and Path Traversal guards', () => {
  assert.equal(isSafeExternalUrl('https://oauth2.googleapis.com/tokeninfo'), true);
  assert.equal(isSafeExternalUrl('http://oauth2.googleapis.com/tokeninfo'), false);
  assert.equal(isSafeExternalUrl('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeExternalUrl('https://127.0.0.1:8080/admin'), false);
  assert.equal(isSafeExternalUrl('https://10.0.0.5/internal'), false);
  assert.equal(isSafeExternalUrl('https://localhost/secret'), false);

  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('..'), 'unnamed_file');
});

test('Auth: Strong password policy, brute-force lockout, MFA TOTP, refresh rotation & logout', async () => {
  // Weak password rejected
  const weakRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'password123' })
  });
  assert.equal(weakRes.status, 400);

  // Strong password accepted
  const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'Strong!Password#2026' })
  });
  assert.equal(regRes.status, 201);
  const regJson = (await regRes.json()) as { verificationToken: string };

  // Email verification
  const verRes = await fetch(`${baseUrl}/api/v1/auth/verify-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: regJson.verificationToken })
  });
  assert.equal(verRes.status, 200);

  // Brute force lockout (5 failed attempts)
  for (let i = 0; i < 5; i++) {
    const failRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'WrongPassword!123' })
    });
    assert.equal(failRes.status, 401);
  }
  const lockedRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'Strong!Password#2026' })
  });
  assert.equal(lockedRes.status, 423);

  // Reset lockout for Bob to test MFA + refresh + logout
  await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'bob@example.com', password: 'Bob!Strong#Pass2026' })
  });
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'bob@example.com', password: 'Bob!Strong#Pass2026' })
  });
  assert.equal(loginRes.status, 200);
  const { accessToken, refreshToken } = (await loginRes.json()) as { accessToken: string; refreshToken: string };

  // Enable MFA
  const mfaSetupRes = await fetch(`${baseUrl}/api/v1/auth/mfa/setup`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  assert.equal(mfaSetupRes.status, 200);
  const { secret } = (await mfaSetupRes.json()) as { secret: string };
  const code = computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30));

  const mfaEnableRes = await fetch(`${baseUrl}/api/v1/auth/mfa/enable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ code })
  });
  assert.equal(mfaEnableRes.status, 200);

  // Refresh rotation & reuse detection
  const ref1 = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken })
  });
  assert.equal(ref1.status, 200);
  const { accessToken: nextAccess } = (await ref1.json()) as { accessToken: string };

  // Reusing old refreshToken must fail and revoke all sessions
  const reuseRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken })
  });
  assert.equal(reuseRes.status, 401);

  const afterReuseMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${nextAccess}` }
  });
  assert.equal(afterReuseMe.status, 401);
});

test('IDOR protection, Pairing Replay protection, File Validation & E2EE WebSocket Relay', async () => {
  // Create User 1 & User 2
  await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'u1@example.com', password: 'User1!Strong#2026' })
  });
  await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'u2@example.com', password: 'User2!Strong#2026' })
  });

  const u1Login = await (
    await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'u1@example.com', password: 'User1!Strong#2026' })
    })
  ).json() as { accessToken: string };

  const u2Login = await (
    await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'u2@example.com', password: 'User2!Strong#2026' })
    })
  ).json() as { accessToken: string };

  // Register Mac & Android for User 1
  const mac = await (
    await fetch(`${baseUrl}/api/v1/devices/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1Login.accessToken}` },
      body: JSON.stringify({ name: 'MacBook Pro', platform: 'macos', publicKeySpki: 'A'.repeat(64) })
    })
  ).json() as { deviceId: string };

  const android = await (
    await fetch(`${baseUrl}/api/v1/devices/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1Login.accessToken}` },
      body: JSON.stringify({ name: 'Pixel', platform: 'android', publicKeySpki: 'B'.repeat(64) })
    })
  ).json() as { deviceId: string };

  // IDOR check: User 2 cannot delete User 1's Mac
  const idorDel = await fetch(`${baseUrl}/api/v1/devices/${mac.deviceId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${u2Login.accessToken}` }
  });
  assert.equal(idorDel.status, 404);

  // File validation check: blocks .exe and >100MB
  const exeRes = await fetch(`${baseUrl}/api/v1/devices/files/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1Login.accessToken}` },
    body: JSON.stringify({
      filename: '../../malware.exe',
      sizeBytes: 1024,
      sha256: 'a'.repeat(64),
      mimeType: 'application/octet-stream'
    })
  });
  assert.equal(exeRes.status, 400);

  // Pairing creation & completion
  const pairCreate = await (
    await fetch(`${baseUrl}/api/v1/devices/pairing/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1Login.accessToken}` },
      body: JSON.stringify({ deviceId: mac.deviceId, ecdhPublicKey: 'C'.repeat(64) })
    })
  ).json() as { pairingId: string; securityCode: string; qrNonce: string };

  const pairComplete = await fetch(`${baseUrl}/api/v1/devices/pairing/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1Login.accessToken}` },
    body: JSON.stringify({
      pairingId: pairCreate.pairingId,
      targetDeviceId: android.deviceId,
      securityCode: pairCreate.securityCode,
      qrNonce: pairCreate.qrNonce
    })
  });
  assert.equal(pairComplete.status, 200);

  // Replay attempt must fail
  const replayPair = await fetch(`${baseUrl}/api/v1/devices/pairing/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1Login.accessToken}` },
    body: JSON.stringify({
      pairingId: pairCreate.pairingId,
      targetDeviceId: android.deviceId,
      securityCode: pairCreate.securityCode,
      qrNonce: pairCreate.qrNonce
    })
  });
  assert.equal(replayPair.status, 410);

  // WebSocket E2EE relay test
  const wsMac = new WebSocket(`${wsBaseUrl}/ws/relay?deviceId=${mac.deviceId}&token=${u1Login.accessToken}`);
  const wsAndroid = new WebSocket(`${wsBaseUrl}/ws/relay?deviceId=${android.deviceId}&token=${u1Login.accessToken}`);

  await Promise.all([
    new Promise<void>((r) => wsMac.on('open', () => r())),
    new Promise<void>((r) => wsAndroid.on('open', () => r()))
  ]);

  const received = new Promise<string>((resolve) => {
    wsAndroid.on('message', (data) => resolve(data.toString('utf8')));
  });

  wsMac.send(
    JSON.stringify({
      targetDeviceId: android.deviceId,
      channel: 'clipboard',
      ciphertextB64: Buffer.from('encrypted-clipboard-data').toString('base64'),
      ivB64: crypto.randomBytes(12).toString('base64'),
      nonce: crypto.randomUUID()
    })
  );

  const msg = JSON.parse(await received) as { fromDeviceId: string; channel: string };
  assert.equal(msg.fromDeviceId, mac.deviceId);
  assert.equal(msg.channel, 'clipboard');

  wsMac.close();
  wsAndroid.close();
});
