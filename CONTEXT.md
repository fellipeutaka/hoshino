# Hoshino

Hoshino is a personal library for organizing GitHub repositories that a user has starred.

## Repositories

**Starred repository**: A GitHub repository saved by a user through a GitHub star and included in that user's Hoshino library. _Avoid_: saved repository, bookmarked repository

**Primary language**: The single language GitHub identifies as the main language of a repository. A repository may have no primary language. _Avoid_: all repository languages, language breakdown

## Tags

**Tag**: A private label a user defines in their Hoshino library. A tag can exist without any **tag assignments**. _Avoid_: GitHub topic, GitHub label

**Tag catalog**: All **tags** in a user's library, including unused tags and tags assigned only to private or inactive repositories.

**Tag assignment**: The link between one **tag** and one repository in the same user's library. Removing the assignment leaves the tag and its other assignments intact.

**Batch tag change**: A set of additions or removals of **tag assignments** across a fixed selection of **starred repositories**. Each repository can receive a different set of **tags**.

**Batch continuation**: An identifier an **agent connection** uses to resume a **batch tag change** on the original repositories with the same tags. Each completed batch has its own result and undo.

**Batch preview**: The exact repositories, **tag assignments** and proposed new **tags** that an **agent connection** can review before applying a **batch tag change**.

## Agent access

**Agent connection**: A user's revocable authorization for an agent client to access their Hoshino library. Each connection has its own permissions for reading public and private **starred repositories**, reading **tags** and managing **tags** and **tag assignments**.

**Library summary**: An overview of the **starred repositories** the viewer can access, grouped by owner, **primary language**, **repository visibility** and, when permitted, **tag**.

**Agent change history**: A user's record of changes made to **tags** and **tag assignments** through current and former **agent connections**.

**Pending tag confirmation**: An agent's request for the user to approve a specific rename or deletion of a **tag** across the library.

## Filtering

**Language filter**: A filter over primary-language labels selected by the user. With multiple selections, a starred repository matches when its primary language is any selected label; a repository without a primary language does not match an active language filter. _Avoid_: language search, language tag

**Filter selection**: The set of active criteria used to narrow a user's starred repositories. An empty language selection imposes no language criterion; language criteria combine with other filter groups. _Avoid_: filter state, query parameters

**Attribute filter**: A criterion over one repository attribute. An attribute filter can be inactive, require matching repositories, or require non-matching repositories; active attribute filters combine with other filter groups.

**Unknown repository attribute**: An attribute whose value is unavailable for a starred repository. An unknown value does not match an active attribute filter.

**Sync snapshot**: The latest set of repository facts Hoshino knows from a manual sync. Filters use this snapshot until another sync updates it.

**Complete sync**: A manual sync that refreshes the starred repository list and finishes the required enrichment. Repositories missing from the refreshed list become inactive.

**Partial sync**: A manual sync that updates the available facts while leaving some attributes unknown because enrichment failed. Unknown **repository visibility** alone does not make a sync partial. Previously active repositories missing from the refreshed list remain active.

**Sync outcome**: The result of the latest manual sync that updated the **sync snapshot**, either complete or partial, with its time and the time of the last complete sync. Failed and throttled attempts leave it unchanged. Until a sync is recorded, the outcome is never synced. _Avoid_: last visible repository update

## Repository attributes

**Repository attribute**: A GitHub-provided fact about a starred repository used to narrow the library: visibility, fork status, template status, archival status, source or mirror classification, or sponsorship eligibility.

**Repository visibility**: GitHub's classification of a **starred repository** as public, private or internal in the **sync snapshot**. Visibility can change on GitHub between syncs. It is unknown when GitHub's explicit value is missing, unsupported or contradicts its private flag, or when no **manual sync** has checked it yet. _Avoid_: inferring public or private from the private flag alone

**Fork repository**: A starred repository GitHub identifies as a fork of another repository.

**Source repository**: A starred repository GitHub does not identify as a fork. In Hoshino, source and fork are complementary classifications.

**Template repository**: A repository GitHub makes available as a template for creating other repositories.

**Archived repository**: A repository GitHub identifies as archived.

**Mirror repository**: A repository GitHub identifies as a mirror of another repository.

**Sponsorable repository**: A repository GitHub identifies as eligible to receive sponsorship. _Avoid_: sponsored repository
