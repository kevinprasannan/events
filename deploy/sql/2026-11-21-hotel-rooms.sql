-- Hotel room prices by occupancy (owner, 21 Nov 2026). Vehicle choices on car listings live in the rate card JSON (no change). Safe to run twice.
ALTER TABLE public."Inventories" ADD COLUMN IF NOT EXISTS "HotelJson" character varying(4000) NULL;
