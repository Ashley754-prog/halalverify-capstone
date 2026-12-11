-- Migration 023: Expand public.profiles with structured sign-up details
-- Adds Middle Initial (M.I.), first/last name parts, contact number, gender,
-- birthdate, and age per Final Defense Panelist revisions.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS first_name text,
  ADD COLUMN IF NOT EXISTS middle_initial text,
  ADD COLUMN IF NOT EXISTS last_name text,
  ADD COLUMN IF NOT EXISTS contact_number text,
  ADD COLUMN IF NOT EXISTS gender text,
  ADD COLUMN IF NOT EXISTS birthdate date,
  ADD COLUMN IF NOT EXISTS age smallint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_middle_initial_len_chk'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_middle_initial_len_chk
      CHECK (middle_initial IS NULL OR char_length(btrim(middle_initial)) <= 5);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_gender_chk'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_gender_chk
      CHECK (gender IS NULL OR gender IN ('Male', 'Female', 'Prefer not to say'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_age_range_chk'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_age_range_chk
      CHECK (age IS NULL OR (age >= 1 AND age <= 120));
  END IF;
END $$;

-- Update auth.users -> public.profiles trigger to safely persist sign-up details
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_first_name text;
  v_middle_initial text;
  v_last_name text;
  v_full_name text;
  v_contact_number text;
  v_gender text;
  v_birthdate_raw text;
  v_birthdate date;
  v_age_raw text;
  v_age smallint;
BEGIN
  v_first_name := nullif(btrim(coalesce(new.raw_user_meta_data->>'first_name', '')), '');
  v_middle_initial := nullif(left(btrim(coalesce(new.raw_user_meta_data->>'middle_initial', '')), 5), '');
  v_last_name := nullif(btrim(coalesce(new.raw_user_meta_data->>'last_name', '')), '');
  v_full_name := nullif(btrim(coalesce(
    new.raw_user_meta_data->>'full_name',
    concat_ws(' ', v_first_name, v_middle_initial, v_last_name),
    ''
  )), '');
  v_contact_number := nullif(btrim(coalesce(new.raw_user_meta_data->>'contact_number', '')), '');

  v_gender := nullif(btrim(coalesce(new.raw_user_meta_data->>'gender', '')), '');
  IF v_gender IS NOT NULL AND v_gender NOT IN ('Male', 'Female', 'Prefer not to say') THEN
    v_gender := NULL;
  END IF;

  v_birthdate_raw := nullif(btrim(coalesce(new.raw_user_meta_data->>'birthdate', '')), '');
  IF v_birthdate_raw IS NOT NULL AND v_birthdate_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
    BEGIN
      v_birthdate := v_birthdate_raw::date;
    EXCEPTION WHEN OTHERS THEN
      v_birthdate := NULL;
    END;
  END IF;

  v_age_raw := nullif(btrim(coalesce(new.raw_user_meta_data->>'age', '')), '');
  IF v_birthdate IS NOT NULL THEN
    v_age := extract(year FROM age(current_date, v_birthdate))::smallint;
  ELSIF v_age_raw IS NOT NULL AND v_age_raw ~ '^\d{1,3}$' THEN
    v_age := v_age_raw::smallint;
  END IF;

  IF v_age IS NOT NULL AND (v_age < 1 OR v_age > 120) THEN
    v_age := NULL;
  END IF;

  INSERT INTO public.profiles (
    id,
    email,
    role,
    full_name,
    first_name,
    middle_initial,
    last_name,
    contact_number,
    gender,
    birthdate,
    age
  )
  VALUES (
    new.id,
    new.email,
    'user',
    coalesce(v_full_name, ''),
    v_first_name,
    v_middle_initial,
    v_last_name,
    v_contact_number,
    v_gender,
    v_birthdate,
    v_age
  )
  ON CONFLICT (id) DO UPDATE SET
    first_name = coalesce(public.profiles.first_name, excluded.first_name),
    middle_initial = coalesce(public.profiles.middle_initial, excluded.middle_initial),
    last_name = coalesce(public.profiles.last_name, excluded.last_name),
    full_name = CASE WHEN nullif(btrim(public.profiles.full_name), '') IS NULL THEN excluded.full_name ELSE public.profiles.full_name END,
    contact_number = coalesce(public.profiles.contact_number, excluded.contact_number),
    gender = coalesce(public.profiles.gender, excluded.gender),
    birthdate = coalesce(public.profiles.birthdate, excluded.birthdate),
    age = coalesce(public.profiles.age, excluded.age);

  RETURN new;
END;
$function$;
