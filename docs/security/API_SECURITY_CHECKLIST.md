# API Security Checklist

| Control | Implementation | Status |
| --- | --- | --- |
| Input Validation | Zod schemas on all auth, device, pairing, and file manifest routes | PASS |
| Parameterized Queries | `node:sqlite` prepared statements with positional `?` bindings | PASS |
| Rate Limiting | `express-rate-limit` (30 req/15m on `/api/v1/auth`, 120 req/1m on `/api/v1/devices`) + WS message cap | PASS |
| CORS Restrictions | Explicit allowlist (`ALLOWED_ORIGINS`), rejects unknown origins with `403` | PASS |
| CSRF Protection | Double-submit cookie (`mackindro_csrf` == `X-CSRF-Token`) for cookie-authenticated mutations | PASS |
| Security Headers | Helmet CSP (`default-src 'self'`, `frame-ancestors 'none'`), HSTS, `X-Frame-Options: DENY`, `noSniff` | PASS |
| Request Size Limits | `express.json({ limit: '1mb' })`, WebSocket `maxPayload: 16MB`, file manifest cap `100MB` | PASS |
| SSRF Protection | `isSafeExternalUrl()` enforces `https://` and blocks loopback, RFC1918, and `169.254.169.254` | PASS |
| File Upload Safety | `sanitizeFilename()` strips traversal paths; blocks dangerous executable extensions | PASS |
| Replay Protection | `consumeReplayNonce()` enforces single-use `qrNonce` on pairing completion | PASS |
