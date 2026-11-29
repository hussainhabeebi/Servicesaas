# ServBazaar Business — Android app

The owner/admin app as an installable APK (`com.servbazaar.business`). Like
`apps/staff-android`, it's a Capacitor shell around the live tenant app — here
opening `https://app.servbazaar.com/login?role=admin` — so every web deploy
reaches owners without reinstalling. Build steps are the same as the staff
app (see `apps/staff-android/README.md`): `pnpm build:debug` in this folder.
