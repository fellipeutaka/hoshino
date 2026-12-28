# Publication audit

**The maintainer decided to keep the repository private and plan removal of the identified data as a separate step.** Removal is pending and blocks publication. Repeat the affected checks after removal. Rewriting history and making the repository public each require separate approval.

## Git review on 2026-12-28

The clean checkout at `f0e40c4260ffeaed9e5193550335f4526756f14d` contained 141 tracked paths and no untracked or ignored files. We scanned it before adding this record. The remote changed during review, so we repeated the history scans at 20:41 UTC, with `origin/main` at `37d68424a15801d69582ff70e7c02e64dabc5f9d`.

| Scope | Coverage |
| --- | --- |
| Remote snapshot | 12 branches, 0 tags, 35 pull request heads and 8 pull request merge refs |
| Reachable history | 143 commits, including 72 reachable only through pull request refs, and 672 distinct file contents |
| Additional history | A PR referenced one earlier commit outside those refs. Including it brought the totals to 144 commits and 675 distinct file contents. |
| Metadata | Ref and path names, commit identities and messages, and image metadata |

The SHA-256 digest of the remote inventory (`git show-ref | LC_ALL=C sort | shasum -a 256` before adding the extra commit) was `d28a630e16929cbe2fbf44d0a6a585be17c48bcfc88f9e692981358603af95fe`.

Gitleaks **8.30.1** reported **zero findings** across the checkout, Git patches, complete file contents and Git metadata. The patch scan reported 142 commits. We separately scanned all 144 raw commit records and all 675 distinct blobs, including deleted files and symlink contents.

Targeted review found local development connection examples in the former Neon/PostgreSQL setup, placeholders and test fixtures. Cloudflare account and database identifiers in deployment configuration do not grant access. The SQL history contained migrations, sample rows and an export query. No cutover export, private repository dataset or credential requiring rotation was identified in this Git snapshot. A clean scanner result cannot rule out sensitive data.

### How to repeat the Git review

Use a private temporary directory outside the checkout with `umask 077`. Redirect inventories, command output and reports there, including stderr. Keep raw material private even with redaction enabled. Remove the directory after review.

1. Record `git rev-parse HEAD` and inventory tracked, untracked and ignored files with `git ls-files`, `git ls-files -o --exclude-standard` and `git ls-files -oi --exclude-standard`. Verify the destination of any symlink before following it.
2. Save `git ls-remote --refs origin`. Initialize an empty bare repository with `git init --bare` and fetch from the URL returned by `git remote get-url origin` using `git fetch --no-tags "$url" '+refs/*:refs/*'` inside that repository. Compare every ref name and object ID from `git show-ref` with the advertisement, normalizing whitespace and order. Require a non-shallow repository and a successful `git fsck --full --strict`. Recheck the advertisement at the end and repeat if it changed.
3. In the bare repository, enumerate objects with `git rev-list --objects --all --no-object-names`. Use `git cat-file --batch` to write each blob by object ID into a separate directory and each raw commit or annotated tag into a metadata directory. Respect the byte length in each batch header. Add the ref inventory and all unique paths from `git ls-tree -rz` for every commit in `git rev-list --all` to the metadata directory.
4. Use the built-in Gitleaks rules with no custom configuration or baseline. First check that a synthetic token in a disposable repository triggers a redacted result both in a file and in history after deletion. Verify the original token is absent from logs and JSON. Run the following commands from the private directory with paths set to the four inputs.

   ```bash
   flags=(--redact=100 --ignore-gitleaks-allow --max-archive-depth=3 --max-decode-depth=5
          --no-banner --no-color --exit-code=42 --report-format=json)
   gitleaks dir "${flags[@]}" --report-path=work.json "$checkout" >work.log 2>&1
   gitleaks git "${flags[@]}" --report-path=history.json --log-opts='--all --full-history -m' "$bare" >history.log 2>&1
   gitleaks dir "${flags[@]}" --report-path=files.json "$blobs" >files.log 2>&1
   gitleaks dir "${flags[@]}" --report-path=meta.json "$metadata" >meta.log 2>&1
   ```

5. Check each exit status, log and report. Exit 42 indicates findings and other nonzero exits require investigation. Review connection strings, secret assignments, deployment settings, migrations, fixtures, dumps and cutover files in context. Check repository URLs, personal data, signatures and image metadata separately. If a credential is exposed, revoke or rotate it and verify its replacement before publication.

## GitHub review on 2026-12-28

We used GitHub CLI 2.108.0 with authenticated REST and GraphQL reads at 20:41 UTC, before opening the audit PR. The Git and GitHub inventories were taken sequentially. One more PR appeared between them. Its head commit was already in the Git snapshot.

| Surface | Evidence |
| --- | --- |
| Issues and pull requests | 48 issues, 36 PRs, 9 conversation comments, 38 available edit records and one title change. No submitted reviews, inline comments, commit comments or Discussions. |
| Attachments and links | No uploaded attachments referenced in the reviewed text. Four linked Markdown and HTML files at pinned revisions were included in the Git scan. |
| Releases and GitHub Actions | No releases, release assets, artifacts or caches returned. We inspected the log archive of the one workflow run after it finished. |

Gitleaks reported no findings in the collected text or logs. We checked links, personal information and private repository references in context. The workflow log values under secret variable names matched synthetic fixtures in the workflow definition. Deployment URLs, callback paths, version identifiers and commit IDs grant no access by themselves. We found no exposed credentials or private library records in these surfaces.

### Before publication

1. Refresh the Git inventory and repeat the scans above. Check PR timelines and links for earlier revisions outside the advertised refs. Fetch these separately in the private bare repository and include them in the object scans.
2. Page through open and closed issues and PRs, their comments, reviews, edit histories and Discussions. Check release assets, every available Actions run and attempt, logs and artifacts. Reconcile page counts with API totals. Include this PR and any changes since the snapshot.
3. Review attachment links and inspect available files privately. Scan collected text, logs and files with the same redaction flags. Check for personal data and private repository details that credential rules can miss. Resolve any coverage gaps with the maintainer and record only sanitized results.

The snapshot cannot account for hidden objects, other clones, unlinked uploads, deleted or expired records, or subsequent changes.
