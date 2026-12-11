-- One tick for two screens meant access had to be handed out in pairs: a
-- supervisor who writes job cards also got job sheets, and whoever keeps the
-- machine list also got the employee list. The owner asked for a tick each.
--
--   jobs      -> jobCards, jobSheets
--   resources -> machines, employees
--
-- Nobody loses anything: whoever held the pair holds both halves afterwards.
-- The new names could not have been stored before — the API validates a
-- module against the list in packages/shared — so neither UPDATE can
-- duplicate an entry, and both are no-ops once they have run.

UPDATE "users"
SET "modules" = array_append(array_replace("modules", 'jobs', 'jobCards'), 'jobSheets')
WHERE 'jobs' = ANY("modules");

UPDATE "users"
SET "modules" = array_append(array_replace("modules", 'resources', 'machines'), 'employees')
WHERE 'resources' = ANY("modules");
