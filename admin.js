import { ticketAuthorLabel, db } from './db.js';
import { esc, layout } from './views.js';

function ticketList(rows) {
  return rows.map(t => `<article class="ticket"><small>№ ${t.id} · ${esc(t.category)} · ${esc(t.location)}</small>
    <h2><a href="/tickets/${t.id}">${esc(t.subject)}</a></h2><div class="badges"><span class="status">${esc(t.status)}</span><span>${esc(t.priority)} приоритет</span></div>
    <p>${t.first_handler ? `Первый исполнитель: ${esc(t.first_handler)}<br>` : ''}Отправил(а): ${esc(t.author)}<br>Исполнитель: ${esc(t.assignee || 'Не назначен')}</p></article>`).join('') || '<p>Заявок пока нет.</p>';
}

const ticketQuery = `SELECT t.*, ${ticketAuthorLabel} AS author, assignee.login AS assignee,
  (SELECT first_staff.login FROM ticket_history h JOIN staff first_staff ON first_staff.id=h.assignee_id
    WHERE h.ticket_id=t.id ORDER BY h.id LIMIT 1) AS first_handler
  FROM tickets t JOIN staff author ON author.id=t.staff_id LEFT JOIN staff assignee ON assignee.id=t.assignee_id`;

export async function adminHome(user) {
  const [stats, team, tickets] = await Promise.all([
    db.query('SELECT s.name, count(t.id) AS total FROM statuses s LEFT JOIN tickets t ON t.status=s.name GROUP BY s.name,s.sort_order ORDER BY s.sort_order,s.name'),
    db.query("SELECT id,login,state FROM staff WHERE role='technician' AND state<>'deleted' ORDER BY login"),
    db.query(ticketQuery+' ORDER BY t.id DESC')
  ]);
  const items = stats.rows.map(row => `<dt>${esc(row.name)}</dt><dd>${row.total}</dd>`).join('');
  const profiles = team.rows.map(s => `<li><a href="/team/${s.id}">${esc(s.login)}</a> · ${s.state==='frozen' ? 'Заморожен' : 'Активен'}</li>`).join('');
  return layout('Обзор заявок', `<p class="overline">Кабинет главного администратора</p><h1>Обзор заявок</h1>
    <div class="pair"><section class="card facts"><h2>По статусам</h2><dl>${items}</dl></section>
    <section class="card"><h2>Системные администраторы</h2>${profiles ? '<ul>'+profiles+'</ul>' : '<p>Пока нет сотрудников.</p>'}</section></div>
    <section class="conversation"><h2>Все заявки</h2>${ticketList(tickets.rows)}</section>`,user);
}

export async function teamProfile({id,user,post,form,send,redirect}) {
  const member = (await db.query("SELECT id,login,state FROM staff WHERE id=$1 AND role='technician' AND state<>'deleted'",[id])).rows[0];
  if (!member) return send(404,'Профиль не найден');
  const url='/team/'+id;
  if (!post) {
    const tickets=await db.query(ticketQuery+' WHERE t.assignee_id=$1 ORDER BY t.id DESC',[id]);
    const frozen=member.state==='frozen';
    return send(200,layout('Профиль системного администратора',`<a href="/">Обзор заявок</a>
      <p class="overline">Системный администратор</p><h1 class="subject">${esc(member.login)}</h1>
      <section class="card"><h2>${frozen ? 'Профиль заморожен' : 'Профиль активен'}</h2>
      <form method="post" action="${url}"><button name="action" value="${frozen ? 'unfreeze' : 'freeze'}">${frozen ? 'Разморозить профиль' : 'Заморозить профиль'}</button></form>
      <details class="timeline"><summary>Удалить профиль</summary><p>Сотрудник потеряет доступ. Его открытые заявки вернутся в очередь. Переписка и история сохранятся.</p>
      <form method="post" action="${url}"><button name="action" value="delete">Подтвердить удаление профиля</button></form></details></section>
      <section class="conversation"><h2>Назначенные заявки</h2>${ticketList(tickets.rows)}</section>`,user));
  }
  const states = {freeze:'frozen',unfreeze:'active',delete:'deleted'};
  if (!Object.hasOwn(states,form.action)) return send(422,'Неизвестное действие');
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    const update=await client.query("UPDATE staff SET state=$2 WHERE id=$1 AND role='technician' AND state<>'deleted'",[id,states[form.action]]);
    if (!update.rowCount) { await client.query('ROLLBACK'); return send(404,'Профиль не найден'); }
    if (form.action==='delete') {
      await client.query('DELETE FROM sessions WHERE staff_id=$1',[id]);
      await client.query("SELECT set_config('prioritet.actor_id',$1,true)",[String(user.id)]);
      await client.query("UPDATE tickets SET assignee_id=NULL,status='Новая',version=version+1 WHERE assignee_id=$1 AND status NOT IN ('Решена','Отклонена')",[id]);
    }
    await client.query('COMMIT');
  } catch(error) { await client.query('ROLLBACK'); throw error; }
  finally {client.release();}
  return redirect(form.action==='delete' ? '/' : url);
}
