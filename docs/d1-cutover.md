# Move an existing installation to D1

Schedule a maintenance window. One operator should control writes throughout. This runbook assumes the current encryption-enabled PostgreSQL release, UTC timestamp columns and a personal library that fits in memory on the operator's machine. PostgreSQL client tools are needed only here. The Worker never connects to both databases.

## Prepare and pause

1. Record the last good Worker version, Git commit, routes, account ID, AuthStorage namespace and Neon branch. Keep the old deployment configuration, encrypted backup of its secrets (including the Neon connection), and rollback access. Retain the **same** Better Auth secret, OAuth app, origin, Worker, SQLite class, namespace and named instance `better-auth`. Check the [OAuth safeguards](github-oauth-rollout.md).
2. Follow [deployment steps 1–2](deployment.md#deploy-a-new-installation) to create a fresh, private target, apply the D1 schema and confirm no pending migrations. For upstream, use only the maintainer's personal account. Verify the full account and database IDs in the dashboard, CLI, environment and Build Output. Never reuse a dev or test database.
3. Prepare the four production Worker secrets as described in [deployment step 3](deployment.md#deploy-a-new-installation). Deploy maintenance to the same Worker. Check the prebuilt output before publishing. Keep alternate routes, previews, jobs and direct writers blocked. Check both auth and RPC return uncached 503 responses. Wait for in-flight sign-ins, syncs and tag edits to finish and confirm writes have stopped. Leave the Durable Object in place.

```sh
HOSHINO_MAINTENANCE=1 pnpm exec cf build
pnpm exec cf deploy --prebuilt --dry-run
pnpm exec cf deploy --prebuilt
```

## Protect the source

Use an encrypted private volume **outside all checkouts**. Set `BACKUP_ROOT` to its path. Use a protected libpq service and passfile for a direct TLS connection to the verified Neon primary. Check database, schema, UTC convention and branch in advance. Avoid credentials in shell history, command arguments and logs. Disable shell tracing. The following example uses a libpq service named `hoshino-source`.

```sh
set -eu
umask 077
export PGSERVICE=hoshino-source PGCLIENTENCODING=UTF8
private=$(mktemp -d "${BACKUP_ROOT:?}/hoshino.XXXXXXXX")
pg_dump -Fc -f "$private/before.dump"
pg_restore --list "$private/before.dump" > "$private/contents"
psql -XqAt -v ON_ERROR_STOP=1 -f scripts/cutover/export.sql > "$private/library.json"
(cd "$private" && shasum -a 256 before.dump library.json > checksums)
```

Test restoring the dump into an empty isolated PostgreSQL database before relying on it. Keep Neon intact and quiescent. The transfer export reads all six persistent tables under one read-only repeatable-read snapshot. Historical session rows remain outside the export. Never import them into AuthStorage. Treat both files as secrets, limit retention and keep the checksums with the protected backup.

## Import and verify

Use a trusted operator shell with `BETTER_AUTH_SECRET` from the existing installation and a temporary, account-scoped D1 write token in `CLOUDFLARE_API_TOKEN`. Confirm `CLOUDFLARE_ACCOUNT_ID` and `HOSHINO_D1_ID` again. Set `TARGET` independently to the verified `account-id/database-uuid` from the dashboard. Keep the snapshot at mode 0600. The command sends parameterized queries over HTTPS to the D1 API. Only counts and sanitized errors should appear in the terminal.

```sh
(cd "$private" && shasum -a 256 -c checksums)
pnpm exec tsx scripts/cutover/run.ts import "$private/library.json" "${TARGET:?}"
pnpm exec tsx scripts/cutover/run.ts verify "$private/library.json" "$TARGET"
```

- Require both commands to exit successfully. The importer rejects a nonempty destination, invalid timestamps, integers outside JavaScript's safe range and unreadable GitHub tokens. Ciphertext is copied unchanged. Missing credentials stay null.
- D1 stores and sorts UTC timestamps as integer microseconds since the Unix epoch, preserving all six PostgreSQL fractional digits. Application reads return JavaScript Dates with millisecond precision. New Date values and SQLite defaults write multiples of 1,000 microseconds.
- Validation reads back every record by owner and stable identity, including inactive stars, and compares every transferred field. This checks per-user counts, links, repository IDs, timestamps, nullable attributes, tag assignments and credential bytes. It also requires a clean `PRAGMA foreign_key_check`. Check the printed totals against the source. Keep traffic paused on any discrepancy.
- Writes occur in ordered chunks. After interruption, recheck the checksums and target, then run the same command with `resume` in place of `import`. It verifies existing rows against the original snapshot before inserting missing rows and never overwrites a mismatch. Rerun `verify`. If the target diverged, preserve it for diagnosis and start with a fresh target. Never resume after application writes have started.
- Revoke the temporary token, clear operator-only secrets from the shell and recheck the deployment identity.

## Switch and smoke test

Unset `HOSHINO_MAINTENANCE`, rebuild and follow [deployment steps 3–4](deployment.md#deploy-a-new-installation). Keep public ingress restricted to the operator during smoke checks, including the workers.dev route. Verify the production UUID, AuthStorage export and the original origin. An existing unexpired cookie should open the same library, including private stars, dates and tags. Check accented and long search terms and combined filters. Verify another user cannot read the library.

**Treat any request capable of refreshing a session or account as a possible write.** Record the cutover time. Check a fresh sign-in, manual sync, tag edit, both blocked token routes and logout with the old cookie rejected on the next request. Reopen traffic only after validation and smoke checks pass. Monitor authentication, D1 errors, sync failures and unexpected empty libraries. Keep Neon available until a separate retirement decision.

## Roll back

- **Before writes resume**, keep maintenance or the ingress block active. Restore the saved encryption-enabled Worker version and its original Neon configuration and secrets. If a version rollback cannot restore bindings, redeploy the recorded commit with the saved configuration. Verify the exact Neon branch, unchanged AuthStorage namespace and Better Auth secret. Check an existing session, library and tags through the previous app before reopening traffic. Retain the D1 target for diagnosis.
- **After any possible D1 writes**, block ingress and drain writers again. Preserve D1 with a protected export and record its Time Travel bookmark. Preserve Neon too. Compare D1 with the original snapshot by stable ID and owner in an isolated environment. Include new or deleted users, account links, refreshed credentials, verification records, tags, assignments and active/inactive stars. A GitHub resync cannot recover user edits. Prefer a forward fix if there is any uncertainty.
- For a necessary rollback after writes, restore the original dump into an isolated Neon branch. Apply reviewed differences transactionally, using parents first for inserts and children first for deletes. Convert integer microseconds back to UTC timestamps without rounding through JavaScript Dates. For a PostgreSQL `bigint` value `us`, use `timestamp 'epoch' + (us / 1000000) * interval '1 second' + (us % 1000000) * interval '1 microsecond'`. Convert integer flags to nullable booleans. Omit D1-only sync markers, preserve ciphertext and keep session state in the same Durable Object. Re-export this candidate and compare all persistent fields, counts per owner and foreign keys against the paused D1 data. Require an exact match apart from storage representations before switching the previous Worker to that branch. Validate with the previous app before lifting maintenance. Keep both backups until recovery is confirmed.

## Rehearse without production access

Run `pnpm test tests/cutover.workers.test.ts` for synthetic local D1 import, interruption, ownership, credential and mismatch cases. For a full drill, use an isolated copy of the previous release and an empty PostgreSQL database. Apply the previous migrations **before** seeding fictitious users, encrypted credentials, a historical session, a large repository ID and tagged active and inactive stars. Record the previous app's list response. Run the export above with the test service. Use disposable isolated infrastructure for import. Restore with `pg_restore --exit-on-error --dbname=... "$private/before.dump"` into another empty test database, point the previous release at that restore and compare the list, tags, timestamps and credential usability with the recorded baseline.
