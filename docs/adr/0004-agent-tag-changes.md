---
status: accepted
---

# Make agent tag changes atomic and recoverable

[Authorized agents](0003-agent-authorization.md) can change hundreds of assignments without individual prompts. Hoshino will apply each batch atomically and keep a 30-day history so users can recover from a misclassification while preserving subsequent edits.

## Batch changes

A batch selects repositories by explicit IDs or a filter selection. Hoshino fixes the targets before writing because adding a tag to the first page of untagged repositories changes which repositories appear on the next page. [Local measurements](../mcp-limits.md#write-costs) support retaining 500 repositories for testing with additional ceilings of 1,000 assignments, 100 distinct tags and 128 KiB per write. The number of assignments drives database writes and the number of distinct tags drives the size of Activity. Deployed CPU and shared capacity remain release checks.

The Worker reserves [write budgets](../mcp-limits.md#write-limits) atomically for the user and the connection before dispatch. A refusal cannot create a receipt or advance a selection. Costs depend on the request and fixed bounds so a throttled client cannot infer the number of hidden repositories. Owner confirmation and undo remain independent of agent budgets.

A filter selection for a write needs at least one filter and no blank ones. A search treats an empty selection as the whole library, but a write is more often a mistake there: an agent that drops or misreads a filter would change everything without an error. An agent that does mean everything can filter by visibility.

For larger filter selections, the first batch saves the ordered GitHub repository IDs, tag IDs and original tag names in D1. Its continuation belongs to the initiating connection and tool. Each batch rechecks access and commits its position, assignments, history and retry result together. Concurrent calls must still be at the position they planned. A retry with the same key recovers the recorded result. Each new key requests another batch.

The first batch starts a 24-hour window to resume interrupted work. Each later batch uses the original tag IDs, so renames are safe and deleted tags stop the operation. A failed batch leaves earlier work intact and its position unchanged. The last batch erases the saved selection. Cleanup removes expired records. Revocation and account deletion cascade immediately through the connection.

An optional `dryRun` returns the affected count and a preview ID valid for five minutes. When given a preview ID, Hoshino rechecks permissions and the exact proposed changes. A different target set requires a new preview even if the count is unchanged.

An invalid or inaccessible target rejects the whole batch without revealing protected data. Agents reuse the same `idempotencyKey` on retries so a completed write never duplicates edits or history entries. Only actual changes count toward undo.

## Recovery

The history identifies the connection, operation, tags and affected repositories. Only the user can undo an agent change in Hoshino during the retention period. Revoking access leaves the original 30-day window intact. Account deletion immediately removes the history. The privacy policy must disclose this retention before launch.

Undo preserves later edits from the user or other agents. If someone removes and reapplies the same tag, the new assignment belongs to that later edit. Undo skips it and reports the conflict count while reversing eligible changes.

| Original change | Undo |
| --- | --- |
| Create a tag | Delete it only if unchanged and unused. |
| Add or remove assignments | Reverse only the actual changes that remain eligible, including within a batch. |
| Rename a tag | Restore its previous name if still available and the rename has not been superseded. |
| Delete a tag | Restore the tag and eligible assignments. |

## How it is stored

An agent write commits its change, its history and the result for retries in one D1 batch. The batch fails as a whole if the connection was revoked or lost `tags:write` in the meantime.

- **Planning:** Names, filters and tags to create are resolved once into exact repository IDs, links and new tags. The batch then writes that plan and checks that every repository and existing tag in it is still available. If the check fails, nothing is written. Retrying tag resolution for a direct write preserves the original repository selection.
- **Created tags:** At most 100 per batch, created before the links that use them. This keeps a misread request from flooding the catalog. A reference shaped like an ID is never turned into a name.
- **Retries:** A receipt per connection and key holds a hash of the exact request and its result. Copies that arrive together compete for one receipt, so only one commits. Receipts disappear with the connection. Receipts, previews and continuation progress remember whether any original match or an explicit private filter required private access. This includes no-ops and completed selections. Retries must still have that access. Public-only results remain available.
- **History:** Each change describes the connection itself and names tags by ID without a foreign key, so it outlives both.
- **Later edits:** Every edit to a tag raises its `revision`, on the web too. Undo acts only if the revision is the one the change left. Renaming a tag and back still counts as an edit, and a tag recreated under the same name has another ID.
- **Assignments:** History lists every link that really changed and none that were already as requested. Links carry the ID of the agent change that added them, and undo removes only links that still have its ID. A removed link leaves nothing to compare, so whoever adds it again marks the earlier removal as superseded in the same batch, on the web too. Undo restores only removals without that mark.
- **Deleted tags:** The approval records the tag's last revision and copies its links into the history as removals before the deletion cascades to them. Undo creates the tag again with its original ID, the next revision and those links. A removed link needs only its repository to come back, active or not. Nobody can edit the links of a tag that does not exist, so nothing else is ever skipped. If another tag has the name, the unique index rejects the whole undo.
- **Undoing several changes:** A restored link gets back its previous change ID only while that change is still in the 30-day window, and undoing an addition clears the marks it had set. Changes to the same link can therefore all be undone from newest to oldest, also when one of them deleted the tag. Changes to the tag itself cannot: restoring it counts as an edit, so its creation and earlier renames stay in conflict.
- **Expiry:** Reads ignore records older than 30 days. [Cleanup](../mcp-authorization.md#expiry-and-cleanup) runs hourly and on use, including during rollback. It commits authorization cleanup separately and erases expired history in bounded chunks. Each chunk also clears the change ID from assignments that still belong to that change. Owners keep the full recovery window even while agent access is off.
- **Confirmations:** A rename or deletion waits in a table of its own and enters the history only when the owner approves it. The next section explains how.

Undo decides and acts in one batch, so no edit can slip between. If nothing can be reversed, nothing changes and the user can resolve the conflict and try again. Once anything is reversed, the undo is final and its counts of reversed and skipped assignments stay in Activity. The same batch records which created tags still exist after undo. Activity lists those original names even after later edits. A tag already deleted counts as neither kept nor reversed.

## How previews work

A dry run stores a short-lived plan in D1 under the connection and tool. It records repository IDs, name lookups, filters, tag revisions, proposed tags and which requested assignments are present or missing. The response gives counts and proposed names. Preparing a preview rechecks access before returning counts and never writes history.

Applying uses the stored plan. In the same D1 batch as the write, Hoshino checks the live connection, the database clock, repository access, name lookups, the exact filter matches, tag revisions and every requested assignment. The unique index on tag names blocks a proposed creation if another writer got there first. Unrelated edits can go ahead. A changed impact rolls back the batch and invalidates the preview without naming the affected repositories.

A preview of the first batch checks every original filter match on apply, including later batches. Only application starts the continuation. A continuation must have five minutes left for a new preview. Subsequent previews refer to one position in the saved selection, so advancing elsewhere invalidates them even when the requested links are all unchanged.

Success consumes the preview in the same batch as the edits, history and retry receipt. A retry checks the receipt first, so even an expired preview can recover a committed result. A different key cannot apply it again. Pending previews disappear with the connection.

## How confirmation works

A request stores the tag's `revision` and the exact set of repositories it was on. The link shows the owner every one of them, including private and inactive ones. Opening it changes nothing.

Approving runs one D1 batch. It requires the owner, a live connection with `tags:write`, an age under 15 minutes by the database's clock, no earlier answer, the same revision and the same set of repositories. The unique index on tag names rejects a name that was taken. If anything differs, the whole batch fails and the page explains why. Browser sessions live in AuthStorage, not in D1, so the session is checked just before the batch.

- **Comparing sets:** The sorted list of star IDs is compared, not a count. Swapping one repository for another needs a new request. The request loses its list on the first assignment edit, on answer or during cleanup after expiry. When approved, a rename records its affected repositories in owner history as rename effects. These support pagination and expire after 30 days. Undo changes only the name.
- **What the agent learns:** Only pending, approved, declined or expired. When a request cannot be approved as things are, it stays pending until it expires. We rejected a separate status such as "impact changed", because an agent that sees no change itself would conclude that a hidden repository gained or lost the tag.
- **Impact changes are final.** An edit to the tag or its assignments requires a fresh request, even if undone before review. Tag edits raise the revision. Insert and delete triggers on `star_tag` clear matching pending snapshots in the same transaction. The partial index on pending tag IDs keeps each lookup bounded to outstanding requests for that tag. Rolled-back edits, no-ops and a pause in writes leave snapshots intact. A name conflict alone can be resolved during the 15-minute window.
- **Already deleted:** If the tag is gone, by the owner or another approval, the page says so. The agent keeps reading pending, as with every other obstacle. Restoring the tag does not revive older requests, because its revision went up.
- **Withdrawal:** Requests disappear with their connection, so revoking it or deleting the account removes them. Turning writes off blocks approval and keeps the requests.
