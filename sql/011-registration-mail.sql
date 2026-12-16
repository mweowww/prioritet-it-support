ALTER TABLE mail_outbox DROP CONSTRAINT mail_outbox_check,
  ADD CONSTRAINT mail_outbox_check CHECK (
    ticket_id IS NOT NULL OR coalesce(event_type,'') IN ('technician_registered','teacher_registered')
  );

CREATE OR REPLACE FUNCTION enqueue_admin_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='tickets' THEN
    PERFORM notify_staff('status','Статус заявки: ' || OLD.status || ' → ' || NEW.status || '.',NEW.id,ARRAY['admin'],NULL);
  ELSIF NEW.role='teacher' THEN
    PERFORM notify_staff('teacher_registered','Зарегистрирован преподаватель: ' || NEW.login || '.',NULL,ARRAY['admin'],NULL);
  ELSE
    PERFORM notify_staff('technician_registered','Зарегистрирован системный администратор: ' || NEW.login || '.',NULL,ARRAY['admin'],NULL);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER admin_teacher_email AFTER INSERT ON staff
  FOR EACH ROW WHEN (NEW.role='teacher') EXECUTE FUNCTION enqueue_admin_email();
