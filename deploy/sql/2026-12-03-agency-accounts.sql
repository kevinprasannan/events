-- Credit or top-up + payment terms for My agent / Handshake buyers (owner, 3 Dec 2026): the seller chooses per agency Credit / Top-up / Both,
-- keeps a top-up balance (money paid in advance), sets payment days (per booking or a weekly / fortnightly / monthly statement); payments are
-- spread over the bookings the buyer picks (else oldest due first). Safe to run twice.
ALTER TABLE "Connections" ADD COLUMN IF NOT EXISTS "PayMode" integer NOT NULL DEFAULT 0;
ALTER TABLE "Connections" ADD COLUMN IF NOT EXISTS "AdvanceBalance" numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "Connections" ADD COLUMN IF NOT EXISTS "TermsJson" character varying(2000);
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "HeldReason" character varying(500);
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "CreditPaid" numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "AdvanceUsed" numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE "PaymentClaims" ADD COLUMN IF NOT EXISTS "AllocateTo" character varying(500);
ALTER TABLE "Payments" ADD COLUMN IF NOT EXISTS "AllocateTo" character varying(500);
