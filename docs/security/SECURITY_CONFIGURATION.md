# Security Configuration — Mackindro

## Required Production Environment Variables (`backend/`)
- `NODE_ENV=production`
- `PORT=8443`
- `DB_PATH=/var/lib/mackindro/mackindro.sqlite`
- `JWT_ACCESS_SECRET` (>= 32 random chars)
- `JWT_REFRESH_SECRET` (>= 32 random chars)
- `ENCRYPTION_MASTER_KEY` (64-char hex / 32-byte AES-256 key)
- `ALLOWED_ORIGINS=https://app.mackindro.example,mackindro://app`
- `GOOGLE_CLIENT_ID=<your-google-oauth-client-id>`

## Transport & Deployment
- Terminate TLS 1.3 at reverse proxy (Nginx/Caddy/Cloudflare) and forward `wss://` to `/ws/relay`.
- Android `AndroidManifest.xml` enforces `usesCleartextTraffic="false"` and `allowBackup="false"`.
