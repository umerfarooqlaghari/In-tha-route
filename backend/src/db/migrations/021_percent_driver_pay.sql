-- Driver pay becomes a share of what the merchant is charged for the order, by its position
-- in the driver's run: 80% of the 1st order, 75% of the 2nd, 70% of the 3rd, and so on.
-- The merchant charge is the minimum delivery fee for the first 2 miles, then £1.90 a mile
-- (£0.19 per 0.1 mile). The old fixed £ tiers and per-mile driver pay are no longer used.
ALTER TABLE pricing_config
  ADD COLUMN driver_payout_percents numeric(5,2)[] NOT NULL
    DEFAULT '{80,75,70,65,60,55,50,50}';

UPDATE pricing_config
   SET base_distance_miles = 2.0,
       base_restaurant_charge_gbp = 5.0,
       extra_mile_restaurant_charge_gbp = 1.90,
       updated_at = now()
 WHERE id = 1;
