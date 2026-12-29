# Public homepage analytics

Cloudflare Web Analytics is optional and off by default. The maintainer must approve activation separately, after the [custom domain cutover](custom-domain.md) and publication of the privacy policy. The site works with analytics blocked. No new Worker secret, account access or production data is needed to rehearse.

## What gets counted

Only a production build with the custom domain flag and a valid public site token can load the script. Both the original navigation and current URL must be exactly `https://hoshino.fellipeutaka.com/`. The first completed session check must succeed with no session. Detectable redirects, unknown navigation timing, other hosts, callback parameters, fragments, direct policy visits, failed session checks and signed-in documents are excluded. Signing out never starts measurement in the library document.

The beacon reads `document.referrer`. A missing referrer or exactly the HTTPS root of github.com, www.google.com, www.bing.com or duckduckgo.com is eligible. Entire visits with other referrers are skipped. Treat results as a subset of landings. An empty referrer can also mean the browser suppressed it.

The [manual script](https://developers.cloudflare.com/web-analytics/get-started/) runs once with [SPA reporting disabled](https://developers.cloudflare.com/web-analytics/get-started/web-analytics-spa/). Public navigation between home and the policy adds no page views. If the script is still loading, the policy opens immediately in a new document. The homepage visit may go uncounted because the browser cancels the script. Once the script loads or fails, the link uses client-side navigation.

A [separate performance report](https://developers.cloudflare.com/web-analytics/data-metrics/data-origin-and-collection/) may arrive when the page becomes hidden. It shares the page load ID and can describe the currently visible public path. [Performance attribution](https://developers.cloudflare.com/speed/observatory/rum-beacon/) can include element selectors and resource URLs. A session established in another tab therefore triggers a full reload before the library can render. Keep private content out of measured documents when adding routes.

## Rehearse locally

Use a clean shell with synthetic app settings, no production bindings and no deployment credentials. Follow the [local setup instructions](../README.md#local-development) to install dependencies. Download the public script outside the checkout for inspection. Never put a real token into this test. The tests use local Miniflare, simulated GitHub authorization and intercepted Chromium requests. They send no analytics to Cloudflare.

```sh
pnpm exec playwright-core install chromium --only-shell
unset HOSHINO_ANALYTICS_TOKEN HOSHINO_CUSTOM_DOMAIN
pnpm run build
pnpm run test:domain
pnpm run test:analytics

beacon=$(mktemp)
curl -fsSL https://static.cloudflareinsights.com/beacon.min.js -o "$beacon"
openssl dgst -sha384 -binary "$beacon" | openssl base64 -A
HOSHINO_CUSTOM_DOMAIN=1 HOSHINO_ANALYTICS_TOKEN=0123456789abcdef0123456789abcdef pnpm run build
HOSHINO_TEST_BEACON="$beacon" pnpm run test:analytics
rm "$beacon"
pnpm run build
```

Without `HOSHINO_TEST_BEACON` the suite expects analytics off. With the file it checks the activated synthetic build, including the real script's load and visibility payloads. The [Cloudflare FAQ](https://developers.cloudflare.com/web-analytics/faq/) explains that the manual script has no stable version URL. Compare the digest with the [integrity pin](../src/features/auth/hooks/use-public-analytics.ts). A change deliberately stops execution. Review the new script, data fields, destinations and policy before updating the digest and repeating both checks. Never deploy a rehearsal build.

## Operator activation and verification

1. Confirm the intended Cloudflare account and exact site `hoshino.fellipeutaka.com`. Check zone-wide settings, Observatory, Pages, Zaraz and other loaders for automatic insertion. Keep them off. HTML responses include `Cache-Control: no-transform` as an extra safeguard. If the zone cannot isolate this setup, leave collection off.
2. Under Web Analytics → Manage site select **Enable with JS Snippet installation**. Avoid one-click injection, including regional automatic modes. Use only the public 32-character lowercase hexadecimal site token from the snippet. Never use an API token or paste the snippet into HTML. Confirm any regional or consent requirements before proceeding.
3. In the approved production build shell keep `HOSHINO_CUSTOM_DOMAIN=1` and set `HOSHINO_ANALYTICS_TOKEN` to the public site token. Follow the [existing deployment procedure](deployment.md#deploy-a-new-installation) with the verified production database and unchanged secrets. A runtime variable alone cannot activate a built client.
4. In a fresh signed-out profile inspect Network with Preserve log. Visit the exact homepage directly. Expect one script fetch from `static.cloudflareinsights.com/beacon.min.js` and a load POST to `https://cloudflareinsights.com/cdn-cgi/rum`. Visit the policy and return. Hide the tab to flush available vitals. Check the page load ID, public location, referrer, timings, selectors and resource URLs. Verify no second load or same-origin `/cdn-cgi/rum` request. Review headers and bodies privately. Never save or share raw traces.
5. Repeat the local scenarios using synthetic markers only. Check OAuth return, signed-in search, tags, policy navigation, sign-out, and a second tab signing in. No library document should request the script or send a report. Block the script and reporting host, then verify sign-in and library use still work.
6. In Web Analytics filter by the exact host, path and UTC window. Confirm the visit, expected referring origin when available, page load time and available Core Web Vitals. Allow for processing, sampling and browser support. Record only the version, UTC window, host and sanitized outcomes. A local pass cannot verify dashboard ingestion.

## Disable

On unexpected requests, data or missing verification, select **Disable** for the site, check all injection sources again and remove `HOSHINO_ANALYTICS_TOKEN` from the build environment. Rebuild and publish through the approved procedure, retaining the custom domain flag. Check fresh documents for zero script and reporting requests. Already open pages can still flush metrics until reloaded. Disabling the feature does not erase previously collected reports.
