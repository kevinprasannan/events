-- Agency onboarding (owner, 26 Nov 2026: "how do you know about this platform" + "map account manager").
-- "How did you know about us?" on sign-up and the agency's MP4 account manager. Settings live in SiteSettings (onboard.settings). Safe to run twice.
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "HeardFrom" character varying(500) NULL;
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "HeardFromText" character varying(500) NULL;
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "AccountManagerId" integer NULL;
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "AccountManagerSince" timestamp without time zone NULL;
CREATE INDEX IF NOT EXISTS "IX_Users_AccountManagerId" ON public."Users" ("AccountManagerId");
