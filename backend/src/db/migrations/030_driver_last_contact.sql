-- When a driver's app last reached the server (any signed-in request). An online driver
-- whose app has not been heard from for a while, or who has no live sign-in left, is set
-- offline so they stop getting orders.
ALTER TABLE driver_profiles ADD COLUMN last_contact_at timestamptz;
UPDATE driver_profiles SET last_contact_at = now() WHERE status = 'approved_online';
