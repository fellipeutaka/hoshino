# Hoshino security policy

## Supported versions

Hoshino has no versioned releases. The supported version is the latest commit on `main`. If you found the issue on an older revision, include its commit SHA.

## Report a vulnerability

Keep suspected vulnerabilities out of public issues, pull requests and discussions. Use [GitHub Issues](https://github.com/fellipeutaka/hoshino/issues) for ordinary bugs that do not expose sensitive information.

GitHub private vulnerability reporting is unavailable while this repository is private. Once the repository is public and reporting is enabled, open [Hoshino’s security advisories](https://github.com/fellipeutaka/hoshino/security/advisories) and select **Report a vulnerability**. If the button is missing, keep the details private until the channel is available.

The maintainer will monitor incoming reports and notifications once reporting is enabled. After submitting, follow the private report on GitHub for questions about reproduction, assessment of the impact and coordination of any fix or disclosure.

## What to include

Describe the affected feature, commit SHA, environment, expected and observed behavior, and who could be affected. Give minimal steps to reproduce the issue locally with synthetic data.

Sanitize even private reports and attachments before submitting them.

- Replace tokens, authorization headers and cookie values with `[REDACTED]`, including session cookies and `Set-Cookie` values.
- For OAuth callbacks, share only the path (e.g. `/api/auth/callback/github`). Remove the entire query string and fragment, including `code` and `state`.
- Copy only relevant log lines. Remove credentials, personal data and request bodies. Check screenshots for the same information.
- Replace private repository names and owners with placeholders such as `example-owner/example-repo`. Omit real URLs, IDs, descriptions and contents.

## Maintainer checklist at publication

Once the repository is public, complete these steps **before inviting contributions**.

1. As a repository administrator, open **Settings → Advanced Security** and select **Enable** next to **Private vulnerability reporting**.
2. On the maintainer’s administrator account, select **Watch → Custom → Security alerts** for this repository and enable email under [Notifications](https://github.com/settings/notifications) → **Subscriptions → Watching**. See [GitHub’s configuration guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository).
3. Ask a signed-in GitHub user who is not a repository collaborator to follow the reporting instructions above and submit a clearly labeled test using only fictional data.
4. Confirm the maintainer receives the notification and can open the report under **Security and quality → Advisories**. Reply with a regular comment on the private report. A confidential comment is hidden from the reporter.
5. Have the reporter confirm receipt of the reply. Check that a signed-out visitor cannot read the report, then select **Close security advisory** without publishing it.

If any check fails, fix the configuration and repeat the test before inviting contributions.
