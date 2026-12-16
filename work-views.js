import { esc, layout } from './views.js';

const date = value => new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'}).format(value);
function select(label,name,choices,current,empty) {
  const options = choices.map(choice => {
    const [value,text] = Array.isArray(choice) ? choice : [choice,choice];
    return `<option value="${esc(value)}"${String(value)===String(current) ? ' selected' : ''}>${esc(text)}</option>`;
  });
  return `<label>${label}<select name="${name}">${empty ? `<option value="">${empty}</option>` : ''}${options.join('')}</select></label>`;
}

function claimButton(ticket) {
  if (ticket.status !== 'Новая' || ticket.assignee_id != null) return '';
  return `<form class="claim" method="post" action="/tickets/${ticket.id}">
    <input type="hidden" name="version" value="${ticket.version}">
    <button name="action" value="claim">Принять в работу</button></form>`;
}

export function filterForm(f,{categories,priorities,statuses},team) {
  const target = team ? '/#tickets' : '/';
  const scopes = team ? team.map(person=>[person.id,person.label]) : [['mine','Назначены мне']];
  scopes.push(['free','Без исполнителя']);
  return `<form class="card fields" method="get" action="${target}">
    <label>Поиск по заявкам<input type="search" name="q" value="${esc(f.q)}" placeholder="Номер, тема или описание"></label>
    <div class="filter-grid">${select('Назначение','scope',scopes,f.scope,'Все заявки')}
    ${select('Статус','status',statuses,f.status,'Все статусы')}
    ${select('Приоритет','priority',priorities,f.priority,'Все приоритеты')}
    ${select('Категория','category',categories,f.category,'Все категории')}
    <label>Кабинет или место<input name="place" value="${esc(f.place)}"></label>
    <label>Автор заявки<input name="author" value="${esc(f.author)}"></label></div>
    <div class="filter-actions"><button>Применить</button> <a href="${target}">Сбросить</a></div></form>`;
}

export function queuePage(user,rows,f,revision,lists) {
  const {priorities} = lists;
  const cards = rows.map(t => {
    const overdue = !['Решена','Отклонена'].includes(t.status) && Date.now()-t.created_at.getTime()>=86400000;
    const level = priorities.indexOf(t.priority);
    return `<article class="ticket"><small>№ ${t.id} · ${date(t.created_at)} · ${esc(t.location)}</small>
    <h2><a href="/tickets/${t.id}">${esc(t.subject)}</a></h2>
    <div class="badges"><span class="status" data-status="${esc(t.status)}">${esc(t.status)}</span><span class="priority level-${level}">${esc(t.priority)} приоритет</span>
    ${overdue ? '<strong class="late">Открыта больше суток</strong>' : ''}</div>
    <p>${esc(t.author)} · ${esc(t.assignee || 'Исполнитель не назначен')}</p>${user.state==='frozen' ? '' : claimButton(t)}</article>`;
  }).join('');
  return layout('Очередь заявок',`<p class="overline">Кабинет системного администратора</p><h1>Очередь заявок</h1>${user.state==='frozen' ? '<p class="notice">Профиль заморожен. Доступен только просмотр заявок.</p>' : ''}
    ${filterForm(f,lists)}
    <p id="queue-update" class="notice" role="status" data-revision="${esc(revision)}" hidden>Очередь изменилась. <a href="">Обновить список</a></p>
    <script src="/queue.js" data-state="${esc(user.state)}" defer></script>
    ${cards || '<p class="empty">Заявок по выбранным условиям пока нет.</p>'}`,user);
}

function historyList(history) {
  return history.map((entry,index) => {
    const previous = history[index-1];
    const changes = [];
    if (!previous || previous.status !== entry.status) changes.push('Статус: '+entry.status);
    if (!previous || previous.priority !== entry.priority) changes.push('Приоритет: '+entry.priority);
    if (!previous || previous.assignee !== entry.assignee) changes.push('Исполнитель: '+(entry.assignee || 'не назначен'));
    const title = {baseline:'Состояние при обновлении базы',created:'Заявка создана',changed:'Изменение заявки'}[entry.event_type];
    return `<li><strong>${title}</strong><small>${date(entry.recorded_at)}${entry.actor ? ' · '+esc(entry.actor) : ''}</small>
      <p>${changes.map(esc).join(' · ')}</p></li>`;
  }).reverse().join('');
}

export function detailPage(user,t,comments,team,message,{statuses,priorities},history) {
  const tech=user.role==='technician';
  const admin=user.role==='admin';
  const readOnly=user.state==='frozen' || admin;
  const assigneeSelect=select('Исполнитель','assignee',team.map(s=>[s.id,s.label + (s.state!=='active' ? ' (недоступен)' : s.id===user.id ? ' (я)' : '')]),t.assignee_id,'Не назначен');
  const hideBox=(name,checked=false)=>`<label class="hide-comment"><input type="checkbox" name="${name}" ${checked?'checked':''}> Скрыть от главного администратора</label>`;
  function noteActions(note) {
    if (!note.internal) return '';
    const canManage=tech && !readOnly && (note.author_id===user.id || t.assignee_id===user.id);
    const entry=`<input type="hidden" name="entry" value="${note.id}">`;
    const visibility=canManage?`<form method="post">${entry}${hideBox('hidden',note.hidden_from_admin)}<button name="action" value="visibility">Сохранить</button></form>`:'';
    const dismiss=canManage || admin?`<form method="post">${entry}<button name="action" value="dismiss">Убрать у себя</button></form>`:'';
    return visibility || dismiss ? `<div class="note-actions">${visibility}${dismiss}</div>`:'';
  }
  const notes=comments.map(n => {
    const reply = !n.internal && n.author_id !== t.staff_id;
    const style = n.internal ? 'note-internal' : reply ? 'note-support' : 'note-public';
    const label = n.internal ? 'Внутренняя заметка' : reply ? 'ИТ-служба' : 'Преподаватель';
    return `<li class="${style}"><strong>${esc(n.author)}</strong> · ${date(n.created_at)}
      <b class="note-label">${label}</b><p>${esc(n.body)}</p>${noteActions(n)}</li>`;
  }).join('');
  const controls = tech ? `<div class="pair">${select('Статус','status',statuses,t.status)}
    ${select('Приоритет','priority',priorities,t.priority)}</div>
    ${assigneeSelect}` : '';
  return layout('Заявка № '+t.id,`<a href="/">${admin ? 'Обзор заявок' : tech ? 'Очередь заявок' : 'Мои заявки'}</a>
    <p class="overline">Заявка № ${t.id} · ${esc(t.status)}</p><h1 class="subject">${esc(t.subject)}</h1>
    ${tech && !readOnly ? claimButton(t) : ''}
    ${user.state==='frozen' ? '<p class="notice">Профиль заморожен. Доступен только просмотр заявок.</p>' : ''}
    ${admin ? `<form class="card fields" method="post" action="/tickets/${t.id}">
      <input type="hidden" name="version" value="${t.version}">${assigneeSelect}
      <div><button name="action" value="assign">Сохранить назначение</button></div></form>` : ''}
    ${message ? `<p role="alert" class="error">${esc(message)}</p>` : ''}
    <section class="card facts"><h2>Об обращении</h2><dl><dt>Автор</dt><dd>${esc(t.author)}</dd><dt>Создана</dt><dd>${date(t.created_at)}</dd>
    <dt>Категория и приоритет</dt><dd>${esc(t.category)} · ${esc(t.priority)}</dd>
    <dt>Местоположение</dt><dd>${esc(t.department)} · ${esc(t.location)}</dd>
    <dt>Исполнитель</dt><dd>${esc(t.assignee || 'Не назначен')}</dd><dt>Описание</dt><dd>${esc(t.description)}</dd></dl></section>
    <details class="card timeline"><summary>История заявки <span>${history.length}</span></summary><ol>${historyList(history)}</ol></details>
    <section class="card conversation"><h2>Переписка</h2>${notes ? `<ol>${notes}</ol>` : '<p>Сообщений пока нет.</p>'}
    ${readOnly ? '' : `<form method="post" action="/tickets/${t.id}" class="fields">
    <input type="hidden" name="version" value="${t.version}">${controls}
    <label>${tech ? 'Ответ педагогу' : 'Сообщение исполнителю'}<textarea rows="3" name="comment" maxlength="4000" ${tech ? '' : 'required'}></textarea></label>
    ${tech ? '<label>Внутренняя заметка для ИТ-службы<textarea rows="2" name="internal" maxlength="4000"></textarea></label>'+hideBox('hide_internal') : ''}
    <div><button>${tech ? 'Сохранить изменения' : 'Отправить сообщение'}</button></div></form>`}</section>
    ${!admin ? `<script src="/queue.js" data-state="${esc(user.state)}" defer></script>` : ''}`,user);
}
