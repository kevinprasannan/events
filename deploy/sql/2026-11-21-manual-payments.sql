-- Manual payments (owner, 21 Nov 2026): online first, two-level verification (supplier, then buyer agency), restrictions, time limits, MP4 decides disputes.
-- Safe to run twice.
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Origin" character varying(10) NOT NULL DEFAULT 'Buyer';
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "ReceivedAmount" numeric(18,2) NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "SupplierConfirmedAt" timestamp without time zone NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "BuyerConfirmedAt" timestamp without time zone NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "AutoConfirmed" boolean NOT NULL DEFAULT false;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "ManualReason" character varying(500) NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "RefKey" character varying(100) NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Via" integer NOT NULL DEFAULT 2;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "EscalatedAt" timestamp without time zone NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "DisputeReason" character varying(500) NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "AdminNote" character varying(500) NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "AdminId" integer NULL;

-- Existing proofs: the reference key (duplicates are checked against it) and, for approved ones, when the supplier confirmed.
UPDATE public."PaymentClaims" SET "RefKey" = NULLIF(upper(regexp_replace("Reference", '[^A-Za-z0-9]', '', 'g')), '') WHERE "RefKey" IS NULL AND "Reference" IS NOT NULL;
UPDATE public."PaymentClaims" SET "SupplierConfirmedAt" = "ReviewedAt" WHERE "Status" = 2 AND "SupplierConfirmedAt" IS NULL;

CREATE INDEX IF NOT EXISTS "IX_PaymentClaims_RefKey" ON public."PaymentClaims" ("RefKey");
CREATE INDEX IF NOT EXISTS "IX_PaymentClaims_BuyerId_Status" ON public."PaymentClaims" ("BuyerId", "Status");
