import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "#/components/ui/empty.tsx";
import { Item, ItemActions, ItemContent } from "#/components/ui/item.tsx";
import { UtcTime } from "#/components/utc-time.tsx";
import { recheckSession } from "#/features/auth/lib/session.ts";
import { permissionDescriptions } from "#/features/connections/lib/permission-descriptions.ts";
import {
  connectionsQueryOptions,
  isSessionError,
  revokeConnectionMutationOptions,
} from "#/features/connections/queries.ts";
import type { client } from "#/lib/orpc.ts";

import { RevokeDialog } from "./revoke-dialog.tsx";

type Connection = Awaited<ReturnType<typeof client.connections.list>>[number];

export function ConnectionList({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient();
  const options = connectionsQueryOptions(sessionId);
  const connections = useQuery(options);
  const notice = useRef<HTMLOutputElement>(null);
  const justRevoked = useRef(false);
  const [selected, setSelected] = useState<Connection>();
  const [open, setOpen] = useState(false);
  const [revoked, setRevoked] = useState(false);

  const revocation = useMutation({
    ...revokeConnectionMutationOptions(),
    onSuccess: (_, { connectionId }) => {
      queryClient.setQueryData(options.queryKey, (current) =>
        current?.filter(({ id }) => id !== connectionId)
      );
      setOpen(false);
      setRevoked(true);
      justRevoked.current = true;
      void queryClient.invalidateQueries({ queryKey: options.queryKey });
    },
    onError: (error) => {
      if (isSessionError(error)) {
        setOpen(false);
        recheckSession();
      }
    },
  });

  // The button that opened the dialog is gone after a revocation. The dialog
  // asks as it closes, before the state above reaches the page.
  function focusAfterDialog() {
    return justRevoked.current ? notice.current : true;
  }

  if (connections.isPending) {
    return (
      <output className="text-muted-foreground">Loading connections…</output>
    );
  }

  if (connections.isError) {
    const { error, refetch } = connections;

    return (
      <div className="flex flex-wrap items-center gap-2" role="alert">
        Could not load your connections. Agents may still be connected.
        <Button
          onClick={() => {
            if (isSessionError(error)) {
              recheckSession();
            } else {
              void refetch();
            }
          }}
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <output
        className="block rounded-md wrap-anywhere outline-offset-4"
        ref={notice}
        tabIndex={-1}
      >
        {revoked &&
          selected &&
          `${selected.clientName} can no longer access your library.`}
      </output>
      {connections.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No agents connected</EmptyTitle>
            <EmptyDescription>
              Only agents you approve can access your library.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {connections.data.map((connection) => (
            <ConnectionItem
              connection={connection}
              key={connection.id}
              onRevoke={() => {
                revocation.reset();
                setSelected(connection);
                setRevoked(false);
                justRevoked.current = false;
                setOpen(true);
              }}
            />
          ))}
        </ul>
      )}
      {selected && (
        <RevokeDialog
          connection={selected}
          failed={revocation.isError}
          finalFocus={focusAfterDialog}
          onClose={() => {
            setOpen(false);
          }}
          onConfirm={() => {
            revocation.mutate({ connectionId: selected.id, sessionId });
          }}
          open={open}
          pending={revocation.isPending}
        />
      )}
    </div>
  );
}

function ConnectionItem({
  connection: { clientName, permissions, paused, connectedAt, lastUsedAt },
  onRevoke,
}: {
  connection: Connection;
  onRevoke: () => void;
}) {
  const details = useId();

  return (
    <Item className="bg-card items-start" render={<li />} variant="outline">
      <ItemContent className="min-w-0 basis-60 gap-2">
        <h3 className="font-medium wrap-anywhere">{clientName}</h3>
        <dl
          className="[&_dt]:text-muted-foreground grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]"
          id={details}
        >
          {permissions.length > 0 && (
            <>
              <dt>Can access</dt>
              <dd>
                {permissions
                  .map((permission) => permissionDescriptions[permission].label)
                  .join(", ")}
              </dd>
            </>
          )}
          {paused.length > 0 && (
            <>
              <dt>Paused</dt>
              <dd>
                {paused
                  .map((permission) => permissionDescriptions[permission].label)
                  .join(", ")}
              </dd>
            </>
          )}
          <dt>Connected</dt>
          <dd>
            <UtcTime precise value={connectedAt} />
          </dd>
          <dt>Last used</dt>
          <dd>
            {lastUsedAt ? <UtcTime value={lastUsedAt} /> : "Not used yet"}
          </dd>
        </dl>
      </ItemContent>
      <ItemActions>
        {/* One client can have several connections with the same name. */}
        <Button
          aria-describedby={details}
          aria-label={`Revoke ${clientName}`}
          onClick={onRevoke}
          type="button"
          variant="outline"
        >
          Revoke
        </Button>
      </ItemActions>
    </Item>
  );
}
