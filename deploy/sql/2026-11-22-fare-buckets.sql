-- Flights: fare buckets sold cheapest first, each with seats, price and an optional PNR (owner, 22 Nov 2026). Safe to run twice.
-- Airport / airline master, flight-number fill and GMT-based timing need no database change (the lists ship inside the app).
ALTER TABLE public."Inventories" ADD COLUMN IF NOT EXISTS "FareBucketsJson" character varying(4000) NULL;
