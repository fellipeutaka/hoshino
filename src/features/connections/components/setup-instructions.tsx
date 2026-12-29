import { Tabs } from "@hamur/ui-react/tabs";

import { Copyable } from "./copyable.tsx";

const tabClassName =
  "touch:min-h-11 text-foreground focus-visible:ring-ring/50 aria-selected:bg-background min-h-8 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-3 aria-selected:shadow-sm";

const panelClassName =
  "focus-visible:ring-ring/50 rounded-lg outline-none focus-visible:ring-3";

const stepsClassName = "list-decimal space-y-4 pl-5 [&>li]:space-y-2";

/** Commands match what docs/mcp-authorization.md records for each client. */
export function SetupInstructions({ endpoint }: { endpoint: string }) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h3 className="font-medium">MCP URL</h3>
        <Copyable label="MCP URL" text={endpoint} />
      </div>
      <Tabs.Root className="space-y-4" defaultValue="codex">
        <Tabs.List
          activateOnFocus
          aria-label="Setup steps by client"
          className="bg-muted inline-flex max-w-full flex-wrap gap-1 rounded-lg p-1"
        >
          <Tabs.Tab className={tabClassName} value="codex">
            Codex
          </Tabs.Tab>
          <Tabs.Tab className={tabClassName} value="claude">
            Claude Code
          </Tabs.Tab>
          <Tabs.Tab className={tabClassName} value="other">
            Other clients
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel className={panelClassName} value="codex">
          <ol className={stepsClassName}>
            <li>
              <p>
                Run this command in a terminal. Codex opens Hoshino in your
                browser.
              </p>
              <Copyable
                label="Codex setup command"
                text={`codex mcp add hoshino --url ${endpoint}`}
              />
            </li>
            <li>Choose what Codex can access, then approve.</li>
            <li>
              <p>If you need to sign in again later, run this command.</p>
              <Copyable
                label="Codex sign-in command"
                text="codex mcp login hoshino"
              />
            </li>
          </ol>
        </Tabs.Panel>
        <Tabs.Panel className={panelClassName} value="claude">
          <ol className={stepsClassName}>
            <li>
              <p>
                Run this command in a terminal to add Hoshino to all your
                projects.
              </p>
              <Copyable
                label="Claude Code setup command"
                text={`claude mcp add --transport http --scope user hoshino ${endpoint}`}
              />
            </li>
            <li>
              <p>
                Sign in from the terminal. Claude Code opens Hoshino in your
                browser. Use the same command to sign in again later.
              </p>
              <Copyable
                label="Claude Code sign-in command"
                text="claude mcp login hoshino"
              />
            </li>
            <li>Choose what Claude Code can access, then approve.</li>
          </ol>
        </Tabs.Panel>
        <Tabs.Panel className={panelClassName} value="other">
          <ol className={stepsClassName}>
            <li>
              Add the MCP URL as a remote server that uses Streamable HTTP. If
              the client asks how to sign in, choose OAuth. Hoshino has no API
              keys, client IDs or secrets to enter.
            </li>
            <li>
              Sign in from the client, choose what it can access, then approve.
            </li>
          </ol>
          <p className="mt-4">
            The client must support OAuth with dynamic client registration and
            PKCE. We have tested only Codex and Claude Code.
          </p>
        </Tabs.Panel>
      </Tabs.Root>
      <p>
        An agent sees nothing until you approve it. It can read only your public
        starred repositories unless you choose more.
      </p>
    </div>
  );
}
