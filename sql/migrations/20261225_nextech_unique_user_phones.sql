-- Store every staff phone as one canonical Nigerian local mobile number.
-- The trigger also protects writes that do not pass through the React UI.
CREATE OR REPLACE FUNCTION normalize_ng_mobile_phone(raw_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN digits ~ '^00234[789][0-9]{9}$' THEN '0' || substr(digits, 6)
    WHEN digits ~ '^234[789][0-9]{9}$' THEN '0' || substr(digits, 4)
    WHEN digits ~ '^0[789][0-9]{9}$' THEN digits
    WHEN digits ~ '^[789][0-9]{9}$' THEN '0' || digits
    ELSE NULL
  END
  FROM (SELECT regexp_replace(coalesce(raw_phone, ''), '[^0-9]', '', 'g') AS digits) cleaned;
$$;

CREATE OR REPLACE FUNCTION users_normalize_phone_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF nullif(trim(NEW.phone), '') IS NOT NULL
     AND normalize_ng_mobile_phone(NEW.phone) IS NULL THEN
    RAISE EXCEPTION 'Phone number must be a valid Nigerian mobile number.'
      USING ERRCODE = '22023';
  END IF;

  NEW.phone := normalize_ng_mobile_phone(NEW.phone);
  RETURN NEW;
END;
$$;

-- Normalize existing values before creating the unique index. The preflight
-- audit on the current development database found no canonical duplicates.
UPDATE users
   SET phone = normalize_ng_mobile_phone(phone)
 WHERE phone IS DISTINCT FROM normalize_ng_mobile_phone(phone);

ALTER TABLE users
  ADD CONSTRAINT users_phone_nigerian_mobile_check
  CHECK (phone IS NULL OR phone ~ '^0[789][0-9]{9}$');

CREATE UNIQUE INDEX users_phone_unique
  ON users (phone)
  WHERE phone IS NOT NULL;

DROP TRIGGER IF EXISTS users_normalize_phone_before_write ON users;
CREATE TRIGGER users_normalize_phone_before_write
BEFORE INSERT OR UPDATE OF phone ON users
FOR EACH ROW
EXECUTE FUNCTION users_normalize_phone_before_write();
