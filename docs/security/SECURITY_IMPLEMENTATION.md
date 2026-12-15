# Security Implementation — Mackindro

1. **Password Storage (`backend/src/crypto.ts`):** `crypto.scrypt` (`N=16384, r=8, p=1`, 16-byte random salt, 64-byte key) verified with `crypto.timingSafeEqual`.
2. **MFA (`backend/src/crypto.ts`, `backend/src/routes/auth.ts`):** RFC 6238 TOTP secrets encrypted at rest with AES-256-GCM (`encryptAtRest`) using per-user AAD (`mfa:<userId>`).
3. **Session & Refresh Token Rotation (`backend/src/routes/auth.ts`):** Short-lived 15-minute access JWTs (`HS256`, `iss: mackindro-api`, `aud: mackindro-client`) paired with 7-day refresh tokens. Reuse of a rotated refresh token immediately revokes all active sessions for the user.
4. **Device & Pairing Security (`backend/src/routes/devices.ts`, `backend/src/relay/wsRelay.ts`):**
   - Every device route filters by `req.user.sub` (prevents IDOR).
   - Pairing requires both a 6-digit CSPRNG code and a single-use `qrNonce` tracked in `replay_nonces`.
   - WebSocket relay verifies device ownership and `device_links` before forwarding opaque E2EE envelopes.
5. **E2EE Client Crypto:** macOS (`CryptoEngine.swift`) and Android (`CryptoEngine.kt`) perform ECDH P-256 key agreement, HKDF-SHA256 key derivation, and AES-256-GCM encryption so the relay never sees plaintext clipboard, files, notifications, or screen frames.
