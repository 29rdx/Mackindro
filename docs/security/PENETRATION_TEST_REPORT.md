# Penetration Test Report — Mackindro

**Test Type:** Authorized non-destructive local OWASP & integration security test (`backend/src/tests/security.test.ts`).  
**Command:** `cd backend && npm run build && npm test`

| Test Case | Target | Result | Evidence |
| --- | --- | --- | --- |
| Security Headers & CORS | `/health` | PASS | `X-Frame-Options: DENY`, `nosniff`, CSP, HSTS verified; unauthorized `Origin` returned `403` |
| SSRF & Path Traversal | `isSafeExternalUrl`, `sanitizeFilename` | PASS | Blocked `http://`, `169.254.169.254`, `127.0.0.1`, `10.0.0.5`, `localhost`; stripped `../../` |
| Brute-Force Lockout & MFA | `/api/v1/auth/login`, `/mfa/*` | PASS | Weak password rejected (`400`); 5 failed logins locked account (`423`); TOTP MFA verified |
| Refresh Token Reuse | `/api/v1/auth/refresh`, `/api/v1/auth/me` | PASS | Reusing rotated refresh token returned `401` and revoked active access session |
| IDOR & File Validation | `/api/v1/devices/*` | PASS | Cross-user `DELETE` returned `404`; `.exe` traversal payload rejected (`400`) |
| Replay & E2EE WS Relay | `/pairing/complete`, `/ws/relay` | PASS | Replayed `qrNonce` rejected (`410`); paired Mac/Android relayed encrypted envelope |
