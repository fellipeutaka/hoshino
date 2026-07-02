#!/bin/bash
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // empty')
[ -z "$COMMAND" ] && exit 0

if echo "$COMMAND" | grep -qE "(^|;|&&|\|\||\|) *(cat|bat|head|tail|less|more|grep|rg|find) .*node_modules/"; then
  PKG=$(echo "$COMMAND" | grep -oE "node_modules/(@[^/ ]+/[^/ ]+|[^/ ]+)" | head -1 | sed 's|node_modules/||')
  echo "Blocked: don't read node_modules/ directly — files are compiled/minified." >&2
  echo "Use opensrc to fetch and read the original source instead:" >&2
  echo "  opensrc path ${PKG:-<package>}" >&2
  echo "  rg \"pattern\" \$(opensrc path ${PKG:-<package>})" >&2
  exit 2
fi

exit 0
