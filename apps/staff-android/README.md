# ServBazaar Staff — Android app

An installable Android app (APK) for crew members. It's a thin
[Capacitor](https://capacitorjs.com) shell that opens the live tenant app at
`https://app.servbazaar.com/login?role=staff`, so staff get My Day (clock
in/out, customer routines, tasks, work log), My Jobs and My Attendance —
and every web deploy reaches them without reinstalling the APK.

- **App id:** `com.servbazaar.staff` · **Name:** ServBazaar Staff
- **Permissions:** Internet, location (attendance GPS — optional, the app
  works if a staff member denies it).
- **Offline:** shows `www/offline.html` with a retry button.
- Phone / WhatsApp links open the phone's dialer / WhatsApp app.

## Build

Needs JDK 21 and the Android SDK (`platforms;android-35`,
`build-tools;35.0.0`, `platform-tools`) with `ANDROID_HOME` set.

```sh
pnpm install
cd apps/staff-android
pnpm build:debug     # -> android/app/build/outputs/apk/debug/app-debug.apk
```

`build:release` needs a signing key in `android/keystore.properties`
(never commit the keystore). Keep the same key for every release, or
installed copies can't be updated.

To point the app at another host (e.g. staging), change `server.url` in
`capacitor.config.json` and run `pnpm sync`.
