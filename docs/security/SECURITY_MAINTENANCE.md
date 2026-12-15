# Security Maintenance — Mackindro

- **Weekly:** Run `cd backend && npm audit --omit=dev` and review Dependabot/security advisories.
- **Per Release:** Run `npm run build && npm test`, `swift build` on macOS, and `./gradlew lint` on Android.
- **Quarterly:** Rotate `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`, audit `firebase/firestore.rules` and `supabase/rls.sql`, and review `audit_logs` retention.
