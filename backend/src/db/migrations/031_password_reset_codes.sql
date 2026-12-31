-- "Forgot password": a 6-digit code sent by email. Only a keyed hash of the code is stored.
-- A code works once, for a short time, and only a few wrong guesses are allowed; asking for
-- a new code ends the earlier ones.
CREATE TABLE password_reset_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_reset_codes_user_idx ON password_reset_codes (user_id, created_at DESC);
