---
status: accepted
---

# Repository attribute filtering semantics

Hoshino filters starred repositories by public/private visibility, fork/source, template, mirror, sponsorship eligibility, and the intentionally added archived attribute. Each attribute filter is tri-state (inactive, match, or exclude) and is represented in the API as `boolean | undefined`; active filters combine with `AND`, `source` means not fork, unknown values do not match an active filter, and filtering uses the last manual-sync snapshot without triggering an implicit sync. The UI keeps selections local and exposes `Any`, `Only`, and `Exclude` controls. Enrichment failures produce a partial sync that preserves base repository data and leaves unavailable attributes unknown. FR-006 is complete only when every supported attribute has a real data source.
