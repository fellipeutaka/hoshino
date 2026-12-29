import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { z } from "zod";

/** A tool the model calls, in the order given to `startModel`. */
export interface ModelCall {
  name: string;
  arguments: object;
}

const toolSchema = z.looseObject({
  type: z.string().optional(),
  name: z.string().optional(),
  tools: z.array(z.looseObject({ name: z.string() })).optional(),
});

const requestSchema = z.looseObject({
  tools: z.array(toolSchema).default([]),
  messages: z.array(z.looseObject({})).optional(),
  input: z.array(z.looseObject({})).optional(),
});

type ModelRequest = z.infer<typeof requestSchema>;

/** The client sends the whole conversation, so its results tell what is next. */
function nextCall(
  calls: ModelCall[],
  conversation: NonNullable<ModelRequest["input"]>,
  result: string
) {
  const answered = JSON.stringify(conversation).split(result).length - 1;

  return { call: calls.at(answered), id: answered + 1 };
}

/** Claude Code's Messages API: make each call in turn, then finish. */
function messagesReply(
  { tools, messages = [] }: ModelRequest,
  calls: ModelCall[]
) {
  const { call: next, id } = nextCall(calls, messages, '"type":"tool_result"');
  const tool = next && tools.find(({ name }) => name?.endsWith(next.name));
  const call = tool && next;

  const block = call
    ? { type: "tool_use", id: `toolu_${id}`, name: tool.name, input: {} }
    : { type: "text", text: "" };

  const delta = call
    ? {
        type: "input_json_delta",
        partial_json: JSON.stringify(call.arguments),
      }
    : { type: "text_delta", text: "done" };

  return [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "synthetic",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: call ? "tool_use" : "end_turn" },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ];
}

/** Codex's Responses API: make each call in turn, then finish. */
function responsesReply(
  { tools, input = [] }: ModelRequest,
  calls: ModelCall[]
) {
  const { call, id } = nextCall(calls, input, '"function_call_output"');

  const namespace = tools.find((tool) =>
    tool.tools?.some(({ name }) => name === call?.name)
  );

  const item =
    namespace && call
      ? {
          type: "function_call",
          id: `fc_${id}`,
          call_id: `call_${id}`,
          namespace: namespace.name,
          name: call.name,
          arguments: JSON.stringify(call.arguments),
        }
      : {
          type: "message",
          id: "msg_1",
          role: "assistant",
          content: [{ type: "output_text", text: "done" }],
        };

  return [
    { type: "response.created", response: { id: "resp_1" } },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: {
        id: "resp_1",
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    },
  ];
}

/**
 * Stand in for the model behind each client. The clients stay real, and the
 * stub needs no account, so their MCP requests can be observed offline.
 */
export async function startModel(initial: ModelCall[]) {
  let calls = initial;
  const requests: string[] = [];

  const server = createServer((request, response) => {
    void (async () => {
      const body = await text(request);

      if (request.method !== "POST") {
        response.writeHead(404).end();

        return;
      }

      requests.push(body);
      const parsed = requestSchema.parse(JSON.parse(body));

      const events: { type: string }[] = request.url?.includes("/messages")
        ? messagesReply(parsed, calls)
        : responsesReply(parsed, calls);

      const stream = events.map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
      );

      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(stream.join(""));
    })();
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = z.object({ port: z.number() }).parse(server.address());

  return {
    url: `http://127.0.0.1:${address.port}`,
    /** What each client sent its model, including tool results. */
    requests,
    plan: (next: ModelCall[]) => {
      calls = next;
    },
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
