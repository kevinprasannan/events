-- CRM inbox, labels, spam (27 Nov 2026): unread / starred / spam on CrmLeads. Labels and blocked senders live in SiteSettings (crm.inbox.{agencyId}).
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "UnreadAt" timestamp without time zone NULL;
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "StarredAt" timestamp without time zone NULL;
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "SpamAt" timestamp without time zone NULL;
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "SpamReason" character varying(500) NULL;
CREATE INDEX IF NOT EXISTS "IX_CrmLeads_OwnerId_SpamAt" ON public."CrmLeads" ("OwnerId", "SpamAt");
