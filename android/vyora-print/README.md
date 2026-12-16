# Vyora Print (Android)

Prints the reception check-in slip on a **Bluetooth thermal printer** the moment the UHID is made – no print
preview, no app opening (owner 16-12-2026). Works offline (phone ↔ printer only).

## How it works
- The app runs a small background service with a web server **only on the phone** (`127.0.0.1:18089`).
- The reception page (client slip setting **"Print directly"** on) sends the ESC/POS slip there
  (`src/lib/slip-transport.ts`). Order on a phone: Vyora Print app → USB printer (Chrome WebUSB) → RawBT.
- Only Vyora pages may print: the live site, its previews, `localhost` and local-network addresses (camp laptop).

## Install on a reception phone (once)
1. Log in to Vyora on the phone, open `/downloads/vyora-print.apk`, install (allow "install unknown apps").
2. Open **Vyora Print** → allow *Nearby devices* + notifications → pair the printer in Bluetooth settings →
   tap the printer → a test slip prints. Tap "Keep running in background".
3. First slip from reception: Chrome may ask once to let the site reach apps on this device → **Allow**.

## Build (PC)
`bash android/vyora-print/build.sh <versionCode> <versionName>` – needs `D:/Vyora-Android-Build` (JDK 17 +
Android build-tools 34) and the signing key `D:/Vyora-Secrets/vyora-print-release.jks` (+ `.pass`).
**Keep the key safe – every update must be signed with the same key.** The APK is copied to
`public/downloads/vyora-print.apk`. Server code is plain Java (`SlipServer.java`) and is tested on the PC with
`test/DesktopRun.java`.
