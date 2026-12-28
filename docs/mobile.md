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
