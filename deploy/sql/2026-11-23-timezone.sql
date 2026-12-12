-- Time zone per agency (owner, 23 Nov 2026: multi-region dates & times). Null = the market's default (India / Dubai / New York).
-- Safe to run twice.
ALTER TABLE public."Users" ADD COLUMN IF NOT EXISTS "TimeZone" character varying(40) NULL;
