import { Link } from "@tanstack/react-router";

export function PrivacyPolicy() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-8 px-4 py-6 sm:px-6 lg:py-10">
      <header className="border-border space-y-3 border-b pb-6">
        <Link className="text-primary underline underline-offset-4" to="/">
          Back to Hoshino
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Privacy policy
        </h1>
        <p>
          Effective <time dateTime="2026-12-29">December 29, 2026</time>
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">What GitHub shares at sign-in</h2>
        <p>
          Hoshino uses GitHub OAuth to identify you and access your starred
          repositories. Signing in requests all three permissions.
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <code>read:user</code> lets Hoshino read your profile.
          </li>
          <li>
            <code>user:email</code> lets it read your email addresses, including
            private ones.
          </li>
          <li>
            <code>repo</code> grants broad read and write access to public and
            private repositories within your GitHub permissions. Hoshino uses it
            to include private stars. It does not fetch repository files, change
            stars or write to repositories.
          </li>
        </ul>
        <p>
          Hoshino runs on Cloudflare Workers. Its D1 database stores your GitHub
          ID, name or username, avatar URL, email address and verification
          status. If your profile has no email, Better Auth uses your primary
          address or the first one GitHub returns.
        </p>
        <p>
          D1 also stores the permissions GitHub grants and token expiry dates
          when available. Better Auth encrypts your access token and any refresh
          token before storing them in D1 for server use.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">What stays in your library</h2>
        <p>
          Hoshino fetches stars from GitHub only when you choose{" "}
          <strong>Sync starred repos</strong>. Signing in never starts a sync.
          GitHub and organization rules can limit which repositories appear.
        </p>
        <p>
          D1 stores public and private repository metadata for search and
          filtering, including IDs, owners, names, descriptions, links,
          languages, visibility, repository attributes, star counts, creation
          dates and when you starred and synced each repository. It also keeps
          the time and result of your latest sync and the time of your last
          complete sync until you delete your account. Hoshino also asks GitHub
          about sponsorship eligibility. Your browser requests owner avatars
          directly from GitHub when you use the owner filter.
        </p>
        <p>
          After you unstar a repository or lose access, its details can stay
          visible until a complete sync marks it inactive. A failed or partial
          sync leaves previously visible entries in place.
        </p>
        <p>
          D1 keeps inactive records until you delete your account. Your private
          tags and assignments also stay in D1 until you remove them or delete
          your account. If a repository returns, its tags reappear.
        </p>
        <p>
          <strong>Export library (JSON)</strong> includes private and inactive
          records, tags and assignments regardless of filters. Keep downloads
          private. Deleting your account cannot erase those copies.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Changes made by agents</h2>
        <p>
          Connecting an agent to your library is not generally available yet.
          This section applies once you connect one and let it manage tags.
        </p>
        <p>
          D1 keeps a record of each change an agent makes so you can review and
          undo it in <strong>Connected apps</strong>. The record includes the
          agent’s name, when you connected it, what it changed, the names of the
          affected tags, which repositories gained or lost them and when the
          change was made or undone. Only you can see it.
        </p>
        <p>
          You can use each record for 30 days from the change, even if you
          revoke the agent’s access. During that time the record keeps the name
          of a tag you have since renamed, deleted or undone. After 30 days
          Hoshino stops showing and using the record. It is erased by a cleanup
          that runs when someone uses agent access, so it can stay stored a
          while longer.
        </p>
        <p>
          A preview saves the proposed changes, filters, selected repository IDs
          and tag details in D1 for up to five minutes of use. Applying it,
          rejecting it after a change or revoking access erases it. Cleanup
          erases expired previews.
        </p>
        <p>
          For a tag change that takes several batches, D1 saves the selected
          GitHub repository IDs, tag IDs and names, and the agent’s progress.
          Only that connection can resume the change, for 24 hours. Hoshino
          erases the selection when the last batch finishes or during cleanup
          after expiry. Revoking access erases it immediately.
        </p>
        <p>
          When an agent deletes a tag with your approval, its record keeps the
          tag’s name and every repository that had it, including private and
          inactive ones, so that you can restore the tag. The same 30 days
          apply, and only you can see or restore it.
        </p>
        <p>
          When an agent asks to rename or delete a tag, D1 keeps the request
          with the tag’s name, any new name and your answer. Until you answer,
          it also keeps which repositories had the tag, and a cleanup erases
          that list after the request expires. The agent never receives the
          list. The same 30 days apply, and revoking the agent erases its
          requests immediately.
        </p>
        <p>
          To avoid repeating a change when an agent retries a request, D1 also
          keeps the request’s key, a fingerprint of its contents and its result,
          including tag names. The same 30 days apply, and revoking the agent
          erases this copy immediately.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">
          Sign out, revoke access or delete your account
        </h2>
        <p>
          <strong>Sign out</strong> ends your current session. Your account,
          library, stored credentials and GitHub authorization remain.
        </p>
        <p>
          To stop future GitHub access, revoke Hoshino in{" "}
          <a
            className="text-primary underline underline-offset-4"
            href="https://github.com/settings/applications"
            rel="noreferrer"
          >
            GitHub’s authorized OAuth apps
          </a>
          . This invalidates the tokens for that GitHub account. It leaves their
          encrypted copies and your library in Hoshino. Existing sessions can
          still browse and export private details.
        </p>
        <p>
          To erase your data, choose <strong>Delete account</strong> below your
          library and confirm in the same session within five minutes of signing
          in. If prompted, sign in again and confirm. Successful deletion ends
          all sessions and removes your profile, stored credentials, active and
          inactive repositories, tags and assignments from D1. It also removes
          agent connections, saved selections and every record of agent changes
          immediately. Signing in again starts an empty library.
        </p>
        <p>
          If Hoshino can’t confirm deletion, your data may remain. You may need
          to sign in again to check your account and retry deletion.
        </p>
        <p>
          Deletion leaves your GitHub account, repositories, stars and OAuth
          authorization unchanged. To do both, delete your Hoshino account
          first, then revoke access on GitHub.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Cookies and session data</h2>
        <p>
          Better Auth uses a five-minute cookie to check the GitHub sign-in
          response and a signed, HTTP-only session cookie to keep you signed in.
          Sessions expire after seven days and can renew with activity after 24
          hours.
        </p>
        <p>
          AuthStorage, a Cloudflare Durable Object backed by SQLite, stores
          sessions with a copy of your profile, IP address and browser details
          when available.
        </p>
        <p>
          The following AuthStorage records can outlast account deletion until
          they expire.
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            The sign-in verification record is separate from the five-minute
            cookie and lasts up to 10 minutes.
          </li>
          <li>
            Authentication rate limit counters expire after 10 or 60 seconds,
            depending on the endpoint.
          </li>
          <li>
            The per-user sync cooldown lasts 60 seconds by default and can be
            configured for up to 24 hours.
          </li>
        </ul>
        <p>
          When deletion starts, AuthStorage blocks new sessions for the old
          account for up to one minute. It keeps the internal account ID and a
          cutoff time for seven more days to reject old sessions. Expired
          entries are ignored and scheduled for removal.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Public page analytics</h2>
        <p>
          Cloudflare Web Analytics is off by default. When enabled, it counts
          visits that start on the signed-out homepage with no query or
          fragment. We only measure visits with no referrer or a recognized
          public origin such as GitHub or Google. This helps us understand where
          visitors come from and how to improve load time.
        </p>
        <p>
          Cloudflare receives the public URL, referring origin if available, a
          random page load ID, browser and device details, and performance
          measurements. These can include memory use, public element selectors
          and resource URLs, even when you leave the page. Cloudflare uses no
          analytics cookies and says it discards the IP address received with
          the analytics request. It keeps unsampled data for seven days and
          makes reports available for six months.
        </p>
        <p>
          We exclude sign-in callbacks and your library. Your account ID,
          searches, repository names, tags and private URLs stay out of these
          reports. Blocking analytics does not affect sign-in or your library.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Monitoring and recovery</h2>
        <p>
          The maintainer checks standard Cloudflare Workers Free metrics for
          traffic, errors and resource use. Manual sync reports an outcome such
          as success or failure. Persistent Workers Logs are disabled.
        </p>
        <p>
          Deleted data can remain in Cloudflare’s recovery history. D1 Time
          Travel covers the last 7 days. AuthStorage recovery covers the last 30
          days. Hoshino keeps no additional backups.
        </p>
      </section>

      <footer className="border-border border-t pt-6">
        For privacy questions or help with your data, email{" "}
        <a
          className="text-primary wrap-anywhere underline underline-offset-4"
          href="mailto:fellipeutaka@gmail.com"
        >
          fellipeutaka@gmail.com
        </a>
        .
      </footer>
    </main>
  );
}
