-- CRM "Assigned to" from Staff logins (24 Nov 2026): the staff login a lead is assigned to. Safe to run twice.
ALTER TABLE "CrmLeads" ADD COLUMN IF NOT EXISTS "AssignedStaffId" integer NULL;
CREATE INDEX IF NOT EXISTS "IX_CrmLeads_OwnerId_AssignedStaffId" ON "CrmLeads" ("OwnerId", "AssignedStaffId");
-- Leads typed with a staff member's name before the drop-down existed are linked to that staff login.
UPDATE "CrmLeads" l SET "AssignedStaffId" = s."Id"
FROM "StaffMembers" s
WHERE l."AssignedStaffId" IS NULL AND l."AssignedTo" IS NOT NULL AND s."AgencyId" = l."OwnerId" AND lower(trim(s."Name")) = lower(trim(l."AssignedTo"));
