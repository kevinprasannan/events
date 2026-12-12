-- Package builder (overview, itinerary with transfers, add-ons, FAQs) stored as JSON on the listing; transfers widen the rate card column.
-- Apply to the live database before starting the new version. Safe to run more than once. Run as the database owner:
--   sudo -u postgres psql -d marketplace4travel -v ON_ERROR_STOP=1 -f 2026-11-19-package-builder.sql
ALTER TABLE public."Inventories" ADD COLUMN IF NOT EXISTS "PackageJson" character varying(60000);

-- Transfers: rate cards carry more per service (return price, private / shared, times, rules). Widening a varchar keeps the data.
ALTER TABLE public."Inventories" ALTER COLUMN "RateCardJson" TYPE character varying(60000);

-- Buses: seat map, seat-type prices, boarding / dropping points on the listing; the seats held on each booking.
ALTER TABLE public."Inventories" ADD COLUMN IF NOT EXISTS "BusJson" character varying(60000);
ALTER TABLE public."Bookings" ADD COLUMN IF NOT EXISTS "Seats" character varying(500);
ALTER TABLE public."Bookings" ADD COLUMN IF NOT EXISTS "TimeSlot" character varying(500);

-- Visas: the visa product (country, fees, documents checklist) on the listing.
ALTER TABLE public."Inventories" ADD COLUMN IF NOT EXISTS "VisaJson" character varying(60000);

-- Document scanner: an agency's own Gemini key (encrypted).
ALTER TABLE public."SellerAccounts" ADD COLUMN IF NOT EXISTS "OcrKeyEncrypted" character varying(2000);

-- STSNP price API: login URL, user name, agent / tenant settings (JSON). The password is stored encrypted in ApiKeyEncrypted.
ALTER TABLE public."PriceProviders" ADD COLUMN IF NOT EXISTS "ConfigJson" character varying(4000);
