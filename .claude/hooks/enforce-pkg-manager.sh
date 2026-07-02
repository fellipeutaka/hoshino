#!/bin/bash
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // empty')
[ -z "$COMMAND" ] && exit 0

declare -A BLOCKED=(
  [npm]="pnpm"
  [npx]="pnpm dlx"
  [yarn]="pnpm"
  [bun]="pnpm"
  [bunx]="pnpm dlx"
  [deno]="pnpm"
  [vlt]="pnpm"
)

for binary in "${!BLOCKED[@]}"; do
  preferred="${BLOCKED[$binary]}"
  if echo "$COMMAND" | grep -qE "(^|;|&&|\|\||\|) *$binary( |\t|$)"; then
    echo "Blocked: use '$preferred' instead of '$binary'." >&2
    exit 2
  fi
done

exit 0
