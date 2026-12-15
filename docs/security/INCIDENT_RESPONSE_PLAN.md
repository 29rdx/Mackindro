# Incident Response Plan — Mackindro

1. **Detection:** Monitor `audit_logs` for `auth.refresh_reuse_detected`, `auth.login_blocked_lockout`, and `device.pairing_failed`.
2. **Containment:**
   - Revoke compromised user sessions in `sessions` (`UPDATE sessions SET revoked_at = strftime('%s','now')*1000 WHERE user_id = ?`).
   - Rotate `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `ENCRYPTION_MASTER_KEY` if host compromise is suspected.
3. **Eradication & Recovery:** Patch affected component, re-run `npm audit --omit=dev` and `npm test`, and force device re-pairing (new ECDH P-256 keys).
4. **Post-Incident Review:** Document root cause in `VULNERABILITY_REPORT.md` and add regression test coverage.
