-- Manual booking for an agent: the one-off private listing a seller makes to issue a booking of a product that isn't on the platform.
-- Owner, 25 Nov 2026: "some time inventory is not our platform, still want to do manual booking and give it to them". Safe to run twice.
ALTER TABLE "Inventories" ADD COLUMN IF NOT EXISTS "IssuedForId" integer NULL;
