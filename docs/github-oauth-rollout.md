# GitHub OAuth rollout

Migration `0007_github_reconnect` clears GitHub access, refresh and ID tokens and their expiry dates. It preserves account links, users, sessions, starred repositories and tags. Existing users can still browse their libraries. On their next manual sync, users with cleared credentials will see a prompt to sign out and sign back in with GitHub. They can then sync again.

Better Auth 1.7.1 encrypts new access and refresh tokens on sign-in and refresh. Enabling encryption alone leaves old plaintext in place and Better Auth can still read it.

## Cutover

1. Keep the same strong, high-entropy `BETTER_AUTH_SECRET` in the server secret store on every instance. It protects both sessions and OAuth credentials. Keep it and `GITHUB_CLIENT_SECRET` out of client variables, build output and logs. Avoid logging request headers, OAuth bodies or database parameters.
2. Put the deployment in maintenance mode, including previews or other instances sharing this database. Block auth and sync traffic and drain in-flight requests. Old versions can still write plaintext and expose the token endpoints.
3. With the target database configured for Drizzle, run `pnpm run db:migrate`. Use a direct Postgres connection for the CLI. The migration journal records the cleanup once. Schema push skips data migrations.
4. **Before any sign-in**, run the following count against the primary database. Require zero. If the count is nonzero, keep traffic paused, find any remaining writers and rerun the cleanup SQL in [0007_github_reconnect.sql](../drizzle/0007_github_reconnect.sql). Repeat the check. The SQL is safe to repeat during this pause. Replaying it after sign-ins would clear newly encrypted credentials too.

   ```sql
   SELECT count(*) AS remaining_github_credentials
   FROM "account"
   WHERE "provider_id" = 'github'
     AND ("access_token" IS NOT NULL OR "refresh_token" IS NOT NULL
       OR "id_token" IS NOT NULL OR "access_token_expires_at" IS NOT NULL
       OR "refresh_token_expires_at" IS NOT NULL);
   ```

5. Deploy the encryption-enabled version to every instance before reopening traffic. Confirm GitHub sign-in, session lookup, manual sync and logout. An authenticated POST to either `/api/auth/get-access-token` or `/api/auth/refresh-token` must return HTTP 404. Check status codes only. Use `pnpm test tests/github-oauth.test.ts tests/github-reconnect.test.ts` to verify storage, decryption, refresh, HTTP responses and cleanup with synthetic credentials offline.

## Drizzle CLI resolution

With pnpm’s global virtual store, Drizzle Kit can report `Please install latest version of drizzle-orm` even with the lockfile installed. From the repository root in a shell with the target environment already loaded, check the migration files with the local CLI workaround below. The check reads the migration files offline. Use the same invocation with `migrate` in place of `check` only at step 3.

```sh
NODE_PATH="$(cd node_modules/drizzle-kit && cd -P .. && pwd)" \
  node --preserve-symlinks-main node_modules/drizzle-kit/bin.cjs check
```

## Recovery

Keep traffic paused if migration or deployment fails. Roll forward with the same secret and encryption enabled. Never restore a plaintext-writing build to service. If a backup is restored, repeat the cleanup and zero-count check before allowing access, even if the migration journal already lists the migration.

Clearing database fields does not revoke existing GitHub grants or erase historical backups. Restrict access to pre-cutover backups and logs until they expire. If exposure is suspected, revoke affected GitHub authorizations and have users reconnect.
