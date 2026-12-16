import { staffLabel, db, catalogs } from './db.js';
import { queuePage, detailPage } from './work-views.js';

const technicians = async current => (await db.query(`SELECT id,${staffLabel('staff')} AS label,state FROM staff WHERE role='technician' AND (state='active' OR id=$1) ORDER BY login`,[current])).rows;
const ticketSource = `FROM tickets t JOIN staff author ON author.id=t.staff_id
  LEFT JOIN staff assignee ON assignee.id=t.assignee_id`;
const ticketFields = `t.*, ${staffLabel('author')} AS author, ${staffLabel('assignee')} AS assignee`;

export async function queueRevision() {
  const result = await db.query('SELECT COALESCE(sum(version),0)::text AS revision FROM tickets');
  return result.rows[0].revision;
}

export function ticketFilter(user, params) {
  const filter = Object.fromEntries(['status','priority','category','place','author','q'].map(key => [key, (params.get(key) || '').trim()]));
  filter.scope = params.get('scope') || '';
  let assignee = null;
  if (user.role === 'admin' && /^[1-9]\d{0,9}$/.test(filter.scope)) {
    assignee = filter.scope;
  } else if (user.role === 'technician' && filter.scope === 'mine') {
    assignee = String(user.id);
  } else if (filter.scope !== 'free') {
    filter.scope = '';
  }
  const where = `    WHERE ($1='' OR t.status=$1) AND ($2='' OR t.priority=$2) AND ($3='' OR t.category=$3)
      AND strpos(lower(t.location),lower($4))>0 AND strpos(lower(${staffLabel('author')}),lower($5))>0
      AND strpos(lower(concat_ws(' ',t.id,t.subject,t.description)),lower($6))>0
      AND ($7 <> 'free' OR t.assignee_id IS NULL)
      AND ($8::text IS NULL OR t.assignee_id::text=$8)
    ORDER BY t.id DESC`;
  return {filter, where, values: [...Object.values(filter),assignee]};
}

export async function showQueue(user, params) {
  const revision = await queueRevision();
  const {filter,where,values} = ticketFilter(user,params);
  const result = await db.query(`SELECT ${ticketFields} ${ticketSource} ${where}`,values);
  return queuePage(user,result.rows,filter,revision,await catalogs());
}

export async function ticketWorkflow({id, user, post, form, send, redirect}) {
  const tech = user.role === 'technician';
  const admin = user.role === 'admin';
  const staff = tech || admin;
  const lists = await catalogs();
  async function show(code = 200, message = '') {
    const {rows} = await db.query(`SELECT ${ticketFields} ${ticketSource}
      WHERE t.id=$1 AND ($2 OR t.staff_id=$3)`, [id,staff,user.id]);
    if (!rows.length) return send(404,'Заявка не найдена');
    const notes = await db.query(`SELECT c.id,c.author_id,c.hidden_from_admin,c.body,c.internal,c.created_at,${staffLabel('author')} AS author FROM ticket_comments c
      JOIN staff author ON author.id=c.author_id WHERE c.ticket_id=$1 AND ($2 OR NOT c.internal)
        AND (NOT $3 OR NOT c.hidden_from_admin)
        AND NOT EXISTS (SELECT 1 FROM dismissed_notes d WHERE d.comment_id=c.id AND d.staff_id=$4)
      ORDER BY c.id`,[id,staff,admin,user.id]);
    const history = await db.query(`SELECT h.event_type,h.status,h.priority,h.recorded_at,
      ${staffLabel('actor')} AS actor, ${staffLabel('assignee')} AS assignee FROM ticket_history h
      LEFT JOIN staff actor ON actor.id=h.actor_id LEFT JOIN staff assignee ON assignee.id=h.assignee_id
      WHERE h.ticket_id=$1 ORDER BY h.id`,[id]);
    return send(code,detailPage(user,rows[0],notes.rows,staff ? await technicians(rows[0].assignee_id) : [],message,lists,history.rows));
  }
  if (!post) return show();
  if (user.state !== 'active') return show(403,'Профиль заморожен. Заявка доступна для просмотра.');
  if (['visibility','dismiss'].includes(form.action)) {
    if (!staff || !/^[1-9]\d{0,18}$/.test(form.entry||'')) return send(403,'Недостаточно прав');
    const eligible = `SELECT c.id FROM ticket_comments c JOIN tickets t ON t.id=c.ticket_id
      JOIN staff viewer ON viewer.id=$3 AND viewer.state='active'
      WHERE c.ticket_id=$1 AND c.id::text=$2 AND
        ((viewer.role='technician' AND (c.author_id=viewer.id OR t.assignee_id=viewer.id))
          OR (viewer.role='admin' AND NOT c.hidden_from_admin AND $4))
        AND c.internal FOR SHARE OF viewer,t`;
    const dismiss=form.action==='dismiss';
    const args=[id,form.entry,user.id,dismiss];
    if (dismiss) {
      const result=await db.query(`WITH eligible AS (${eligible}), saved AS (
        INSERT INTO dismissed_notes SELECT id,$3 FROM eligible ON CONFLICT DO NOTHING)
        SELECT id FROM eligible`,args);
      if (!result.rowCount) return send(403,'Заметка недоступна');
    } else {
      const result=await db.query(`UPDATE ticket_comments SET hidden_from_admin=$5 WHERE id IN (${eligible})`,
        [...args,form.hidden==='on']);
      if (!result.rowCount) return send(403,'Сообщение недоступно');
    }
    return redirect('/tickets/'+id);
  }
  if (admin && form.action !== 'assign') return send(403,'Недостаточно прав');
  if (form.action === 'claim') {
    if (!tech) return send(403,'Недостаточно прав');
    // В одной команде фиксируем автора истории и проверяем, свободна ли актуальная версия.
    const result = await db.query(`WITH actor AS MATERIALIZED (
      SELECT set_config('prioritet.actor_id',$2::text,true) FROM staff WHERE id=$2::text::integer AND state='active' FOR SHARE
    ) UPDATE tickets SET assignee_id=$2::text::integer, status='В работе', version=version+1
      FROM actor WHERE tickets.id=$1 AND version::text=$3 AND assignee_id IS NULL AND status='Новая'`,
      [id,String(user.id),form.version]);
    if (!result.rowCount) return show(409,'Заявка уже изменилась. Проверьте статус и исполнителя.');
    return redirect('/tickets/'+id);
  }
  const comment=(form.comment || '').trim();
  const internal=(form.internal || '').trim();
  if (!staff && ['internal','status','assignee','priority'].some(k=>Object.hasOwn(form,k))) return send(403,'Недостаточно прав');
  if (comment.length>4000 || internal.length>4000 || (!staff && !comment)) return show(422,'Проверьте текст сообщения.');
  if (tech && (!lists.statuses.includes(form.status) || !lists.priorities.includes(form.priority))) return show(422,'Выберите статус и приоритет из списка.');
  const assignee = form.assignee || null;
  if (assignee && !/^[1-9]\d{0,8}$/.test(assignee)) return show(422,'Проверьте исполнителя.');
  const client=await db.connect();
  let conflict=false;
  try {
    await client.query('BEGIN');
    const locked = await client.query("SELECT id,state,role FROM staff WHERE id IN ($1,$2) ORDER BY id FOR SHARE",[user.id,assignee]);
    if (!locked.rows.some(s => s.id===user.id && s.state==='active')) {
      await client.query('ROLLBACK'); return send(403,'Изменения недоступны для этого профиля.');
    }
    if (assignee && !locked.rows.some(s=>String(s.id)===assignee && s.role==='technician' && s.state==='active')) {
      await client.query('ROLLBACK'); return send(422,'Выберите активного исполнителя.');
    }
    const record = (await client.query('SELECT version FROM tickets WHERE id=$1 AND ($2 OR staff_id=$3) FOR UPDATE',[id,staff,user.id])).rows[0];
    if (!record) { await client.query('ROLLBACK'); return send(404,'Заявка не найдена'); }
    conflict = String(record.version)!==form.version;
    if (!conflict) {
      if (staff) {
        await client.query("SELECT set_config('prioritet.actor_id',$1,true)",[String(user.id)]);
        if (admin) {
          await client.query(`UPDATE tickets SET assignee_id=$2, status=CASE WHEN status='Новая' AND $2::integer IS NOT NULL THEN 'В работе' ELSE status END WHERE id=$1`,[id,assignee]);
        } else await client.query('UPDATE tickets SET status=$2, priority=$3, assignee_id=$4 WHERE id=$1',[id,form.status,form.priority,assignee]);
      }
      for (const [body,hidden] of admin ? [] : [[comment,false],[internal,true]]) {
        if (body) await client.query('INSERT INTO ticket_comments(ticket_id,author_id,body,internal,hidden_from_admin) VALUES($1,$2,$3,$4,$5)',[id,user.id,body,hidden,tech && hidden && form.hide_internal==='on']);
      }
      await client.query('UPDATE tickets SET version=version+1 WHERE id=$1',[id]);
    }
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {client.release();}
  if (conflict) return show(409,'Заявка уже изменилась. Сверьте новые данные и повторите отправку.');
  return redirect('/tickets/'+id);
}
