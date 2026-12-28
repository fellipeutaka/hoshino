# Revisit Hoshino on mobile

Hoshino works online in a browser or a standalone window. Both open the same library at `/`. Opening, returning, searching and filtering read the stored snapshot. Choose **Sync starred repos** to ask GitHub for updates. Hoshino registers no service worker and offers no offline library.

## Install or keep using the browser

- **Chromium** — Open the HTTPS home page. Look for **Install** in the address bar or **Install app** under **Add to Home screen** in the browser menu. Wording and availability depend on the browser, device and profile. A shortcut that opens a tab is a useful bookmark, but does not verify standalone installation.
- **iPhone and iPad** — In Safari, use **Share → Add to Home Screen**, enable **Open as Web App** when offered and tap **Add**. Launch from the new icon. Safari may use the Apple touch icon. Chromium may crop the maskable icon to match the launcher.
- **Browser fallback** — If installation is unavailable, bookmark the home page. The same sign-in, search, filters, tags, pagination and manual sync work in a tab. No install prompt is required.

GitHub authorization can open a separate browser window. Complete the flow where it started. The installed app and a tab may have separate cookies. If the callback lands in the browser, return to Hoshino and check the account shown in **Sign out**. If the app still asks for sign-in, sign in from there or continue in the authenticated tab. Never copy callback URLs or cookies between windows. Sign out in each independent session on a shared device.

## Validation checklist

Use a clean test profile, an isolated HTTPS test origin with a matching OAuth callback, two test accounts with distinct libraries and enough synthetic stars for multiple pages. Keep production credentials and data out of the test. Record the build, OS, browser, launch context and outcome for each case. Distinguish simulated OAuth and reduced viewport checks from authorization on a device with its software keyboard.

1. Open the home page in a normal tab and follow each supported installation path. Check the Hoshino name and icon on the launcher, then launch from the icon after closing the tab. Confirm the same origin and `/` without a query or fragment, standalone display without browser chrome and no clipping of the icon. Repeat in a tab without installing.
2. Sign in with GitHub, check the return to `/` and verify account A. Reopen from the icon and switch away and back quickly. While the session check is pending, private controls and results should be hidden. A successful warm return to the same account should retain the search. A cold launch may reset filters.
3. Sign out, reopen and try Back and Forward. Check that repositories, tags, search text and sync messages disappear. Sign in as B and verify only B's data appears, including while results load. Repeat with sign-out or account change in a window sharing the same session. Interrupt the connection during a return, then reconnect and choose **Retry session check**. No previous library should appear before verification.
4. At 320 CSS pixels wide and in landscape with display cutouts, type in **Search** and press the keyboard search key. Check focus moves to the results. Combine owner, multiple primary languages, repository attributes and a tag. Dismiss the keyboard after selecting a language. Check the header and sync button still fit at the original scale and pinch zoom still works. Verify options remain reachable with the keyboard open.
5. Create, rename, assign and remove a 50-character unbroken tag. Check long account and repository names wrap, controls respond to taps, and the page has no horizontal scroll. Try a numeric page jump and the navigation buttons. Confirm the results come into view and controls and notices clear the home indicator.
6. Check that only an explicit tap on **Sync starred repos** sends a sync request. Confirm that installation registers no service worker. Repeat the library checks in a regular tab.

For local regression coverage, run `pnpm test`, then `HOSHINO_CUSTOM_DOMAIN=1 pnpm run build` and `pnpm run test:domain`. The latter uses the built Worker in Miniflare with synthetic credentials and stubbed GitHub responses. It checks the served manifest, icons, viewport and OAuth routes. Device installation and keyboard behavior require separate checks.

## Local verification

On 28 December 2026, Miniflare served the built Worker and its release manifest on localhost. The checks used isolated D1 and AuthStorage, two synthetic GitHub accounts and 54 fixture repositories. A local redirect replaced GitHub's consent page, preserving the OAuth state and returning a test code to Hoshino's callback. The Worker exchanged the code and read profiles and stars from a GitHub stub.

- **Chrome for Testing 159 on macOS** reported no manifest or installability errors and fetched the regular and maskable icons. The DevTools installation initially launched a tab. Choosing the standalone window preference opened `/` in standalone mode on both launch and reopen.
- **Safari on an iPhone 17e simulator running iOS 27.3** offered **Share → View More → Add to Home Screen** with the name Hoshino and **Open as Web App** enabled. Tapping the Hoshino icon launched `/` without Safari controls. The software keyboard's search key moved focus to the result count. Selecting a language no longer left the view zoomed in.
- **Both installed apps** returned home after the simulated authorization, retained the session across relaunch and removed the previous library on sign-out and account change. Reopening did not trigger a sync. In Chrome, simulated history restoration kept the same user's search, hid the library on a failed session check and allowed a retry.
- **A regular 320 × 360 CSS pixel Chromium tab** showed eight expected matches after combining search, owner, language and visibility. Assigning a 50-character tag and filtering by it narrowed the result to one. Removing the assignment and deleting the tag restored the eight matches. These actions and navigation through three pages caused no horizontal page overflow.

Installation saved a trip through the browser to reopen the library. The checks did not cover Android installation, physical devices or an external browser handoff through GitHub's consent screen.
