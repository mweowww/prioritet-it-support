ALTER TABLE ticket_comments ADD COLUMN hidden_from_admin boolean NOT NULL DEFAULT false;
CREATE TABLE dismissed_notes (
  comment_id bigint NOT NULL REFERENCES ticket_comments(id) ON DELETE CASCADE,
  staff_id integer NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  PRIMARY KEY(comment_id,staff_id)
);
ALTER TABLE mail_outbox ADD COLUMN comment_id bigint REFERENCES ticket_comments(id) ON DELETE CASCADE;
CREATE INDEX mail_comment_idx ON mail_outbox(comment_id) WHERE comment_id IS NOT NULL;

DROP TRIGGER admin_message_email ON ticket_comments;
CREATE FUNCTION notify_admin_comment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    DELETE FROM mail_outbox WHERE comment_id=NEW.id;
  ELSE
    INSERT INTO mail_outbox(staff_id,destination,ticket_id,summary,event_type,comment_id)
      SELECT id,notification_email,NEW.ticket_id,
        CASE WHEN NEW.internal THEN 'В заявке появилась внутренняя заметка.' ELSE 'В переписке по заявке появилось сообщение.' END,
        'message',NEW.id FROM staff
      WHERE role='admin' AND state='active' AND notification_email IS NOT NULL AND NOT ('message'=ANY(muted));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER admin_message_email AFTER INSERT ON ticket_comments
  FOR EACH ROW WHEN (NOT NEW.hidden_from_admin) EXECUTE FUNCTION notify_admin_comment();
CREATE TRIGGER cancel_hidden_comment_email AFTER UPDATE OF hidden_from_admin ON ticket_comments
  FOR EACH ROW WHEN (NEW.hidden_from_admin AND NOT OLD.hidden_from_admin) EXECUTE FUNCTION notify_admin_comment();
