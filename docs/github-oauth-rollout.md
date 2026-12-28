# GitHub OAuth safeguards

Better Auth encrypts GitHub access and refresh tokens on sign-in and refresh. Only server code may retrieve them. See [BR-003](BUSINESS-RULES.md#br-003-oauth-tokens-never-reach-the-client).

- Keep the same strong, high-entropy `BETTER_AUTH_SECRET` on every instance and through the [D1 cutover](d1-cutover.md). It protects sessions and credentials. Keep it and `GITHUB_CLIENT_SECRET` out of client variables, build output and logs. Do not log request headers, OAuth bodies, database parameters or private metadata.
- D1 starts with a fresh migration history. The historical PostgreSQL `0007_github_reconnect` cleanup was a one-time transition from plaintext. **Never run it against migrated accounts or a current backup.** It would erase newly encrypted credentials too. Only transfer from the encryption-enabled release. Investigate any source credential that fails decryption before proceeding.
- Keep accounts with missing credentials linked. Users can still browse. On manual sync they are prompted to sign out and sign back in with GitHub.
- Verify GitHub sign-in, session lookup, manual sync and logout. Authenticated POSTs to `/api/auth/get-access-token` and `/api/auth/refresh-token` must return HTTP 404. Inspect status codes only. Run `pnpm test tests/github-oauth.test.ts` for offline coverage with synthetic credentials.
- During recovery, keep traffic paused until the encryption-enabled release and original secret are in place. Restrict historical backups and logs until expiry. If exposure is suspected, revoke affected GitHub authorizations and have users reconnect.
