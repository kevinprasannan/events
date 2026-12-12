-- Guided tours (24 Nov 2026): who finished or skipped each tour / the "Getting started" checklist, per person.
-- Safe to run twice. Run as postgres, then hand the table to m4t.
CREATE TABLE IF NOT EXISTS "TourProgress" (
    "UserId" integer NOT NULL,
    "StaffId" integer NOT NULL,
    "TourId" character varying(60) NOT NULL,
    "Status" character varying(20) NOT NULL,
    "At" timestamp with time zone NOT NULL,
    CONSTRAINT "PK_TourProgress" PRIMARY KEY ("UserId", "StaffId", "TourId")
);
CREATE INDEX IF NOT EXISTS "IX_TourProgress_TourId" ON "TourProgress" ("TourId");
ALTER TABLE "TourProgress" OWNER TO m4t;
