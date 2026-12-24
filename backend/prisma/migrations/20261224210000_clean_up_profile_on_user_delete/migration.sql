-- Clean up `public.profiles` when a Supabase Auth user is deleted.
--
-- `profiles.email` is unique, and nothing removed the row when its
-- `auth.users` row went away. Signing up again with the same address then
-- violated that constraint inside the signup trigger, and Supabase reported
-- "Database error saving new user".
--
-- A profile that owns nothing is deleted. One with brackets or votes is kept,
-- because both reference it with ON DELETE RESTRICT and removing them would
-- rewrite other people's results; only its email is replaced, which frees the
-- address and drops the personal data. A new signup gets a new, empty profile
-- and does not inherit the old one's brackets.
--
-- SECURITY DEFINER and the pinned search_path are for the same reasons as
-- `handle_new_auth_user()` in 20260919060150_sync_profile_on_signup.
CREATE OR REPLACE FUNCTION public.handle_deleted_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.brackets WHERE creator_id = OLD.id::text)
    OR EXISTS (SELECT 1 FROM public.votes WHERE user_id = OLD.id::text)
  THEN
    UPDATE public.profiles
    SET email = 'deleted-' || OLD.id::text || '@deleted.invalid'
    WHERE id = OLD.id::text;
  ELSE
    DELETE FROM public.profiles WHERE id = OLD.id::text;
  END IF;

  RETURN OLD;
END;
$$;

-- Skipped where `auth.users` doesn't exist (Prisma's shadow database), as in
-- 20260919060150_sync_profile_on_signup.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'auth'
      AND table_name = 'users'
  ) THEN
    EXECUTE 'DROP TRIGGER IF EXISTS on_auth_user_deleted ON auth.users';
    EXECUTE '
      CREATE TRIGGER on_auth_user_deleted
      AFTER DELETE ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION public.handle_deleted_auth_user()
    ';
  END IF;
END;
$$;
