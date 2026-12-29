# Read-only MCP release

**Status on December 29, 2026 — off by default.** Local checks for [#113](https://github.com/fellipeutaka/hoshino/issues/113) passed against the built Worker. No deployment was made. Keep access off until the isolated deployment checks below pass.

## Release controls

| Build setting | Result |
| --- | --- |
| `HOSHINO_MCP_RELEASE` unset or `off` | No agent access, discovery, approval or Connected apps |
| `HOSHINO_MCP_RELEASE=read` | Authorization and the [five read tools](mcp.md#reading-the-library) |
| Any other release value | Configuration fails |

The development flags `HOSHINO_MCP=1` and `HOSHINO_MCP_WRITES=1` are ignored by production builds. We inspected the generated Worker configuration with the read release and the development write switch together. It enabled only read access. Both [budget configurations](mcp-limits.md) are bound to the Worker. A production build cannot enable writes. [Write load measurements](mcp-limits.md#write-costs) identify additional blockers for a future release.

## Reproduce locally

Use the synthetic CI environment and leave production credentials, database IDs and exports out of the checkout. Run from the project root with dependencies installed. The suites migrate isolated D1 databases and use SQLite-backed AuthStorage. The HTTP suites exercise different Worker bindings, including rollback, using the same bundle.

```sh
HOSHINO_MCP_RELEASE=read pnpm run build
pnpm run test:mcp
pnpm run test:connections
pnpm run test:analytics
pnpm run rehearse:mcp
pnpm run build
```

The client rehearsal requires both CLIs, Python 3 and Chromium. Each client runs in an empty temporary home with file credentials and a keychain stub. The browser and Worker use loopback, simulated GitHub responses and a local model that requests each tool in turn. The installed CLIs drive OAuth and MCP against the built Worker and its local database. Codex gets a configuration entry directly because its add command opens the default browser. Claude Code runs its add command. Neither needs a paid model account.

### Compatibility observed

| Behavior | Codex 0.180.0 | Claude Code 2.1.358 |
| --- | --- | --- |
| Discovery | `initialize`, 2025-06-18 | `server/discover`, 2026-07-28 |
| Decline, then approve public stars and tags | Passed | Passed |
| Summary, filters, tag catalog, filtered search and repository lookup | All five returned results | All five returned results |
| Disable access, then restore it | 404, then all five worked | 404, then all five worked |
| Browser sign-out and simulated access token expiry | Renewed and read | Renewed and read |
| Revocation from Connected apps | Access and renewal refused | Access and renewal refused |
| Reconnect | New registration | Reused registration |
| Exhaust a short test budget | Model received wait, new session lacked tools, recovered after wait | Same |
| Delete the synthetic account | Access and renewal refused | Access and renewal refused |

The model received the synced repository and the owner's tag. Both optional read permissions started unchecked. The [authorization notes](mcp-authorization.md) include the sanitized renewal sequence. Do not publish raw client output, OAuth URLs, headers or payloads.

### Privacy and isolation

- The Worker tests cover all four combinations of private repository and tag access. Internal, unclassified and inactive repositories stay hidden. Tag consent exposes all names, including unused and hidden-only tags. Counts, assignments and search results cover only accessible repositories.
- The read-only tool listing and OAuth discovery exclude writes. Calling a write or a confirmation tool directly fails. Agent responses use `no-store` and `noindex`. The retired host returns 410.
- Tests check the entire Worker log for the permission matrix and a forced database error. Logs contain aggregate counters or a tool and error class. No private repository or tag content appeared.
- An intercepted Chromium run with a synthetic analytics token enabled saw no analytics requests while viewing approval, a named connection and the policy. The keyboard checks cover returning to Connected apps, reviewing permissions and revoking access on a phone-sized screen.

## Before enablement

1. **Release blocker** — repeat the [PRD compatibility checks](mcp-prd.md) against an authorized, isolated development deployment with its own credentials, D1 and AuthStorage. Confirm HTTPS discovery, consent, all five tools, renewal and revocation from both clients with test identities. Local simulation does not verify the deployed OAuth callback, edge routing or provider behavior.
2. **Release blocker** — measure deployed Worker CPU against the 10 ms Workers Free limit, especially for `get_library_summary` and `list_filters`. Use at least 5,000 synthetic repositories and include heavily tagged libraries. Confirm D1 headroom alongside sync and web usage. The [local row measurements](mcp-limits.md#library-reads) cannot establish edge CPU or account-wide capacity.
3. After authorization and successful checks, apply the migrations through `0012_star_read_costs` or later, preserve the origin, bindings and secret, and use the [deployment procedure](deployment.md) with the read release setting. Verify discovery, the five-tool listing, the privacy disclosure and the Connected apps link before announcing access.

## Rollback

Rebuild and release the same code with `HOSHINO_MCP_RELEASE=off`. Keep D1, AuthStorage and the migrations in place. Verify that discovery, MCP, renewal and connection pages return 404 and the library still works. Local tests kept the signed-in browser session, listed stars, created and assigned a tag, synced, exported and deleted another account while access was off.

Disabling access pauses existing grants. Expiry continues, and account deletion still removes connections. Re-enabling restores unexpired grants without another approval. For an incident requiring permanent revocation, a flag change alone is insufficient. This rollback covers a read-only launch. Once writes ship, a rollback must also preserve history cleanup and the owner's ability to undo changes.
