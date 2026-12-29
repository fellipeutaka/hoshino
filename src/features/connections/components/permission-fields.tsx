import { useId } from "react";

import { Checkbox } from "#/components/ui/checkbox.tsx";
import type { Permission } from "#/features/connections/lib/connection-request.ts";
import { permissionDescriptions } from "#/features/connections/lib/permission-descriptions.ts";

interface PermissionFieldsProps {
  offered: Permission[];
  granted: ReadonlySet<Permission>;
  /** Permissions the user cannot change right now. */
  fixed: ReadonlySet<Permission>;
  onChange: (permission: Permission, checked: boolean) => void;
}

export function PermissionFields({
  offered,
  granted,
  fixed,
  onChange,
}: PermissionFieldsProps) {
  const id = useId();

  return (
    <fieldset className="border-border/70 flex min-w-0 flex-col rounded-lg border px-4 py-1">
      <legend className="px-1 text-sm font-medium">
        What the agent can access
      </legend>
      {offered.map((permission) => {
        const { label, details } = permissionDescriptions[permission];
        const field = `${id}-${permission}`;

        return (
          <div className="flex items-start gap-3 py-3" key={permission}>
            <Checkbox
              aria-describedby={`${field}-details`}
              aria-labelledby={`${field}-label`}
              checked={granted.has(permission)}
              className="mt-1"
              disabled={fixed.has(permission)}
              id={field}
              onCheckedChange={(checked) => {
                onChange(permission, checked);
              }}
            />
            <div className="min-w-0 space-y-1">
              <label
                className="block font-medium"
                htmlFor={field}
                id={`${field}-label`}
              >
                {label}
              </label>
              <p className="text-sm" id={`${field}-details`}>
                {details}
              </p>
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}
