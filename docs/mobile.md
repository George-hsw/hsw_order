# Android app

HSW Orders runs on Android as a Capacitor wrapper around the web app (bundled `dist/`, id `au.com.hsw.orders`). There is no iOS app.

## Build the APK
- **GitHub:** Actions → "Android build" → Run workflow → download `hsw-orders-debug-apk`. Needs the repo secrets `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- **Locally:** install JDK 21 and Android Studio, then `npm run cap:sync`, open `android/` in Android Studio and press Run.

The debug APK installs on a phone directly (allow installs from this source). A signed release AAB for Google Play internal testing needs a keystore and a Play Console account, neither of which is set up yet.

## Native behaviour
- PDFs and CSVs open the Android share sheet (`src/lib/native.ts`, `saveOrShare`); the browser keeps its normal open/download.
- Camera, microphone and location permissions are declared in `android/app/src/main/AndroidManifest.xml`.
- Icon sources are in `resources/`; regenerate with `npx capacitor-assets generate --android`.
- After any web change, run `npm run cap:sync` and rebuild: the app contains its own copy of the site.
