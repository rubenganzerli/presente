# Presente, the store app

The same Presente as https://presente.rubenganzerli.com, in Google Play and the App Store.

- **Shell.** Capacitor opens the live site (`capacitor.config.json`), so every web release reaches
  the app at once. `www/` is only the page shown without a connection.
- **The bell.** The one native part: at the end of each block a local notification rings, with
  the screen locked or the app closed (`Bell` in `../app.js`; nothing leaves the phone). In the
  app there is no service worker and no install toast (`../install.js`).
- **Icons.** `python3 ../tools/app-icons.py <fonts>` draws every icon from the geometry of
  `../icon.svg`, then `npx @capacitor/assets generate --ios --android` fills the native sets.
- **Listing.** `store/android` (Play) and `store/ios` (App Store), Italian. Screenshots:
  `../tools/store-shots.cjs`, framed by `../tools/store-frame.py`.
- **Shipping.** `.github/workflows/android.yml` and `ios.yml` build every push; a push to main
  signs and sends to the Play closed test and to TestFlight with the App Store page, once the
  secrets are set (the same names as Grow: `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `PLAY_SERVICE_ACCOUNT_JSON`, `ASC_KEY_ID`,
  `ASC_ISSUER_ID`, `ASC_KEY_P8`).
- `npm test` holds the shell, the bell and the listing limits.
