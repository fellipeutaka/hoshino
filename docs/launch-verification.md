# Public launch verification

Use this checklist for [#48](https://github.com/fellipeutaka/hoshino/issues/48). Record the candidate commit, environment, date, result and a sanitized evidence link for each check in the integration PR. Mark missing evidence as pending. Repeat affected checks when the candidate changes.

The maintainer controls repository visibility, live configuration and rollout. Keep credentials, callback URLs with parameters, user data and raw logs out of the evidence.

## Reproduce the candidate locally

Start from a clean checkout with the Node.js LTS and pnpm versions in the [README](../README.md). Use the local environment example with a fresh local secret and dummy GitHub values. Leave production bindings and credentials unset.

```sh
git rev-parse HEAD
pnpm install --frozen-lockfile
pnpm run db:migrate
pnpm test
pnpm run type-check
pnpm run lint
pnpm run build
```

Run `pnpm test tests/library.workers.test.ts -t "returning account"` to isolate the account switch. The Worker test uses synthetic GitHub responses, isolated D1 migrations and local AuthStorage. It checks a manual sync, a tagged filter selection, immediate logout, isolation and the returning user's snapshot.

## Before opening the repository

- [ ] Compare the approved permission model with the development provider results and the signed-out disclosures. Verify denial, reduced access, revocation and reconnect. Confirm that inaccessible repositories disappear from results, counts, filters and tag operations. Require the maintainer's decision on the pilot before rollout.
- [ ] Sync the first of two development accounts. Give two unarchived repositories from the same owner the same tag, one in Rust and one in TypeScript. Include three more tagged repositories that each differ in just one criterion (another owner, another language or archived) and one otherwise matching untagged repository. Select that owner, both languages and the tag, and exclude archived repositories. Verify that only the two tagged matches remain.
- [ ] Sign out and verify the old session loses access immediately. Check the second account sees none of the first account's repositories or tags. Sign back into the first account without syncing. Compare the entire unfiltered snapshot, including the untagged repository, and both filtered matches with the results before sign-out.
- [ ] Attach sanitized evidence for [#53](https://github.com/fellipeutaka/hoshino/issues/53) from a concurrent duplicate sync. Show the rejected request's HTTP 429 response and retry timing. Verify that the rejected request made zero GitHub API calls and zero library writes and left the snapshot intact. Distinguish its activity from the accepted sync.
- [ ] On a disposable development account, cancel deletion and verify the library survives. Then confirm deletion with another session open and a sync in flight. Check both sessions lose access, a new sign-in starts empty and the second account is unchanged. Compare the published retention terms against the actual cleanup and operator settings.
- [ ] Review the sanitized audit of publishable history, discussions, assets and CI output through the candidate commit. Confirm remediation and rechecks, license and attribution, and a working private reporting path. Record any checks that require public visibility for the maintainer to verify at publication.

## Before announcing the hosted app

- [ ] After the authorized domain change, check HTTPS at `https://hoshino.fellipeutaka.com`. Verify ordinary visits from the previous host reach it once. Confirm sensitive callbacks and authenticated API requests stay on their original host. Verify the returning library with an approved test account and review the rollback plan.
- [ ] Check the signed-out home and privacy pages on a narrow screen and with a keyboard. Confirm a combined-filter example, clear sign-in permissions and distinct source and sign-in links. Verify there is no library fetch or sync while signed out.
- [ ] Inspect the initial HTML without JavaScript. Check canonical URLs, titles, descriptions and social cards for duplicates, starter text and private data. Fetch the preview, favicon, manifest and referenced icons anonymously. Verify content types, dimensions and the manifest start URL.
- [ ] Check the public repository link, About panel, preview, README, license detection, contribution and security links, and issue forms as an outside visitor. Follow the contributor instructions from a clean checkout. Verify a fork-safe PR run with read-only permissions and no deployment secrets, including evidence that a failing check fails the run.
