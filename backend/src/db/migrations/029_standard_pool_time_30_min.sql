-- The standard time in the pool is now 30 minutes (was 2). The admin can still change it,
-- and a merchant can still set its own. Only a standard still at the old 2 minutes moves;
-- a time the admin already chose is kept.
ALTER TABLE pricing_config ALTER COLUMN pool_window_seconds SET DEFAULT 1800;

UPDATE pricing_config SET pool_window_seconds = 1800 WHERE pool_window_seconds = 120;
