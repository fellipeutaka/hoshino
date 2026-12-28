-- Pause auth and sync writes first. See docs/github-oauth-rollout.md.
-- Preserve account bindings so the next GitHub sign-in reconnects each user.
UPDATE "account"
SET "access_token" = NULL,
    "refresh_token" = NULL,
    "id_token" = NULL,
    "access_token_expires_at" = NULL,
    "refresh_token_expires_at" = NULL
WHERE "provider_id" = 'github';
