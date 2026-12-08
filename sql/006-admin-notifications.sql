ALTER TABLE mail_outbox ALTER COLUMN ticket_id DROP NOT NULL;
ALTER TABLE mail_outbox ADD CHECK (ticket_id IS NOT NULL OR event_type IS NOT DISTINCT FROM 'technician_registered');

CREATE FUNCTION enqueue_admin_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='staff' THEN
    PERFORM notify_staff('technician_registered','Зарегистрирован системный администратор: ' || NEW.login || '.',NULL,ARRAY['admin'],NULL);
  ELSIF TG_TABLE_NAME='tickets' THEN
    PERFORM notify_staff('status','Статус заявки: ' || OLD.status || ' → ' || NEW.status || '.',NEW.id,ARRAY['admin'],NULL);
  ELSE
    PERFORM notify_staff('message','В переписке по заявке появилось сообщение.',NEW.ticket_id,ARRAY['admin'],NULL);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER admin_technician_email AFTER INSERT ON staff
  FOR EACH ROW WHEN (NEW.role='technician') EXECUTE FUNCTION enqueue_admin_email();
CREATE TRIGGER admin_status_email AFTER UPDATE OF status ON tickets
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION enqueue_admin_email();
CREATE TRIGGER admin_message_email AFTER INSERT ON ticket_comments
  FOR EACH ROW WHEN (NOT NEW.internal) EXECUTE FUNCTION enqueue_admin_email();
