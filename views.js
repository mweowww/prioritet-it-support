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
  const hint=incomplete?'Личный кабинет — заполните обязательные поля или подтвердите почту':'Личный кабинет';
  const account = user ? `<form class="account" method="post" action="/logout"><a class="profile-avatar nav-avatar" href="/account" title="${hint}" aria-label="${hint}">${avatar(user)}${incomplete?'<b class="profile-alert" aria-hidden="true">!</b>':''}</a><span>${esc(user.first_name && user.last_name ? user.first_name+' '+user.last_name : user.login)}</span><button class="quiet">Выйти</button></form>` : '';
  const motion = '<button type="button" class="motion" role="switch" aria-checked="true">Движение<span aria-hidden="true"></span></button>';
  const slots = { title: esc(title), content, account: account || (content.includes('class="ribbons"') ? motion : '') };
  return page.replace(/{{(title|account|content)}}/g, (_, name) => slots[name]);
}

export function emailPage(user,message='') {
  const suggested=user.pending_email || user.notification_email || (user.login.includes('@') ? user.login : '');
  return layout('Почтовые уведомления',`<a href="/">В кабинет</a><h1>Почтовые уведомления</h1>
    <section class="card fields"><h2>${user.notification_email ? 'Изменить почту' : 'Привязать почту'}</h2>
    ${user.notification_email ? `<p>Уведомления приходят на ${esc(user.notification_email)}.</p>` : ''}
    ${message ? `<p class="notice" role="status">${esc(message)}</p>` : ''}
    <form class="fields" method="post"><label>Электронная почта<input type="email" name="email" required autocomplete="email" maxlength="254" value="${esc(suggested)}"></label>
    <div><button>Отправить код</button></div></form>
    ${user.awaiting_code ? `<form class="fields" method="post"><label>Код из письма на ${esc(user.pending_email)}<input name="code" required maxlength="12" autocomplete="one-time-code"></label>
    <div><button name="action" value="confirm">Подтвердить почту</button></div></form>` : ''}</section>`,user);
}

export function resetPage(localTest, message='', step='login') {
  const request = !localTest && step==='login';
  const login = '<label>Введите свой логин<input name="login" maxlength="254" autocomplete="username" required></label><small>Почта name@example.ru или телефон +7 900 000-00-00 либо 8 900 000-00-00.</small>';
  const code = '<label>Код восстановления<input name="code" maxlength="64" autocomplete="one-time-code" required></label>';
  return layout('Восстановление пароля', `<section class="card recovery"><h1>Восстановление пароля</h1>
    ${errorText(message)}
    ${!localTest && step==='code' ? '<p>Если для этого логина доступна почта, проверьте входящие и спам. Код из письма действует 15 минут.</p>' : ''}
    <form method="post" class="fields">
    ${localTest || request ? login : code}
    ${request ? '<button name="action" value="request">Получить код</button>' : `
      <label>Новый пароль<input name="password" type="password" minlength="10" maxlength="128" autocomplete="new-password" required></label>
      <label>Повторите новый пароль<input type="password" name="repeat" autocomplete="new-password" minlength="10" maxlength="128" required></label>
      <button>Сохранить пароль</button>`}
    </form>
    ${request ? '<details><summary>Не помню логин</summary><p>Проверьте адрес или номер, с которым регистрировались. Если найти логин не удалось, обратитесь в ИТ-службу центра.</p></details>' : ''}
    ${localTest ? '' : '<p>Если вы входили по телефону, код придёт на привязанную почту. Без неё получите код в ИТ-службе после проверки личности. После входа привяжите почту в профиле.</p>'}
    ${request ? '<a class="switch" href="/reset-password?step=code">У меня уже есть код</a>' : localTest ? '' : '<a class="switch" href="/reset-password">Проверить логин или запросить код повторно</a>'}
    <a class="switch" href="/">Вернуться ко входу</a></section>`);
}

export const roles = {teacher: 'Преподаватель', technician: 'Системный администратор', admin: 'Главный администратор'};

export function authPage(register, message = '', login = '', role = 'teacher', method = 'email') {
  const choices = Object.entries(roles).map(([key, label]) =>
    `<a href="/?role=${key}" ${role === key ? 'aria-current="page"' : ''}>${label}</a>`).join('');
  const titles = {teacher: 'Регистрация преподавателя', technician: 'Регистрация системного администратора', admin: 'Регистрация главного администратора'};
  const title = register ? titles[role] : 'Вход в кабинет';
  return layout(title, `<div class="auth"><div class="intro"><h1>Единая служба<br>ИТ-поддержки</h1><p>Войдите, чтобы подать заявку или продолжить работу с обращениями.</p><div class="ribbons" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div></div>
  <section class="card"><h2>${title}</h2>${register ? '' : `<nav class="roles" aria-label="Выбор должности">${choices}</nav>`}${errorText(message)}
  <form class="fields" method="post" action="${register ? '/register' : '/login'}">
  <input type="hidden" name="role" value="${esc(role)}">
  ${register ? `<nav class="roles" aria-label="Способ регистрации">${[['email','По почте'],['phone','По телефону']].map(([key,text]) =>
    `<a href="/register?role=${role}&amp;method=${key}" ${key===method ? 'aria-current="page"' : ''}>${text}</a>`).join('')}</nav>
    <label>Имя<input name="first_name" autocomplete="given-name" required maxlength="80"></label><label>Фамилия<input name="last_name" autocomplete="family-name" required maxlength="80"></label>
    <input type="hidden" name="method" value="${method==='phone' ? 'phone' : 'email'}">` : ''}
  <label>${register ? (method==='phone' ? 'Номер телефона с кодом страны' : 'Электронная почта') : 'Рабочая почта или телефон'}<input name="login" type="${register ? method==='phone' ? 'tel' : 'email' : 'text'}" autocomplete="${register ? method==='phone' ? 'tel' : 'email' : 'username'}" maxlength="254" required value="${esc(login)}"></label>
  <label>Пароль<input name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" ${register ? 'minlength="10"' : ''} maxlength="128" required></label>
  ${register ? '<small>Используйте не менее 10 символов.</small>' : ''}
  <button>${register ? 'Создать аккаунт' : 'Войти'}</button></form>
  ${register ? '' : '<a class="switch" href="/reset-password">Забыли пароль?</a>'}
  <a class="switch" href="${register ? '/' : '/register'}?role=${role}">${register ? 'Уже есть аккаунт? Войти' : 'Нет аккаунта? Зарегистрироваться'}</a></section></div>`);
}

export function dashboard(user, tickets, created) {
  const cards = tickets.map(t => `<details class="ticket"><summary><span><small>№ ${t.id} · ${esc(t.category)}</small><strong>${esc(t.subject)}</strong></span><span class="status" data-status="${esc(t.status)}">${esc(t.status)}</span></summary><dl>
    <dt>Приоритет</dt><dd>${esc(t.priority)}</dd><dt>Подразделение</dt><dd>${esc(t.department)}</dd>
    <dt>Место</dt><dd>${esc(t.location)}</dd><dt>Описание</dt><dd>${esc(t.description)}</dd></dl><a href="/tickets/${t.id}">Открыть переписку</a></details>`).join('');
  return layout('Мои заявки', `<p class="overline">Кабинет педагога</p><div class="row"><h1>Мои заявки</h1><a class="button" href="/tickets/new">Подать заявку</a></div>
    ${created && tickets.some(t => String(t.id) === created) ? `<p role="status" class="notice">Заявка № ${esc(created)} зарегистрирована.</p>` : ''}
    ${cards || '<section class="empty"><h2>Вы ещё не подавали заявок</h2><p>Когда вы отправите первое обращение, здесь появятся его номер и статус.</p></section>'}`,user);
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
  <div><button>Отправить заявку</button></div></form>`,user);
}
