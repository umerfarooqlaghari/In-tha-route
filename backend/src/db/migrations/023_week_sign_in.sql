-- People are now signed out after 7 days without using the app (was 30). Sign-ins made
-- before this change get the same limit, counted from when they were last renewed.
UPDATE refresh_tokens
   SET expires_at = LEAST(expires_at, created_at + interval '7 days')
 WHERE revoked_at IS NULL;
