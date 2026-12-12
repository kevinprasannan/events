-- Equal amount at buying time (owner, 2 Dec 2026: "equal amount need to show somewhere, actual buying time"): the platform ROE from the
-- booking's currency into the buyer's currency, kept when the booking is made (information only). Older bookings are filled in once by the
-- API from the daily market rate of their day (marker roe.backfill). Safe to run twice.
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "BuyerFxCurrency" character varying(3);
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "BuyerFxRate" numeric(18,8);
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "BuyerFxAt" timestamp without time zone;
