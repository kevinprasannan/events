-- Per-date and per-fare-bucket PNR and buying cost; the PNR and cost of the seats on each sale (seller only).
-- Owner, 25 Nov 2026: "date wise and fare type wise PNR ... then only P&L will calculate and break even". Safe to run twice.
ALTER TABLE "InventoryRates" ADD COLUMN IF NOT EXISTS "PurchaseCost" numeric(18,2) NULL;
ALTER TABLE "InventoryRates" ADD COLUMN IF NOT EXISTS "BucketsJson" character varying(4000) NULL;
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "SupplierPnr" character varying(300) NULL;
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "CostAmount" numeric(18,2) NULL;
