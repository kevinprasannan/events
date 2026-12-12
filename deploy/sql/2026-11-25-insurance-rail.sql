-- Travel insurance and rail (owner, 25 Nov 2026): the agency's insurance licence (IRDAI / POSP), verified by MP4 admin before other agents
-- see its insurance plans. Listings need no new columns (price tables live with the listing's details). Safe to run twice.
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "InsuranceLicence" character varying(500) NULL;
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "InsuranceLicenceType" character varying(500) NULL;
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "InsuranceInsurer" character varying(500) NULL;
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "InsuranceVerifiedAt" timestamp without time zone NULL;
