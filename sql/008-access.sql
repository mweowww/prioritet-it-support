ALTER TABLE staff ADD COLUMN access_email text;
-- A shared legacy mailbox must never select an arbitrary account.
WITH addresses AS (
  SELECT id, role, lower(coalesce(notification_email, CASE WHEN login LIKE '%@%' THEN login END)) AS email
  FROM staff WHERE state <> 'deleted'
), ranked AS (
  SELECT *, count(*) OVER (PARTITION BY role,email) AS owners FROM addresses
)
UPDATE staff SET access_email=ranked.email FROM ranked WHERE staff.id=ranked.id AND owners=1;
CREATE UNIQUE INDEX staff_access_email ON staff(role,access_email) WHERE state <> 'deleted';
UPDATE staff SET profile_change=NULL,change_time=NULL,reset_digest=NULL,reset_until=NULL;

CREATE TABLE access_codes (
  id uuid PRIMARY KEY,
  purpose text NOT NULL,
  email text NOT NULL,
  staff_id integer REFERENCES staff(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  digest text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  issued timestamptz NOT NULL DEFAULT now(),
  UNIQUE (purpose,email)
);
CREATE FUNCTION invalidate_access_codes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM access_codes WHERE staff_id=NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER invalidate_access AFTER UPDATE OF login,access_email,password_hash,state ON staff
  FOR EACH ROW EXECUTE FUNCTION invalidate_access_codes();
