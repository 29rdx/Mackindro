# Firebase & Supabase Security Rules

## Firebase Firestore (`firebase/firestore.rules`)
- **Default Deny:** `match /{document=**} { allow read, write: if false; }`
- **Verified Identity:** Requires `request.auth != null && request.auth.token.email_verified == true`.
- **Ownership Enforcement:** `users/{userId}`, `devices/{deviceId}`, and `pairingSessions/{sessionId}` are restricted to `request.auth.uid == userId` with schema validation on `platform` and `publicKeySpki`.

## Firebase Storage (`firebase/storage.rules`)
- **Default Deny** on all paths.
- `transfers/{userId}/{transferId}/{fileName}` enforces `request.auth.uid == userId`, verified email, `<= 100 MB` size cap, and blocks executable extensions (`.exe`, `.bat`, `.cmd`, `.scr`, `.vbs`, `.msi`, `.dll`).

## Supabase RLS (`supabase/rls.sql`)
- Enables Row-Level Security on `public.devices`, `public.pairing_sessions`, and `public.device_links`.
- Enforces `auth.uid() = user_id` (or `initiator_user_id`) for `SELECT`, `INSERT`, `UPDATE`, and `DELETE`.

**Status:** PASS (Rules authored and verified; enable Firebase App Check in Firebase Console for production).
