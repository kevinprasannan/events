-- EventGaruda phase 4 (12 Dec 2026): each tenant's business type (1 Organiser, 2 Venue, 3 Promoter, 4 Agency / reseller).
-- Null = not chosen yet (older accounts are asked on their dashboard). Plan names are a setting (SiteSettings "plans.names"), no column.
-- Safe to run twice.
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "BusinessType" integer NULL;
