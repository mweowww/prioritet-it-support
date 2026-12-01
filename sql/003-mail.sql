ALTER TABLE staff
  ADD COLUMN notification_email text,
  ADD COLUMN pending_email text,
  ADD COLUMN email_code_hash text,
  ADD COLUMN email_requested_at timestamptz;
CREATE TABLE mail_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id integer NOT NULL REFERENCES staff(id),
  destination text NOT NULL,
  ticket_id integer NOT NULL REFERENCES tickets(id),
  summary text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_try timestamptz NOT NULL DEFAULT now(),
  failed boolean NOT NULL DEFAULT false
);
CREATE INDEX mail_pending ON mail_outbox(next_try) WHERE NOT failed;

CREATE FUNCTION enqueue_ticket_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target tickets%ROWTYPE;
  audience text[];
  recipient integer;
  event_text text;
  assigned_login text;
BEGIN
  IF TG_TABLE_NAME = 'ticket_comments' THEN
    IF NEW.internal THEN RETURN NEW; END IF;
    SELECT * INTO STRICT target FROM tickets WHERE id=NEW.ticket_id;
    IF NEW.author_id=target.staff_id THEN
      audience := ARRAY['technician'];
      recipient := target.assignee_id;
      IF NOT EXISTS (SELECT 1 FROM staff WHERE id=recipient AND state='active') THEN recipient := NULL; END IF;
      event_text := 'Преподаватель добавил сообщение.';
    ELSE
      audience := ARRAY['teacher'];
      recipient := target.staff_id;
      event_text := 'ИТ-служба ответила в переписке.';
    END IF;
  ELSE
    target := NEW;
    IF TG_OP='INSERT' THEN
      audience := ARRAY['technician','admin'];
      event_text := 'Поступила новая заявка.';
    ELSE
      IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id AND NEW.assignee_id IS NOT NULL THEN
        SELECT login INTO STRICT assigned_login FROM staff WHERE id=NEW.assignee_id;
        INSERT INTO mail_outbox(staff_id,destination,ticket_id,summary)
          SELECT id,notification_email,NEW.id,'Исполнитель заявки: ' || assigned_login || '.'
          FROM staff WHERE role='admin' AND state='active' AND notification_email IS NOT NULL;
        event_text := 'На вашу заявку назначен исполнитель.';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        event_text := concat_ws(' ',event_text,'Статус заявки: ' || NEW.status || '.');
      END IF;
      IF event_text IS NULL THEN RETURN NEW; END IF;
      audience := ARRAY['teacher'];
      recipient := NEW.staff_id;
    END IF;
  END IF;
  INSERT INTO mail_outbox(staff_id,destination,ticket_id,summary)
    SELECT id,notification_email,target.id,event_text FROM staff
    WHERE role=ANY(audience) AND (recipient IS NULL OR id=recipient)
      AND state='active' AND notification_email IS NOT NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER ticket_email AFTER INSERT OR UPDATE OF assignee_id,status ON tickets
  FOR EACH ROW EXECUTE FUNCTION enqueue_ticket_email();
CREATE TRIGGER comment_email AFTER INSERT ON ticket_comments
  FOR EACH ROW EXECUTE FUNCTION enqueue_ticket_email();
