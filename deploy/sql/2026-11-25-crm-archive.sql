-- CRM archive and clean-up of closed leads (owner, 25 Nov 2026: "when close, is there a purge option?"). Settings live in SiteSettings
-- (crm.cleanup.{agencyId}, crm.cleanup.platform); this adds the archive time. Safe to run twice.
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "ArchivedAt" timestamp without time zone NULL;
CREATE INDEX IF NOT EXISTS "IX_CrmLeads_OwnerId_ArchivedAt" ON public."CrmLeads" ("OwnerId", "ArchivedAt");
