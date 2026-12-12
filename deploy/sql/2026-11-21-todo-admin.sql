-- To-do for the admin team (owner, 21 Nov 2026: "why todo not in admin"; chose by admin role + assign tasks to other admins).
-- Who gave a task (the doer is UserId). Safe to run twice.
ALTER TABLE public."TodoTasks" ADD COLUMN IF NOT EXISTS "CreatedById" integer NULL;
CREATE INDEX IF NOT EXISTS "IX_TodoTasks_CreatedById" ON public."TodoTasks" ("CreatedById");
