-- An ad can now be limited to several areas, each a postcode with its own radius:
-- [{ "postcode": "TW10 6QN", "latitude": 51.45, "longitude": -0.30, "radiusMiles": 5 }, ...].
-- No areas means the ad shows everywhere. The old single-area columns move into the list.
ALTER TABLE ads ADD COLUMN areas jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE ads
   SET areas = jsonb_build_array(jsonb_build_object(
         'postcode', postcode, 'latitude', latitude, 'longitude', longitude, 'radiusMiles', radius_miles))
 WHERE postcode IS NOT NULL;

ALTER TABLE ads DROP COLUMN postcode, DROP COLUMN latitude, DROP COLUMN longitude, DROP COLUMN radius_miles;
