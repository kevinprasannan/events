-- AI cost: bookings earn free AI (owner, 26 Nov 2026). Records how each agency AI request was paid: free / credit / wallet (null = not charged).
-- Settings live in SiteSettings (ai.credits.*, off by default). Wallet charges are ServiceUsages rows with Kind 12 (Ai). Safe to run twice.
ALTER TABLE "AiUsages" ADD COLUMN IF NOT EXISTS "PaidWith" character varying(10) NULL;
CREATE INDEX IF NOT EXISTS "IX_AiUsages_UserId_PaidWith_At" ON public."AiUsages" ("UserId", "PaidWith", "At");
