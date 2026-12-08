ALTER TABLE staff ADD COLUMN first_name text NOT NULL DEFAULT '', ADD COLUMN last_name text NOT NULL DEFAULT '',
  ADD COLUMN middle_name text NOT NULL DEFAULT '', ADD COLUMN birthday date, ADD COLUMN department text NOT NULL DEFAULT '',
  ADD COLUMN avatar text NOT NULL DEFAULT '', ADD COLUMN muted text[] NOT NULL DEFAULT '{}',
  ADD COLUMN profile_change jsonb, ADD COLUMN change_time timestamptz;
UPDATE staff SET profile_change=jsonb_build_object('hash',email_code_hash,'email',pending_email), change_time=email_requested_at
  WHERE email_code_hash IS NOT NULL AND pending_email IS NOT NULL AND notification_email IS NULL
    AND (login NOT LIKE '%@%' OR login=pending_email) AND email_requested_at>now()-interval '30 minutes';
ALTER TABLE mail_outbox ADD COLUMN event_type text;

CREATE FUNCTION notify_staff(kind text, note text, ticket integer, audience text[], recipient integer) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO mail_outbox(staff_id,destination,ticket_id,summary,event_type)
    SELECT id, notification_email,ticket,note,kind FROM staff
    WHERE role=ANY(audience) AND (recipient IS NULL OR id=recipient) AND state='active'
      AND notification_email IS NOT NULL AND NOT(kind=ANY(muted));
$$;

CREATE OR REPLACE FUNCTION enqueue_ticket_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target tickets%ROWTYPE; recipient integer; who text;
BEGIN
  IF TG_TABLE_NAME='ticket_comments' THEN
    IF NEW.internal THEN RETURN NEW; END IF;
    SELECT * INTO STRICT target FROM tickets WHERE id=NEW.ticket_id;
    IF NEW.author_id=target.staff_id THEN
      SELECT id INTO recipient FROM staff WHERE id=target.assignee_id AND state='active';
      PERFORM notify_staff('message','Преподаватель добавил сообщение.',target.id,ARRAY['technician'],recipient);
    ELSE
      PERFORM notify_staff('message','ИТ-служба ответила в переписке.',target.id,ARRAY['teacher'],target.staff_id);
    END IF;
  ELSIF TG_OP='INSERT' THEN
    PERFORM notify_staff('created','Поступила новая заявка.',NEW.id,ARRAY['admin','technician'],NULL);
  ELSE
    IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id AND NEW.assignee_id IS NOT NULL THEN
      SELECT login INTO STRICT who FROM staff WHERE id=NEW.assignee_id;
      PERFORM notify_staff('assigned','Исполнитель заявки: '||who||'.',NEW.id,ARRAY['admin'],NULL);
      PERFORM notify_staff('assigned','На вашу заявку назначен исполнитель.',NEW.id,ARRAY['teacher'],NEW.staff_id);
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      PERFORM notify_staff('status','Статус заявки: '||NEW.status||'.',NEW.id,ARRAY['teacher'],NEW.staff_id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
