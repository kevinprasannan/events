-- Handshake buyer without enough credit: the booking goes as a request (paid separately once the seller accepts) instead of being refused.
-- Owner, 24 Nov 2026: "if no amount of handshake customer also request only, if it's online also". Safe to run twice.
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "OverCredit" boolean NOT NULL DEFAULT false;
