-- CRM email sorting (28 Nov 2026): what an email is about (type), its priority (CrmLeads.Priority now also 4 = Critical), the client's mood,
-- why the priority, and the booking the email talks about. Senders' remembered priorities live in SiteSettings (crm.triage.{agencyId}).
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "Intent" character varying(500) NULL;
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "Mood" character varying(500) NULL;
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "TriageReason" character varying(500) NULL;
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "RelatedBookingId" integer NULL;
ALTER TABLE "CrmEmails" ADD COLUMN IF NOT EXISTS "Intent" character varying(500) NULL;
ALTER TABLE "CrmEmails" ADD COLUMN IF NOT EXISTS "Priority" integer NULL;
CREATE INDEX IF NOT EXISTS "IX_CrmLeads_OwnerId_Priority" ON public."CrmLeads" ("OwnerId", "Priority");
