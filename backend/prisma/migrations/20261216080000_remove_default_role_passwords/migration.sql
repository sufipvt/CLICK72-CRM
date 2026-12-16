-- D-020: runtime roles must not keep a password that is written in the repo.
-- The init migration created c72_app, c72_worker and c72_platform with the password 'devpassword'.
-- This removes it, so on staging and production those roles cannot log in until
-- `bun run --cwd backend db:role-passwords` sets each password from the environment
-- (the password inside DATABASE_URL, DATABASE_URL_WORKER and DATABASE_URL_PLATFORM).
-- Local dev and CI run that script automatically after migrating.
ALTER ROLE c72_app PASSWORD NULL;
ALTER ROLE c72_worker PASSWORD NULL;
ALTER ROLE c72_platform PASSWORD NULL;
