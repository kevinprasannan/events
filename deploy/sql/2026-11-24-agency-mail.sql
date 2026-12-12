-- Agencies' own email (24 Nov 2026): the SMTP account an agency connects on Account → Email settings (password encrypted by the app).
-- The platform email settings are SiteSettings rows (mail.*), created from Admin → Email & alerts; nothing to create for them.
-- Safe to run twice. Run as postgres, then hand the table to m4t.
CREATE TABLE IF NOT EXISTS "AgencyMailAccounts" (
    "UserId" integer NOT NULL PRIMARY KEY,
    "Enabled" boolean NOT NULL,
    "Host" character varying(200) NOT NULL,
    "Port" integer NOT NULL,
    "UseSsl" boolean NOT NULL,
    "Username" character varying(200) NOT NULL,
    "PasswordProtected" character varying(2000) NOT NULL,
    "FromAddress" character varying(200) NOT NULL,
    "FromName" character varying(120) NULL,
    "UpdatedAt" timestamp with time zone NOT NULL,
    "LastSentAt" timestamp with time zone NULL,
    "LastErrorAt" timestamp with time zone NULL,
    "LastError" character varying(600) NULL
);
ALTER TABLE "AgencyMailAccounts" OWNER TO m4t;
