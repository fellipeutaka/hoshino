import { Link } from "@tanstack/react-router";

/** What the privacy policy says about agents and the changes they make. */
export function AgentPolicy({ agentAccess }: { agentAccess: boolean }) {
  return (
    <>
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Agents you connect</h2>
        <p>
          An agent is a program such as Codex or Claude Code that you let read
          your library.{" "}
          {agentAccess
            ? "It gets access only after you approve it, and you choose how much."
            : "Agent access is paused. You can still revoke connections and undo changes. Unexpired permissions resume when access returns."}
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            Every connected agent can read the public repositories in your
            library: their names, descriptions, links, languages, attributes,
            star counts and dates, including when you starred them.
          </li>
          <li>
            It can read the same details of your private repositories only if
            you allow that. Internal repositories and those with unknown
            visibility are never shared.
          </li>
          <li>
            If you let it read tags, it sees every tag name in your library,
            including unused tags and tags you gave only to private
            repositories. A tag name can reveal personal information.
          </li>
          <li>
            An agent never receives your email address, GitHub credentials,
            inactive repositories or library export.
          </li>
        </ul>
        <p>
          Agents read your last sync and cannot start one. Whether a repository
          is public or private comes from that sync too, and may have changed on
          GitHub since. Sync again before you share or after you change a
          repository’s visibility.
        </p>
        <p>
          What an agent reads goes to its client and to the AI provider behind
          it. They can keep copies under their own terms. Hoshino cannot erase
          those copies when you revoke access or delete your account.
        </p>
        <p>
          Signing out does not disconnect an agent. Revoke it in{" "}
          <Link
            className="text-primary underline underline-offset-4"
            reloadDocument
            to="/settings/connections"
          >
            Connected apps
          </Link>{" "}
          to refuse its next request. An agent also loses access after 90 days
          without use and when you delete your account.
        </p>
        <p>
          D1 stores the client’s name and callback address, what you allowed,
          when you connected it and when it was last used, which can be up to 15
          minutes behind. D1 keeps fingerprints of the agent’s tokens and an
          encrypted copy of each renewal response. The agent can retry a renewal
          for 30 seconds if the response is lost. Hourly cleanup erases the
          encrypted copy after that window, so it can stay stored longer if
          cleanup is delayed. Revoking removes the connection and its tokens.
          The client’s name and callback address can stay for up to a year,
          without a link to you, so the same client can connect again.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Changes made by agents</h2>
        <p>This section applies only if you let an agent manage your tags.</p>
        <p>
          D1 keeps a record of each change an agent makes so you can review and
          undo it in <strong>Connected apps</strong>. The record includes the
          agent’s name, when you connected it, what it changed, the names of the
          affected tags, which repositories gained or lost them, which had a tag
          when it was renamed, and when the change was made or undone. Only you
          can see it.
        </p>
        <p>
          You can use each record for 30 days from the change, even if you
          revoke the agent’s access. During that time the record keeps the name
          of a tag you have since renamed, deleted or undone. After 30 days
          Hoshino stops showing and using the record. Hourly cleanup runs even
          when agent access is paused. It erases expired data in batches, so
          records can stay stored a while longer.
        </p>
        <p>
          A preview saves the proposed changes, filter text, repository names
          and IDs and tag details in D1 for up to five minutes of use. Applying
          it, rejecting it after a change or revoking access erases it. Cleanup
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
          with the tag’s name, any new name and your answer. It keeps the list
          of affected repositories until you answer, an assignment changes or
          cleanup runs after the 15-minute deadline. The agent never receives
          the list. The same 30 days apply, and revoking the agent erases its
          requests immediately.
        </p>
        <p>
          To avoid repeating a change when an agent retries a request, D1 also
          keeps the request’s key, a fingerprint of its contents and its result,
          including tag names and whether private access was required. The same
          30 days apply, and revoking the agent erases this copy immediately.
        </p>
      </section>
    </>
  );
}
