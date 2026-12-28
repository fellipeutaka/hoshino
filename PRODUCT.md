# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers and technical users who save GitHub repositories as a personal research library and need to find a useful repository again without browsing an undifferentiated list of stars.

## Product Purpose

Hoshino lets people search, filter, and organize their GitHub starred repositories. Success means finding a relevant saved repository quickly and keeping the local library current when the user explicitly chooses to sync it.

## Positioning

Hoshino combines full-text search with owner or organization, multiple-language, and repository-attribute filters. The combination is the product's distinctive mechanism: GitHub's native starred-repository view does not offer these filters together.

## Operating Context

The user signs in with GitHub OAuth, triggers a manual sync when they want fresh data, then searches and narrows the resulting repository library. Hoshino reads GitHub data through the authenticated API, stores the synchronized records in Cloudflare D1, and is designed for edge deployment on Cloudflare Workers.

## Capabilities and Constraints

- GitHub OAuth authentication and immediate session invalidation.
- Manual synchronization only; no background or scheduled resync.
- Full-text search, owner or organization filtering, multi-language filtering with OR logic, and repository visibility/type filters.
- User categorization through tags or lists is part of the planned product capability.
- OAuth tokens remain server-side.
- Sync must handle GitHub's authenticated rate limit across paginated star lists.
- Session data is cached for the authenticated workflow.

## Brand Commitments

The product name is Hoshino. The interface should feel like a focused personal index rather than a social feed, and it must not fabricate testimonials, repository data, or product claims that are not present in the repository or returned by GitHub.

## Evidence on Hand

- Functional requirements: `docs/REQUIREMENTS.md`.
- Business rules: `docs/BUSINESS-RULES.md`.
- Current product routes and components under `src/routes/` and `src/features/`.
- GitHub repository records are the primary runtime content; no testimonials or editorial marketing assets are available.

## Product Principles

1. Make saved knowledge retrievable.
2. Give the user control over when external API work happens.
3. Preserve the meaning of the source repository while making it easier to scan.
4. Prefer a calm, dense working surface over feed-like distraction.

## Accessibility & Inclusion

The product-specific accessibility standard has not been separately specified. New surfaces should retain semantic HTML, keyboard-operable controls, visible focus, readable contrast, and error states that do not rely on color alone.
