#!/bin/bash
INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // empty')
[ -z "$COMMAND" ] && exit 0

block() {
  echo "Blocked: $1. Ask user for confirmation first." >&2
  exit 2
}

echo "$COMMAND" | grep -qE "git push.*(--force|-f\b|--force-with-lease)" \
  && block "force push rewrites remote history"

echo "$COMMAND" | grep -qE "git reset --hard" \
  && block "'git reset --hard' discards local commits irreversibly"

echo "$COMMAND" | grep -qE "git clean.*-[a-zA-Z]*f" \
  && block "'git clean -f' permanently deletes untracked files"

echo "$COMMAND" | grep -qE "git branch -D" \
  && block "'git branch -D' deletes without merge check"

echo "$COMMAND" | grep -qE "git (checkout|restore) (--\s*)?(\.|\.\/|\*)" \
  && block "discarding working-tree changes is irreversible"

echo "$COMMAND" | grep -qE "git (filter-branch|filter-repo)" \
  && block "history rewriting is irreversible"

exit 0
