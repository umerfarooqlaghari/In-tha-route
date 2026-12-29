-- When the driver who has an order accepted it themselves (from the pool or an offer).
-- They may hand it back within a short time of that; after that they must contact the
-- merchant or In Tha Route. Orders a merchant gives to its own driver have none.
ALTER TABLE orders ADD COLUMN driver_accepted_at timestamptz;

-- Each refresh token remembers the one it replaced. If the app never received a new token
-- (the reply was lost to a weak signal, or the app was closed mid-request), the old one
-- still works until the new one is used, instead of signing the user out.
ALTER TABLE refresh_tokens ADD COLUMN parent_id uuid REFERENCES refresh_tokens (id) ON DELETE SET NULL;
CREATE INDEX refresh_tokens_parent_idx ON refresh_tokens (parent_id);
