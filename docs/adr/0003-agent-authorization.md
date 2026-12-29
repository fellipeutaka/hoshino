---
status: accepted
---

# Separate agent authorization from browser sessions

The [remote MCP server](0002-remote-mcp-library-access.md) will use Streamable HTTP at `/mcp` with OAuth 2.1 and PKCE. Users will sign in to Hoshino and approve access in the browser so they can connect clients such as Codex and Claude Code without copying credentials. Each agent connection survives browser sign-out and can be revoked independently.

The **Connected apps** settings will show each client's name, permissions, connection date and last use. Active connections renew short-lived access tokens automatically and expire after 90 days of inactivity. Revocation takes effect on the next request. Account deletion revokes every connection.

## Consent

| Scope | Access | Default |
| --- | --- | --- |
| `stars:read` | Public starred repositories in the active library | On |
| `stars:read:private` | Private starred repositories in the active library | Off |
| `tags:read` | The full tag catalog and assignments on accessible repositories | Off |
| `tags:write` | Manage tags and assignments, with tag reading enabled automatically | Off |

Every connection includes `stars:read`. The other permissions build on it, so a request without it cannot be approved.

Access requires an explicit public or private classification from the [shared library visibility model](https://github.com/fellipeutaka/hoshino/issues/102) and the corresponding permission. Internal repositories have a different audience from private repositories, so the private grant excludes them. The first version has no internal repository permission. Unknown visibility is also excluded. Legacy rows without evidence need a manual sync before they can qualify. Consent must explain that visibility reflects the stored snapshot and may have changed on GitHub.

The consent screen must also explain that a tag name can reveal personal information even when its only assignments are on private or inactive repositories. Repository results, filter options, counts and assignments respect repository access. Without `tags:read`, agents cannot see tags or filter by tag or by the absence of tags.

## Changes and confirmation

With write access, agents can create tags and add or remove assignments on accessible repositories without further confirmation. Users can [review and undo agent changes](0004-agent-tag-changes.md) in Hoshino.

Renaming or deleting a tag affects the whole library, including assignments outside the agent's access. Both operations require the user to review the full impact and confirm in Hoshino. The limited agent response must respect the original grant.

The agent receives a confirmation URL and a `pending_confirmation` status. The user can approve or decline in Hoshino, and the agent can check the outcome. The request expires after 15 minutes and becomes invalid if the connection is revoked or the impact changes.

## Provider

Better Auth's OAuth provider issues the tokens from an instance of its own, so browser sessions keep their current storage and revocation rules. Tokens are opaque and tied to the grant by D1 foreign keys. The [authorization decision](../mcp-authorization.md) records the evidence, the rejected setup and the limits.
