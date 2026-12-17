-- An optional link behind an ad's "Claim offer" button; the app opens it in the browser.
-- Ads without one show only "No thanks".
ALTER TABLE ads ADD COLUMN claim_url text;
