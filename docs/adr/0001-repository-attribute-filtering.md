---
status: accepted
---

# Repository attribute filtering semantics

Hoshino filters starred repositories by public, private and internal visibility, fork/source, template, mirror, sponsorship eligibility, and the intentionally added archived attribute. Each attribute filter is tri-state (inactive, match, or exclude) and is represented in the API as `boolean | undefined`; active filters combine with `AND`, `source` means not fork, unknown values do not match an active filter, and filtering uses the last manual-sync snapshot without triggering an implicit sync. The UI keeps selections local and exposes `Any`, `Only`, and `Exclude` controls. Enrichment failures produce a partial sync that preserves base repository data and leaves unavailable attributes unknown. FR-006 is complete only when every supported attribute has a real data source.

## Repository visibility

Added for [#102](https://github.com/fellipeutaka/hoshino/issues/102). Hoshino originally stored only GitHub's `private` flag, which is also set on internal repositories and says nothing about whether GitHub explicitly reported a repository as public.

- **Evidence.** Manual sync classifies a repository only when GitHub's `visibility` is `public`, `private` or `internal` and agrees with the flag (`false` for public, `true` for the others). Any other combination is unknown and stored as `null`. An unknown value never fails the sync or makes it partial, because the star list is still complete and repositories missing from it must become inactive. A later sync that loses the evidence resets the classification to unknown.
- **One definition.** `classifyRepositoryVisibility` in `src/server/stars/repository-visibility.ts` is the only classifier for the library (the isolated [access pilot](../github-access-pilot.md) keeps its own check). Every consumer, including filters, exports and future agent access, reads the stored `star.visibility`.
- **Filters.** `isPublic`, `isPrivate` and `isInternal` are three attribute filters over that classification. Excluding one value matches the other two known values and never unknown. The `isPrivate` filter previously matched the raw flag. It now matches only explicit private visibility, so internal and unverified repositories no longer satisfy it.
- **Existing data.** The migration adds a nullable column and leaves every row unknown until the user syncs. The raw flag stays in `star.isPrivate` and in exports for compatibility.
