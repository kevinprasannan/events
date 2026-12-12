-- Sign-up email check (28 Nov 2026): a new agency must click the link in its sign-up email before it can log in. Existing accounts are
-- never asked (false). The switch is SiteSettings signup.verifyEmail (missing = on); the env file's Registration__VerifyEmail forces it.
ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "EmailUnconfirmed" boolean NOT NULL DEFAULT false;
