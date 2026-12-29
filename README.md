# Hoshino

Hoshino is a personal library for your GitHub stars. Search by repository name or description, combine filters and organize projects with private tags.

[Open Hoshino](https://hoshino.fellipeutaka.com/) and sign in with GitHub. Choose **Sync starred repos** to import your stars. Hoshino only refreshes the library when you run another sync.

For example, choose `denoland` as the owner, select **Rust** and **TypeScript**, and set **Archived** to **Exclude**. You’ll see unarchived projects from that owner whose primary language is either Rust or TypeScript. Add a private tag like **Try next** to projects you want to revisit.

![Filtered library showing denoland/deno (Rust) and denoland/std (TypeScript), both tagged Try next.](public/library.webp)

## GitHub access and privacy

At sign-in, Hoshino requests your profile (`read:user`) and email addresses, including private ones (`user:email`). To include private stars, it also requests `repo`, which grants **read and write access to public and private repositories**. Hoshino doesn’t fetch repository files, change your stars or write to repositories.

Hoshino stores your profile, encrypted GitHub tokens, repository metadata and private tags. It keeps inactive records even after you unstar a repository. Signing out ends your session. Use **Delete account** to remove your library and stored credentials, then revoke access on GitHub. See the [privacy policy](https://hoshino.fellipeutaka.com/privacy) for details.

## Export your library

Sign in and choose **Export library (JSON)** below the repository list. The download includes every page, regardless of filters, and uses the stored sync snapshot and your current tags. It leaves the library unchanged and makes no GitHub requests.

**Keep the file private.** It can contain private repository details, personal tags and repositories you previously unstarred.

<details>
<summary>Export API and JSON format</summary>

`GET /api/library/export` requires a valid session and returns `401` without one. The response is a UTF-8 JSON attachment named `hoshino-library.json` with `Cache-Control: private, no-store`. It excludes account records, credentials and cookies.

The top-level object has `version: 1` and three arrays. An empty library has three empty arrays.

| Array | Contents |
| --- | --- |
| `repositories` | One record per numeric GitHub repository ID (`githubRepoId`), with `name`, `fullName`, `ownerLogin`, `htmlUrl`, `description`, `language`, `stargazersCount`, `isPrivate`, `visibility`, `isFork`, `isTemplate`, `isArchived`, `isMirror`, `isSponsorable`, `githubCreatedAt`, `starredAt`, `syncedAt` and `isStarred`. |
| `tags` | Each tag's string `id` and original `name`, including tags with no assignments. |
| `assignments` | Each `githubRepoId` and `tagId` pair links a repository to a tag by its `id`. A repository may have multiple tags and a tag may belong to multiple repositories. |

Dates are ISO 8601 strings in UTC. Unavailable metadata appears as `null`. An inactive record has `isStarred: false`. Hoshino retains its last known details and tag assignments in case you star it again.

`visibility` is `"public"`, `"private"` or `"internal"` as GitHub explicitly reported it during the last sync that included the repository. It is `null` when the evidence was missing or contradictory, or when no sync has checked it yet. Visibility can change on GitHub between syncs.

`visibility` was added to version 1 without changing the existing fields. Readers should ignore fields they don't recognize and treat a missing `visibility` in older downloads as `null`. `isPrivate` keeps its original meaning, GitHub's private flag, which is also `true` for internal repositories. If you used `isPrivate: false` to find public repositories, switch to `visibility: "public"`.

</details>

## Project guide

Hoshino uses React, TypeScript and TanStack Start on Cloudflare Workers. Drizzle ORM connects to D1, and Better Auth stores sessions in a SQLite-backed Durable Object.

- [Self-host Hoshino](docs/deployment.md) with your own Cloudflare account, Worker, D1 database and GitHub OAuth app. Forks must replace the upstream account ID and Worker name before provisioning resources.
- Read the [requirements](docs/REQUIREMENTS.md) and [business rules](docs/BUSINESS-RULES.md) for sync, search and filtering behavior.
- See [Contributing](CONTRIBUTING.md) to propose a change or run the test suite.
- Follow the [security policy](SECURITY.md) to report a vulnerability privately.

## Local development

Use a current Node.js LTS release and pnpm 12.31.0. The project includes the Cloudflare CLI (`cf`). Local development needs no Cloudflare login, database URL or separate database process. Leave `HOSHINO_D1_ID` unset and keep production credentials and data out of the checkout.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
```

In `.env`, keep `BETTER_AUTH_URL` set to `http://localhost:3000` and set `BETTER_AUTH_SECRET` to a random secret of at least 32 characters.

- To explore the signed-out homepage, set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` to nonempty dummy values.
- To sign in, use credentials from a development GitHub OAuth app with callback URL `http://localhost:3000/api/auth/callback/github`.

```sh
pnpm run db:migrate
pnpm run dev
```

Open <http://localhost:3000>. The Vite plugin loads local secrets from `.env`. The dev server uses a local D1 database and a SQLite-backed Durable Object in `.cloudflare/state`. The migration command always targets the local database. Rerun it after pulling migrations. Generate schema changes with `pnpm run db:generate` and review the SQL in [drizzle](drizzle) before applying it.

## License

Hoshino is licensed under the [MIT License](LICENSE). See the [third-party notices](public/third-party-notices.txt) for the licenses of bundled fonts, icons and other assets.
