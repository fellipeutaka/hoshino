// Replaying a queued action after reconnecting could use another account's cookies.
export const immediateMutationOptions = {
  networkMode: "always",
  retry: false,
} as const;
