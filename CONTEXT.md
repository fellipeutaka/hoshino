# Hoshino

Hoshino is a personal library for organizing GitHub repositories that a user has starred.

## Repositories

**Starred repository**: A GitHub repository saved by a user through a GitHub star and included in that user's Hoshino library. _Avoid_: saved repository, bookmarked repository

**Primary language**: The single language GitHub identifies as the main language of a repository. A repository may have no primary language. _Avoid_: all repository languages, language breakdown

## Filtering

**Language filter**: A filter over primary-language labels selected by the user. With multiple selections, a starred repository matches when its primary language is any selected label; a repository without a primary language does not match an active language filter. _Avoid_: language search, language tag

**Filter selection**: The set of active criteria used to narrow a user's starred repositories. An empty language selection imposes no language criterion; language criteria combine with other filter groups. _Avoid_: filter state, query parameters
