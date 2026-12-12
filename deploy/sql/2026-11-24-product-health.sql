-- Product health check (24 Nov 2026): views and price checks per listing per day (agents other than the seller), for Admin → Product health.
-- Safe to run twice. Run as postgres, then hand the table to m4t.
CREATE TABLE IF NOT EXISTS "ListingStats" (
    "InventoryId" integer NOT NULL,
    "Day" timestamp with time zone NOT NULL,
    "Views" integer NOT NULL,
    "Quotes" integer NOT NULL,
    CONSTRAINT "PK_ListingStats" PRIMARY KEY ("InventoryId", "Day")
);
CREATE INDEX IF NOT EXISTS "IX_ListingStats_Day" ON "ListingStats" ("Day");
ALTER TABLE "ListingStats" OWNER TO m4t;
