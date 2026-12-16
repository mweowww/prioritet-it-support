import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const escapes = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);
const errorText = message => message ? `<p class="error" role="alert">${esc(message)}</p>` : '';
const page = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
export function avatar(user) {
  return user.has_photo ? '<img src="/account/photo" alt="">' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 8a2 2 0 0 1 2-2h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><circle cx="12" cy="13" r="4"/></svg>';
}
export function layout(title, content, user) {
  const incomplete=user && (!user.first_name || !user.last_name || !user.notification_email || !user.login);
  const hint=incomplete?'Личный кабинет — заполните обязательные поля':'Личный кабинет';
  const account = user ? `<form class="account" method="post" action="/logout"><a class="profile-avatar nav-avatar" href="/account" title="${hint}" aria-label="${hint}">${avatar(user)}${incomplete?'<b class="profile-alert" aria-hidden="true">!</b>':''}</a><span>${esc(user.first_name && user.last_name ? user.first_name+' '+user.last_name : user.login)}</span><button class="quiet">Выйти</button></form>` : '';
  const motion = '<button type="button" class="motion" role="switch" aria-checked="true">Движение<span aria-hidden="true"></span></button>';
  const slots = { title: esc(title), content, account: account || (content.includes('class="ribbons"') ? motion : '') };
  return page.replace(/{{(title|account|content)}}/g, (_, name) => slots[name]);
}

export const roles = {teacher: 'Преподаватель', technician: 'Системный администратор', admin: 'Главный администратор'};
const usernameField = `<label>Логин<input name="login" required minlength="3" maxlength="32" autocomplete="username" placeholder="petrpetrov48"></label>
  <small>От 3 до 32 символов. Начните с латинской буквы. Можно добавлять цифры, точку, дефис и подчёркивание.</small>`;
const emailField = '<label>Электронная почта<input type="email" name="email" autocomplete="email" placeholder="petrpetrov48@example.com" maxlength="254" required></label>';
const identifier = '<label>Почта или логин<input name="login" autocomplete="username" maxlength="254" required></label>';
const passwordField = '<label>Новый пароль<input name="password" type="password" minlength="10" maxlength="128" autocomplete="new-password" placeholder="Придумайте пароль" required></label>';

export function accessPage(purpose, role, message='', challenge='') {
  const title = {register:'Подтверждение почты',login:'Вход по коду',reset:'Восстановление пароля'}[purpose];
  let body = emailField + '<button>Получить код</button>';
  if (challenge) {
    body = `<input type="hidden" name="challenge" value="${esc(challenge)}">
      <p>Введите 8 цифр из письма. Код действует 15 минут. Если письмо не пришло, проверьте папку «Спам», должность и ${purpose==='login'?'логин или почту':'адрес электронной почты'}.</p>
      <label>Код из письма<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required></label>
      ${purpose==='reset'?passwordField+'<label>Повторите пароль<input name="repeat" type="password" autocomplete="new-password" required></label>':''}
      <button>${purpose==='reset'?'Сохранить пароль':'Подтвердить'}</button>`;
  }
  const back={register:'/register?role='+role,login:'/?method=code&role='+role,reset:'/reset-password?role='+role}[purpose];
  return layout(title,`<section class="card access"><h1>${title}</h1>${errorText(message)}
    <form class="fields" method="post" action="/${purpose==='reset'?'reset-password':purpose}">
      <input type="hidden" name="role" value="${role}">${body}</form>
    ${challenge? `<a class="switch" href="${back}">Начать заново</a>`:''}
    <a class="switch" href="/?role=${role}">Вернуться ко входу</a></section>`);
}

export function authPage(register, message='', role='teacher', method='password', localTest=false) {
  const restricted=register && !localTest;
  const blocked=restricted && role!=='teacher';
  const byCode=method==='code';
  const choices=Object.entries(roles).map(([key,label])=>
    `<a data-role="${key}" href="${register?'/register':'/'}?role=${key}${register?'':'&amp;method='+method}" ${role===key?'aria-current="page"':''}>${label}</a>`).join('');
  const title=register?'Регистрация':'Вход в кабинет';
  return layout(title,`<div class="auth"><div class="intro"><h1>Единая служба<br>ИТ-поддержки</h1><p>Войдите, чтобы подать заявку или продолжить работу с обращениями.</p><div class="ribbons" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div></div>
  <section class="card"><h2>${title}</h2><nav class="roles" aria-label="Выбор должности">${choices}</nav>${register?'':`
    <nav class="roles" aria-label="Способ входа"><a data-method="password" href="/?role=${role}" ${byCode?'':'aria-current="page"'}>По паролю</a>
    <a data-method="code" href="/?role=${role}&amp;method=code" ${byCode?'aria-current="page"':''}>По коду из письма</a></nav>`}${errorText(message)}
  ${restricted?`<p data-staff-info ${blocked?'':'hidden'}>Для регистрации обратитесь в ИТ-службу центра.</p>`:''}
  <form class="fields" ${blocked?'hidden':''} method="post" action="${register?'/register':'/login'}">
    <input type="hidden" name="role" value="${role}">
    ${register?`<label>Имя<input name="first_name" autocomplete="given-name" placeholder="Пётр" required maxlength="80"></label>
    <label>Фамилия<input name="last_name" autocomplete="family-name" placeholder="Петров" required maxlength="80"></label>${usernameField}${emailField}${passwordField}<small>Не менее 10 символов.</small>`:identifier}
    ${register?'':`<label ${byCode?'hidden':''}>Пароль<input name="password" type="password" autocomplete="current-password" maxlength="128" required ${byCode?'disabled':''}></label>`}
    <button name="method" value="${method}">${register||byCode?'Получить код':'Войти'}</button></form>
    ${register?'':`<a class="switch" href="/reset-password?role=${role}">Забыли пароль?</a>`}
    <a class="switch" href="${register?'/':'/register'}?role=${role}">${register?'Уже есть аккаунт? Войти':'Нет аккаунта? Зарегистрироваться'}</a></section></div>
    <script src="/login.js" defer></script>`);
}

export function dashboard(user, tickets, created) {
  const cards = tickets.map(t => `<details class="ticket"><summary><span><small>№ ${t.id} · ${esc(t.category)}</small><strong>${esc(t.subject)}</strong></span><span class="status" data-status="${esc(t.status)}">${esc(t.status)}</span></summary><dl>
    <dt>Приоритет</dt><dd>${esc(t.priority)}</dd><dt>Подразделение</dt><dd>${esc(t.department)}</dd>
    <dt>Место</dt><dd>${esc(t.location)}</dd><dt>Описание</dt><dd>${esc(t.description)}</dd></dl><a href="/tickets/${t.id}">Открыть переписку</a></details>`).join('');
  return layout('Мои заявки', `<p class="overline">Кабинет педагога</p><div class="row"><h1>Мои заявки</h1>${user.state==='frozen' ? '<p class="notice">Профиль заморожен. Доступен только просмотр заявок.</p>' : '<a class="button" href="/tickets/new">Подать заявку</a>'}</div>
    ${created && tickets.some(t => String(t.id) === created) ? `<p role="status" class="notice">Заявка № ${esc(created)} зарегистрирована.</p>` : ''}
    ${cards || '<section class="empty"><h2>Вы ещё не подавали заявок</h2><p>Когда вы отправите первое обращение, здесь появятся его номер и статус.</p></section>'}
    <script src="/queue.js" data-state="${esc(user.state)}" defer></script>`,user);
}

export function ticketPage(user, {categories, priorities, locations, departments}, values = {}, message = '') {
  const options = (choices, selected) => choices.map(c => `<option${c === selected ? ' selected' : ''}>${esc(c)}</option>`).join('');
  return layout('Новая заявка', `<a href="/">Мои заявки</a><h1>Новая заявка</h1><form class="fields card ticketform" method="post" action="/tickets">
  ${errorText(message)}<input type="hidden" name="form_id" value="${esc(values.form_id || randomUUID())}">
  <label>Тема<input name="subject" maxlength="150" required placeholder="Например, не включается проектор" value="${esc(values.subject)}"></label>
  <div class="pair"><label>Категория<select name="category" required><option value="">Выберите категорию</option>${options(categories,values.category)}</select></label>
  <label>Приоритет<select name="priority">${options(priorities, values.priority || 'Средний')}</select></label></div>
  <div class="pair"><label>Подразделение<input name="department" list="departments" required maxlength="100" value="${esc(values.department)}"></label><datalist id="departments">${options(departments)}</datalist>
  <label>Кабинет или место<input name="location" list="places" required maxlength="100" placeholder="Например, кабинет 305" value="${esc(values.location)}"></label><datalist id="places">${options(locations)}</datalist></div>
  <label>Описание проблемы<textarea required name="description" maxlength="4000" rows="5" placeholder="Что произошло и как это мешает работе?">${esc(values.description)}</textarea></label>
  <div><button>Отправить заявку</button></div></form>
    <script src="/queue.js" data-state="${esc(user.state)}" defer></script>`,user);
}
