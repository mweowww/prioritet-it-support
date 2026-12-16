DROP TRIGGER invalidate_access ON staff;
UPDATE staff SET notification_email=access_email WHERE notification_email IS NULL AND access_email IS NOT NULL;
CREATE UNIQUE INDEX staff_role_email ON staff(role,notification_email) WHERE state <> 'deleted';
ALTER TABLE staff DROP COLUMN access_email, DROP COLUMN reset_digest, DROP COLUMN reset_until,
  DROP COLUMN email_code_hash, DROP COLUMN pending_email, DROP COLUMN email_requested_at;
CREATE TRIGGER invalidate_access AFTER UPDATE OF login,notification_email,password_hash,state ON staff
  FOR EACH ROW EXECUTE FUNCTION invalidate_access_codes();
