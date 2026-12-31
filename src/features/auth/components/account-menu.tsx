import { Link } from "@tanstack/react-router";
import {
  ChevronDownIcon,
  DownloadIcon,
  LogOutIcon,
  PlugIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLinkItem,
  MenuSeparator,
  MenuTrigger,
} from "#/components/ui/menu.tsx";
import { signOut } from "#/features/auth/lib/session.ts";

interface AccountMenuProps {
  user: { name: string };
  onDeleteAccount?: () => void;
}

export function AccountMenu({ user, onDeleteAccount }: AccountMenuProps) {
  const initial = user.name.trim().charAt(0).toUpperCase() || "?";

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            aria-label={`Account menu (${user.name})`}
            className="gap-1.5 pr-2 pl-1.5"
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <span
          aria-hidden="true"
          className="bg-muted text-foreground inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
        >
          {initial}
        </span>
        <span className="hidden max-w-28 truncate text-xs font-medium sm:inline">
          {user.name}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className="text-muted-foreground size-3.5"
        />
      </MenuTrigger>
      <MenuContent align="end" className="w-52">
        <div className="border-border mb-1 border-b px-2.5 py-1.5">
          <p className="truncate text-xs font-medium">{user.name}</p>
        </div>
        <MenuLinkItem render={<Link to="/settings/connections" />}>
          <PlugIcon aria-hidden="true" className="text-muted-foreground" />
          Connected apps
        </MenuLinkItem>
        <MenuLinkItem
          render={
            <a
              aria-label="Export library (JSON)"
              download
              href="/api/library/export"
            />
          }
          title="Includes private repository details and your tags, even when filters hide them."
        >
          <DownloadIcon aria-hidden="true" className="text-muted-foreground" />
          Export library (JSON)
        </MenuLinkItem>
        <MenuSeparator />
        <MenuItem onClick={signOut}>
          <LogOutIcon aria-hidden="true" className="text-muted-foreground" />
          Sign out
        </MenuItem>
        {onDeleteAccount && (
          <MenuItem
            className="text-destructive data-highlighted:bg-destructive/10 data-highlighted:text-destructive"
            onClick={onDeleteAccount}
          >
            <Trash2Icon aria-hidden="true" />
            Delete account
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}
