-- Manual payments: the seller checks twice (owner, 27 Nov 2026). Level 1 = a person at the seller marks "Money arrived",
-- level 2 = a different person (owner or Manager) approves; paid only after level 2. The old flow (supplier, then buyer agency) stays selectable.
-- Existing claims keep the flow they started with ('Old'). New status value 7 = PendingApproval (integer column, nothing to change).
-- Safe to run twice.
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Flow" character varying(10) NOT NULL DEFAULT 'Old';
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Level1StaffId" integer NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Level1By" character varying(120) NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Level2StaffId" integer NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Level2By" character varying(120) NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "Level2At" timestamp without time zone NULL;
ALTER TABLE public."PaymentClaims" ADD COLUMN IF NOT EXISTS "SingleApproval" boolean NOT NULL DEFAULT false;
-- The admin setting (manualpay.settings JSON) needs no change: saved settings without "flow" read as the new flow,
-- solo sellers "owner twice with a 10-minute wait".
