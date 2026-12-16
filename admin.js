import { filterForm } from './work-views.js';
import { ticketFilter } from './workflow.js';
import { staffLabel, db, catalogs } from './db.js';
import { esc, layout } from './views.js';

function ticketList(rows) {
  return rows.map(t => `<article class="ticket"><small>№ ${t.id} · ${esc(t.category)} · ${esc(t.location)}</small>
    <h2><a href="/tickets/${t.id}">${esc(t.subject)}</a></h2><div class="badges"><span class="status">${esc(t.status)}</span><span>${esc(t.priority)} приоритет</span></div>
    <p>${t.first_handler ? `Первый исполнитель: ${esc(t.first_handler)}<br>` : ''}Отправил(а): ${esc(t.author)}<br>Исполнитель: ${esc(t.assignee || 'Не назначен')}</p></article>`).join('') || '<p>Заявок пока нет.</p>';
}

const ticketQuery = `SELECT t.*, ${staffLabel('author')} AS author, ${staffLabel('assignee')} AS assignee,
  (SELECT ${staffLabel('first_staff')} FROM ticket_history h JOIN staff first_staff ON first_staff.id=h.assignee_id
    WHERE h.ticket_id=t.id ORDER BY h.id LIMIT 1) AS first_handler
  FROM tickets t JOIN staff author ON author.id=t.staff_id LEFT JOIN staff assignee ON assignee.id=t.assignee_id`;

function statsList(rows) {
  const items = rows.map(row => `<dt>${esc(row.name)}</dt><dd>${row.total}</dd>`).join('');
  return `<dl>${items}</dl>`;
}

function membersList(rows,empty) {
  const profiles = rows.map(s => `<li><a href="/team/${s.id}">${esc(s.label)}</a> · ${s.state==='frozen' ? 'Заморожен' : 'Активен'}</li>`).join('');
  return profiles ? `<ul>${profiles}</ul>` : `<p>${empty}</p>`;
}

export async function adminHome(user,params) {
  const {filter,where,values} = ticketFilter(user,params);
  const active = Object.values(filter).some(Boolean);
  const [stats, priorities, team, tickets, lists] = await Promise.all([
    db.query('SELECT s.name, count(t.id) AS total FROM statuses s LEFT JOIN tickets t ON t.status=s.name GROUP BY s.name,s.sort_order ORDER BY s.sort_order,s.name'),
    db.query('SELECT p.name, count(t.id) AS total FROM priorities p LEFT JOIN tickets t ON t.priority=p.name GROUP BY p.name,p.sort_order ORDER BY p.sort_order DESC,p.name'),
    db.query(`SELECT id,role,${staffLabel('staff')} AS label,state FROM staff WHERE role IN ('technician','teacher') AND state<>'deleted' ORDER BY login`),
    db.query(ticketQuery+' '+where,values),
    catalogs()
  ]);
  const technicians = team.rows.filter(s => s.role==='technician');
  const teachers = team.rows.filter(s => s.role==='teacher');
  return layout('Обзор заявок', `<p class="overline">Кабинет главного администратора</p><h1>Обзор заявок</h1>
    <div class="pair">
      <section class="card facts overview-card">
        <h2><select aria-label="Группировка заявок">
          <option>По статусам</option><option>По приоритетам</option>
        </select></h2>
        <div>${statsList(stats.rows)}</div>
        <div>${statsList(priorities.rows)}</div>
      </section>
      <section class="card overview-card">
        <h2><select aria-label="Роль сотрудников">
          <option>Системные администраторы</option><option>Преподаватели</option>
        </select></h2>
        <div>${membersList(technicians,'Пока нет системных администраторов.')}</div>
        <div>${membersList(teachers,'Пока нет преподавателей.')}</div>
      </section>
    </div>
    <section class="conversation" id="tickets">
      <h2>${active ? 'Найдено заявок: '+tickets.rowCount : 'Все заявки'}</h2>
      <details class="admin-filter" ${active?'open':''}>
        <summary><span>Показать фильтр</span><span>Скрыть фильтр</span></summary>
        ${filterForm(filter,lists,technicians)}
      </details>
      ${active && !tickets.rowCount ? '<p class="empty">По выбранным условиям заявок нет.</p>' : ticketList(tickets.rows)}
    </section>`,user);
}

export async function teamProfile({id,user,post,form,send,redirect}) {
  const member = (await db.query(`SELECT id,role,${staffLabel('staff')} AS label,state FROM staff WHERE id=$1 AND role IN ('technician','teacher') AND state<>'deleted'`,[id])).rows[0];
  if (!member) return send(404,'Профиль не найден');
  const teacher=member.role==='teacher';
  const url='/team/'+id;
  if (!post) {
    const tickets=await db.query(ticketQuery+` WHERE t.${teacher?'staff_id':'assignee_id'}=$1 ORDER BY t.id DESC`,[id]);
    const frozen=member.state==='frozen';
    return send(200,layout(teacher?'Профиль преподавателя':'Профиль системного администратора',`<a href="/">Обзор заявок</a>
      <p class="overline">${teacher?'Преподаватель':'Системный администратор'}</p><h1 class="subject">${esc(member.label)}</h1>
      <section class="card"><h2>${frozen ? 'Профиль заморожен' : 'Профиль активен'}</h2>
      <form method="post" action="${url}"><button name="action" value="${frozen ? 'unfreeze' : 'freeze'}">${frozen ? 'Разморозить профиль' : 'Заморозить профиль'}</button></form>
      <details class="timeline"><summary>Удалить профиль</summary><p>${teacher?'Преподаватель потеряет доступ. Его заявки сохранятся у текущих исполнителей.':'Сотрудник потеряет доступ. Его открытые заявки вернутся в очередь.'} Переписка и история сохранятся.</p>
      <form method="post" action="${url}"><button name="action" value="delete">Подтвердить удаление профиля</button></form></details></section>
      <section class="conversation"><h2>${teacher?'Поданные заявки':'Назначенные заявки'}</h2>${ticketList(tickets.rows)}</section>`,user));
  }
  const states = {freeze:'frozen',unfreeze:'active',delete:'deleted'};
  if (!Object.hasOwn(states,form.action)) return send(422,'Неизвестное действие');
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    const update=await client.query("UPDATE staff SET state=$2 WHERE id=$1 AND role IN ('technician','teacher') AND state<>'deleted'",[id,states[form.action]]);
    if (!update.rowCount) { await client.query('ROLLBACK'); return send(404,'Профиль не найден'); }
    if (form.action==='delete') {
      await client.query('DELETE FROM sessions WHERE staff_id=$1',[id]);
      if (!teacher) {
        await client.query("SELECT set_config('prioritet.actor_id',$1,true)",[String(user.id)]);
        await client.query("UPDATE tickets SET assignee_id=NULL,status='Новая',version=version+1 WHERE assignee_id=$1 AND status NOT IN ('Решена','Отклонена')",[id]);
      }
    }
    await client.query('COMMIT');
  } catch(error) { await client.query('ROLLBACK'); throw error; }
  finally {client.release();}
  return redirect(form.action==='delete' ? '/' : url);
}
