import assert from "node:assert/strict";

import {
  changeBatch,
  changeBatchError,
  previewBatch,
  taggedLibrary,
} from "./agent-assignments.ts";
import type { AssignmentTool } from "./agent-assignments.ts";
import { manage, startTagWorker } from "./agent-tags.ts";
import { registerClient } from "./mcp-client.ts";
import type { JsonObject } from "./mcp-client.ts";

/** A connected agent with a tag, and ways to preview and to be refused. */
export async function startPreviews(
  ...args: Parameters<typeof startTagWorker>
) {
  const worker = await startTagWorker(...args);
  const { app, connect, rpc, page } = worker;
  const clientId = await registerClient(app);
  const token = await connect(manage, clientId);
  const reading = await rpc.tags.create({ name: "Reading" });

  return {
    ...worker,
    clientId,
    token,
    reading,
    /** Preview a batch and return ways to apply it. */
    preview: async (
      selection: JsonObject,
      tool: AssignmentTool = "assign_tags"
    ) => {
      const { preview, changed } = await previewBatch(
        app,
        token,
        tool,
        selection
      );

      const { id } = preview;

      return {
        id,
        changed,
        apply: async () =>
          await changeBatch(app, token, tool, { previewId: id }),
        /** Expect that applying it changes nothing, also when tried again. */
        isOutdated: async () => {
          const before = [await taggedLibrary(rpc), await rpc.tags.list()];

          const { message, ...error } = await changeBatchError(
            app,
            token,
            tool,
            { previewId: id }
          );

          // Nothing about what is different, not even how much.
          assert.deepEqual(error, { code: "preview_outdated" });
          assert.doesNotMatch(message, /acme|vault|\d/u);

          const { code } = await changeBatchError(app, token, tool, {
            previewId: id,
          });

          assert.equal(code, "preview_not_found");
          assert.deepEqual(
            [await taggedLibrary(rpc), await rpc.tags.list()],
            before
          );
          assert.deepEqual(await page.changes(), []);
        },
      };
    },
  };
}
