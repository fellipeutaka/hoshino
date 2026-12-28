# GitHub OAuth safeguards

Better Auth encrypts GitHub access and refresh tokens on sign-in and refresh. Only server code may retrieve them. See [BR-003](BUSINESS-RULES.md#br-003-oauth-tokens-never-reach-the-client).

- Keep the same strong, high-entropy `BETTER_AUTH_SECRET` on every instance and through the [D1 cutover](d1-cutover.md). It protects sessions and credentials. Keep it and `GITHUB_CLIENT_SECRET` out of client variables, build output and logs. Do not log request headers, OAuth bodies, database parameters or private metadata.
- D1 starts with a fresh migration history. The historical PostgreSQL `0007_github_reconnect` cleanup was a one-time transition from plaintext. **Never run it against migrated accounts or a current backup.** It would erase newly encrypted credentials too. Only transfer from the encryption-enabled release. Investigate any source credential that fails decryption before proceeding.
- Keep accounts with missing credentials linked. Users can still browse. On manual sync they are prompted to sign out and sign back in with GitHub.
- Verify GitHub sign-in, session lookup, manual sync and logout. Authenticated POSTs to `/api/auth/get-access-token` and `/api/auth/refresh-token` must return HTTP 404. Inspect status codes only. Run `pnpm test tests/github-oauth.test.ts` for offline coverage with synthetic credentials.
- During recovery, keep traffic paused until the encryption-enabled release and original secret are in place. Restrict historical backups and logs until expiry. If exposure is suspected, revoke affected GitHub authorizations and have users reconnect.

## Upgrade an existing D1 installation

Better Auth now identifies accounts by provider ID and account ID. Before applying `0001_account_provider.sql`, pause writes and take a D1 backup. Check that the following query returns no rows. Resolve conflicting links before continuing.

```sql
SELECT provider_id, account_id, COUNT(*)
FROM account
GROUP BY provider_id, account_id
HAVING COUNT(*) > 1;
```

Apply the pending D1 migration before starting the new Worker. It creates the new unique index first, then removes the legacy issuer index and column. Verify an existing account, a new sign-in and manual sync before reopening traffic. Rolling back to Better Auth 1.7.1 also requires restoring the previous schema and issuer values.
