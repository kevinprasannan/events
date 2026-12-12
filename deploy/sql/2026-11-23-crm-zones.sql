-- CRM / to-do across time zones (23 Nov 2026: "CRM follow-up, interzone"): a customer time zone on CRM leads and a time zone per staff login.
-- Safe to run twice.
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "CustomerTimeZone" character varying(500) NULL;
ALTER TABLE "StaffMembers" ADD COLUMN IF NOT EXISTS "TimeZone" character varying(500) NULL;
