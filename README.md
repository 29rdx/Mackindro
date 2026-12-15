# Mackindro

Free, open-source, monochromatic **Frosted Liquid Glass** continuity ecosystem connecting **macOS** and **Android** over **QR Code**, **Bluetooth Low Energy**, **Local Wi-Fi (Bonjour)**, **Gmail / Google OAuth**, and **Zero-Range End-to-End Encrypted WebSocket Relay**.

## Features
- **Monochromatic Liquid Glass UI:** Pure black, white, and frosted translucent surfaces (`NSVisualEffectView` on macOS, dark monochromatic Compose on Android).
- **Zero-Range Pairing:** Scan QR code, enter 6-digit security code, pair via Bluetooth LE, or sign in with Gmail/Email + MFA.
- **Remote Display, Control & Unlock:** View and control your Android display and unlock it remotely from your MacBook.
- **Large File & Photo Transfer:** AES-256-GCM encrypted transfer with SHA-256 integrity verification.
- **Universal Clipboard & Link Ring:** Instant clipboard sync and menu-bar quick actions.
- **Notification Mirroring, Calls, Media & Continuity Camera/Mic.**

## Quick Start

### 1. Secure Relay Backend
```bash
cd backend
npm install
npm run build
npm test
npm start
```

### 2. macOS App (`MackindroMac`)
```bash
cd macos/MackindroMac
swift build -c release
swift run
```

### 3. Android App (`MackindroAndroid`)
Open `android/MackindroAndroid` in Android Studio or build via GitHub Actions Release workflow (`v*` tag).

## Security Documentation
See [`docs/security/`](docs/security/SECURITY_AUDIT.md) for the complete OWASP Top 10 audit, vulnerability report, penetration test report, and Firebase/Supabase security rules.
