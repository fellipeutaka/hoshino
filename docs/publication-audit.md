# Publication audit

**Publication remains blocked pending a private maintainer decision on privacy.** Keep details and any remediation plan in a private channel. Repeat affected checks after remediation and check for changes before publication. Any history rewrite or visibility change requires separate approval.

## Git review on 2026-12-28

The clean working tree at `f0e40c4260ffeaed9e5193550335f4526756f14d` contained 141 tracked paths and no untracked or ignored files. The checkout scan preceded this record. The remote changed during review, so we repeated the scans. The final ref lists matched at 20:36:25 and 20:36:32 UTC, with `origin/main` at `9b6eb01da6024ec208da85e620df0236df73c04b`.

| Scope | Coverage |
| --- | --- |
| Refs advertised by `origin` | 7 branches, 0 tags, 30 pull request heads, 4 pull request merge refs |
| Reachable history | 126 distinct commits, including 67 reachable only through pull request refs |
| File history | 558 trees, 225 distinct paths and 632 distinct blobs, including deleted files and symlink contents |
| Metadata | Ref and path names, all 126 raw commit records including identities and messages, and embedded image metadata |

The SHA-256 digest of the remote inventory (`git show-ref | LC_ALL=C sort | shasum -a 256` in the bare repository) was `02159cacf63b0a89032d7efb1ee56dfb28cd84e530b94b5ee43e9fe435138296`.

Gitleaks **8.30.1** reported **zero findings** in each of four passes over the working tree, Git patches, complete blobs and Git metadata. The patch pass reported 124 commits. The independent object inventory and full-content scans covered all 126 commits and all 632 blobs regardless of patch output.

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

This review covers the checkout and objects reachable from the advertised refs. It cannot account for hidden or unreachable objects, other clones or files stored outside Git.
