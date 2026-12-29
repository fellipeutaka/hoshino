---
status: accepted
---

# Give agents scoped access to the Hoshino library over MCP

Hoshino will host a remote MCP server on its existing Cloudflare Worker so any signed-in user can connect an agent without installing a local bridge. The agent will interpret requests, classify repositories and make recommendations. Keeping that work in the user's chosen agent lets Hoshino offer the same library operations across clients without operating an inference service.

The official TypeScript MCP SDK will handle stateless Streamable HTTP requests. MCP and oRPC will authenticate callers separately and share the server-side library services so search and tag rules stay consistent. Grants, pending actions and resumable work must survive a change of Worker instance.

## Access boundary

Each agent connection can be revoked independently. The default grant allows reading public starred repositories in the user's active library. Reading private repositories, reading personal tags and managing tags require [additional consent](0003-agent-authorization.md). GitHub credentials stay on the server.

The [MCP tools](../mcp.md) let an agent discover available filters, inspect individual repositories and search, sort and page through permitted results. It supplies its own filter selection using the [same filtering rules as the app](0001-repository-attribute-filtering.md). Repository facts come from the latest manual sync snapshot. Tags reflect current edits.

The first version limits writes to Hoshino tags and their assignments. It supports creating, renaming and deleting tags, assigning and removing them from repositories, and applying changes in batches. Agents cannot trigger a sync, fetch repository files or change stars on GitHub.
