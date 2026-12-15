-- Ads the admin uploads in the web Ads Manager and the apps show as a banner on the screens
-- chosen for each ad (placements such as 'driver.open_pool' or 'restaurant.live_orders').
-- Ad images and videos are stored like other uploads, in their own folder.
ALTER TABLE files DROP CONSTRAINT files_folder_check;
ALTER TABLE files ADD CONSTRAINT files_folder_check CHECK (folder IN ('kyc', 'receipts', 'logos', 'ads'));

CREATE TABLE ads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title           text NOT NULL,
  media_file_id   uuid NOT NULL REFERENCES files (id),
  media_type      text NOT NULL CHECK (media_type IN ('image', 'video')),
  -- Shown from starts_at; until ends_at, or until deactivated when there is no end.
  starts_at       timestamptz NOT NULL DEFAULT now(),
  ends_at         timestamptz,
  -- Optional area: only people within radius_miles of the postcode see the ad.
  postcode        text,
  latitude        double precision,
  longitude       double precision,
  radius_miles    numeric(6, 1),
  -- Optional: only this one person sees the ad.
  target_user_id  uuid REFERENCES users (id) ON DELETE CASCADE,
  placements      text[] NOT NULL,
  is_active       boolean NOT NULL DEFAULT true,
  created_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK ((postcode IS NULL) = (radius_miles IS NULL))
);

CREATE INDEX ads_live_idx ON ads (is_active, starts_at);
