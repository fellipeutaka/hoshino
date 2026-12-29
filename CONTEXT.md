# Hoshino

Hoshino is a personal library for organizing GitHub repositories that a user has starred.

## Repositories

**Starred repository**: A GitHub repository saved by a user through a GitHub star and included in that user's Hoshino library. _Avoid_: saved repository, bookmarked repository

**Primary language**: The single language GitHub identifies as the main language of a repository. A repository may have no primary language. _Avoid_: all repository languages, language breakdown

## Filtering

**Language filter**: A filter over primary-language labels selected by the user. With multiple selections, a starred repository matches when its primary language is any selected label; a repository without a primary language does not match an active language filter. _Avoid_: language search, language tag

**Filter selection**: The set of active criteria used to narrow a user's starred repositories. An empty language selection imposes no language criterion; language criteria combine with other filter groups. _Avoid_: filter state, query parameters

**Attribute filter**: A criterion over one repository attribute. An attribute filter can be inactive, require matching repositories, or require non-matching repositories; active attribute filters combine with other filter groups.

**Unknown repository attribute**: An attribute whose value is unavailable for a starred repository. An unknown value does not match an active attribute filter.

**Sync snapshot**: The latest set of repository facts Hoshino knows from a manual sync. Filters use this snapshot until another sync updates it.

**Partial sync**: A manual sync that preserves a repository's known facts while leaving some attributes unknown because enrichment failed.

**Sync outcome**: The result of the latest manual sync that updated the **sync snapshot**, either complete or partial, with its time and the time of the last complete sync. Failed and throttled attempts leave it unchanged. Until a sync is recorded, the outcome is never synced. _Avoid_: last visible repository update

## Repository attributes

**Repository attribute**: A GitHub-provided fact about a starred repository used to narrow the library: visibility, fork status, template status, archival status, source or mirror classification, or sponsorship eligibility.

**Repository visibility**: Whether a starred repository is public or private.

**Fork repository**: A starred repository GitHub identifies as a fork of another repository.

**Source repository**: A starred repository GitHub does not identify as a fork. In Hoshino, source and fork are complementary classifications.

**Template repository**: A repository GitHub makes available as a template for creating other repositories.

**Archived repository**: A repository GitHub identifies as archived.

**Mirror repository**: A repository GitHub identifies as a mirror of another repository.

**Sponsorable repository**: A repository GitHub identifies as eligible to receive sponsorship. _Avoid_: sponsored repository
