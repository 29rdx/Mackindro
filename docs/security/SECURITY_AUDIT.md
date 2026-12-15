# Security Audit — Mackindro Ecosystem

**Audit Date:** 2026-12-15  
**Scope:** Backend Relay & Auth API (`backend/`), macOS SwiftUI App (`macos/MackindroMac/`), Android Companion App (`android/MackindroAndroid/`), Firebase Rules (`firebase/`), and Supabase RLS (`supabase/`).

## Summary Status

| Domain | Status | Notes |
| --- | --- | --- |
| Authentication & Account Security | PASS | scrypt hashing, strong password policy, 5-attempt lockout, TOTP MFA, JWT rotation + reuse revocation |
| OWASP Top 10 Controls | PASS | Parameterized SQLite queries, IDOR ownership checks, SSRF IP/protocol guard, Helmet CSP/HSTS |
| End-to-End Encryption (E2EE) | PASS | ECDH P-256 + HKDF-SHA256 + AES-256-GCM on macOS (`CryptoKit`) & Android (`javax.crypto`) |
| Dependency Security | FIXED | Upgraded `zod` from `<4.6.6` to `^4.6.7` (`GHSA-mrhx-c7xc-m3w5`); `npm audit --omit=dev` reports 0 vulnerabilities |
| Firebase & Supabase Rules | PASS | Default-deny rules with strict `auth.uid` ownership and verified email enforcement |
| Production TLS & Secrets | NEEDS REVIEW | Requires setting `NODE_ENV=production`, 32+ char secrets, and HTTPS termination at deployment |
