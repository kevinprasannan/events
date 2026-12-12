-- Cruises (owner, 20 Nov 2026: "a good one", like the cruise lines' itinerary pages). Safe to run twice.
-- The cruise on a listing: ship, day-by-day ports, cabin categories, sail dates with per-person fares and cabins for sale (JSON).
ALTER TABLE public."Inventories" ADD COLUMN IF NOT EXISTS "CruiseJson" character varying(200000);
-- The cabin category of each cabin booked ("B1,B1,S1"); cabins are held per sail date (the booking's travel date).
ALTER TABLE public."Bookings" ADD COLUMN IF NOT EXISTS "Cabins" character varying(500);
