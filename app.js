import { readFile } from 'node:fs/promises';
import { createHash, randomUUID, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db, initialize, catalogs, localDatabase } from './db.js';
import { authPage, resetPage, dashboard, ticketPage, roles, layout } from './views.js';

import { deliver, mailReady, wakeMailer } from './mail.js';
import { account } from './profile.js';
import { adminHome, teamProfile } from './admin.js';
import { showQueue, ticketWorkflow, queueRevision } from './workflow.js';

const configuredOrigin = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
export const publicOrigin = configuredOrigin ? new URL(configuredOrigin) : null;
if (publicOrigin && (publicOrigin.protocol !== 'https:' || publicOrigin.href !== publicOrigin.origin + '/')) {
  throw new Error('PUBLIC_ORIGIN должен содержать только HTTPS-адрес сайта.');
}
const sessionFlags = 'Path=/; HttpOnly; SameSite=Lax' + (publicOrigin ? '; Secure' : '');
const deriveKey = promisify(scrypt);
const css = await readFile(new URL('./public/style.css', import.meta.url));
const profileScript = await readFile(new URL('./public/profile.js', import.meta.url));
const queueScript = await readFile(new URL('./public/queue.js', import.meta.url));
const brandAssets = new Map();
for (const [name, type] of [
  ['prioritet.png', 'image/png'], ['wave.png', 'image/png'],
  ['intro.js', 'text/javascript; charset=utf-8'], ['theme.css', 'text/css; charset=utf-8']
]) {
  const content = await readFile(new URL('./docs/brand/' + name, import.meta.url));
  brandAssets.set('/brand/' + name, { content, type });
}
const digest = input => createHash('sha256').update(input).digest('hex');

function normalizeLogin(raw) {
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(raw) && raw.length <= 254) return raw.toLowerCase();
  const phone = raw.replace(/[\s()-]/g, '').replace(/^8(?=\d{10}$)/, '+7');
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : '';
}

async function fields(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65536) return null;
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
}

async function handle(req, res) {
  const endpoint = new URL(req.url, 'http://localhost');
  const path = endpoint.pathname;
  function send(status, content, type = 'text/html; charset=utf-8') {
    res.writeHead(status, { 'Content-Type': type });
    res.end(content);
  }
  function redirect(to) {
    res.writeHead(303, { Location: to });
    res.end();
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  const port = req.socket.localPort;
  const host = req.headers.host;
  const allowedHosts = publicOrigin ? [publicOrigin.host] : [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!allowedHosts.includes(host)) return send(403, 'Адрес недоступен');
  const localTest = !publicOrigin && localDatabase &&
    ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  const post = req.method === 'POST';
  if (post && req.headers.origin !== (publicOrigin?.origin ?? `http://${host}`)) return send(403, 'Обновите страницу и повторите отправку.');
  if (!post && !['GET', 'HEAD'].includes(req.method)) return send(405, 'Метод недоступен');
  if (!post && brandAssets.has(path)) {
    const { content, type } = brandAssets.get(path);
    return send(200, content, type);
  }
  if (!post && path === '/style.css') return send(200, css, 'text/css; charset=utf-8');
  if (!post && path === '/queue.js') return send(200,queueScript,'text/javascript; charset=utf-8');
  if (!post && path === '/profile.js') return send(200,profileScript,'text/javascript; charset=utf-8');
  const key = /(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const user = key && (await db.query('SELECT s.id, s.login, s.role, s.state,s.first_name,s.last_name,length(s.avatar)>0 AS has_photo,s.department,s.notification_email,s.pending_email,s.email_code_hash IS NOT NULL AS awaiting_code FROM staff s JOIN sessions x ON x.staff_id=s.id WHERE x.token_hash=$1 AND x.expires_at>now() AND s.state<>\'deleted\'', [digest(key)])).rows[0];

  if (path === '/reset-password') {
    if (!post) return send(200,resetPage(localTest,'',endpoint.searchParams.get('step')==='code' ? 'code' : 'login'));
    const form = await fields(req);
    if (!localTest && form?.action==='request') {
      const login=normalizeLogin((form.login || '').trim());
      if (!login) return send(422,resetPage(false,'Проверьте логин. Введите адрес почты или телефон с кодом страны.'));
      if (!mailReady) return send(503,resetPage(false,'Отправка писем временно недоступна. Обратитесь в ИТ-службу.'));
      const code=randomBytes(8).toString('hex');
      const hash=digest(code);
      const {rows:[owner]}=await db.query(`UPDATE staff
        SET reset_digest=$2, reset_until=now()+interval '15 minutes'
        WHERE login=$1 AND state<>'deleted' AND (notification_email IS NOT NULL OR login LIKE '%@%')
          AND (reset_until IS NULL OR reset_until<=now()+interval '14 minutes')
        RETURNING id,coalesce(notification_email,login) AS destination`,[login,hash]);
      if (owner) {
        try {
          await deliver(randomUUID(),owner.destination,'Восстановление пароля · Приоритет',
            'Код восстановления: '+code+'\nДействует 15 минут. Если вы не запрашивали смену пароля, просто проигнорируйте письмо.');
        } catch {
          await db.query('UPDATE staff SET reset_digest=NULL,reset_until=NULL WHERE id=$1 AND reset_digest=$2',[owner.id,hash]);
          return send(503,resetPage(false,'Не удалось отправить письмо. Повторите попытку позже.'));
        }
      }
      return redirect('/reset-password?step=code');
    }
    const page = message => resetPage(localTest,message,'code');
    const password = form?.password || '';
    if (password.length < 10 || password.length > 128) return send(422,page('Введите пароль длиной от 10 до 128 символов.'));
    if (password !== form.repeat) return send(422,page('Пароли не совпадают.'));
    const identifier = localTest ? normalizeLogin((form.login || '').trim()) : digest((form.code || '').trim());
    const match = localTest ? 'login=$1' : 'reset_digest=$1 AND reset_until>now()';
    const valid = match + " AND state<>'deleted'";
    const invalid = () => send(422,page(localTest ? 'Аккаунт с таким логином не найден.' : 'Код неверен или истёк.'));
    if (!(await db.query('SELECT 1 FROM staff WHERE '+valid,[identifier])).rowCount) return invalid();
    const salt = randomBytes(16).toString('hex');
    const hash = (await deriveKey(password,salt,64)).toString('hex');
    const result = await db.query(`WITH changed AS (UPDATE staff SET salt=$2,password_hash=$3,
      reset_digest=NULL,reset_until=NULL,profile_change=NULL,change_time=NULL WHERE ${valid} RETURNING id),
      revoked AS (DELETE FROM sessions USING changed WHERE staff_id=changed.id)
      SELECT id FROM changed`,[identifier,salt,hash]);
    if (!result.rowCount) return invalid();
    return send(200,layout('Пароль изменён','<section class="card"><h1>Пароль изменён</h1><a href="/">Войти с новым паролем</a></section>'));
  }
  if (path === '/account/email') return redirect('/account');
  if (path === '/account') {
    if (!user) return redirect('/');
    return account({id:user.id,post,fields,req,send,normalizeLogin});
  }
  if (!post && path === '/account/photo') {
    if (!user) return redirect('/');
    const {rows:[row]} = await db.query('SELECT avatar FROM staff WHERE id=$1',[user.id]);
    return row.avatar ? send(200,Buffer.from(row.avatar.split(',')[1],'base64'),'image/jpeg') : send(404,'Фото отсутствует');
  }
  const profile = /^\/team\/([1-9]\d{0,9})$/.exec(path);
  if (profile && Number(profile[1]) <= 2147483647) {
    if (user?.role !== 'admin') return send(403,'Недостаточно прав');
    const form = post ? await fields(req) : null;
    if (post && !form) return send(400,'Не удалось прочитать форму');
    return teamProfile({id:profile[1],user,post,form,send,redirect});
  }
  if (!post && path === '/profile/state') {
    if (user?.role !== 'technician') return send(403,'Недостаточно прав');
    return send(200,user.state,'text/plain; charset=utf-8');
  }
  if (!post && path === '/queue/revision') {
    if (user?.role !== 'technician') return send(403,'Недостаточно прав');
    res.setHeader('X-Profile-State',user.state);
    return send(200, await queueRevision(),'text/plain; charset=utf-8');
  }
  if (!post && path === '/') {
    if (!user) {
      const role = endpoint.searchParams.get('role');
      return send(200, authPage(false, '', '', Object.hasOwn(roles, role) ? role : 'teacher'));
    }
    if (user.role === 'admin') return send(200, await adminHome(user));
    if (user.role === 'technician') return send(200, await showQueue(user,endpoint.searchParams));
    const tickets = await db.query('SELECT * FROM tickets WHERE staff_id=$1 ORDER BY id DESC', [user.id]);
    return send(200, dashboard(user, tickets.rows, endpoint.searchParams.get('created')));
  }
  const ticket = /^\/tickets\/([1-9]\d{0,9})$/.exec(path);
  if (ticket && Number(ticket[1]) <= 2147483647) {
    if (!user) return redirect('/');
    const form = post ? await fields(req) : null;
    if (post && !form) return send(400,'Не удалось прочитать форму.');
    return ticketWorkflow({id:ticket[1],user,post,form,send,redirect});
  }
  if (user && user.role !== 'teacher' && ['/tickets','/tickets/new'].includes(path)) return redirect('/');
  if (!post && path === '/register') {
    if (user) return redirect('/');
    const role = endpoint.searchParams.get('role') ?? 'teacher';
    if (!Object.hasOwn(roles, role)) return send(422, 'Недопустимая должность.');
    if (role !== 'teacher' && !localTest) {
      return send(200, layout('Регистрация', `<section class="card"><h1>${roles[role]}</h1><p>Для регистрации обратитесь в ИТ-службу центра.</p><a class="switch" href="/?role=${role}">Уже есть аккаунт? Войти</a></section>`));
    }
    return send(200, authPage(true, '', '', role, endpoint.searchParams.get('method')==='phone' ? 'phone' : 'email'));
  }
  if (!post && path === '/tickets/new') return user ? send(200, ticketPage(user, await catalogs(), {department:user.department})) : redirect('/');
  if (!post || !['/register','/login','/logout','/tickets'].includes(path)) return send(404, 'Страница не найдена');
  const form = await fields(req);
  if (!form) return send(400, 'Не удалось прочитать форму.');
  if (path === '/logout') {
    if (key) await db.query('DELETE FROM sessions WHERE token_hash=$1', [digest(key)]);
    res.setHeader('Set-Cookie', `session=; ${sessionFlags}; Max-Age=0`);
    return redirect('/');
  }
  if (path === '/tickets') {
    if (!user) return redirect('/');
    const lists = await catalogs();
    const limits = { subject:150, department:100, location:100, description:4000 };
    const invalid = Object.entries(limits).some(([field, max]) => !form[field]?.trim() || form[field].length > max);
    if (invalid || !lists.categories.includes(form.category) || !lists.priorities.includes(form.priority) || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(form.form_id || '')) {
      return send(422, ticketPage(user, lists, form, 'Проверьте поля заявки и выберите категорию и приоритет.'));
    }
    const values = [user.id, form.form_id, form.subject.trim(), form.category, form.department.trim(), form.location.trim(), form.priority, form.description.trim()];
    const result = await db.query(`INSERT INTO tickets (staff_id,form_id,subject,category,department,location,priority,description)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (staff_id,form_id) DO UPDATE SET form_id=excluded.form_id RETURNING id`, values);
    return redirect('/?created=' + result.rows[0].id);
  }
  if (user) return redirect('/');
  const register = path === '/register';
  const role = form.role ?? 'teacher';
  if (!Object.hasOwn(roles, role) || (register && role !== 'teacher' && !localTest)) return send(422, 'Недопустимая должность.');
  const rawLogin = form.login?.trim() || '';
  const login = normalizeLogin(rawLogin);
  const method=form.method ?? (login.startsWith('+') ? 'phone' : 'email');
  if (register && !((method==='email' && login.includes('@')) || (method==='phone' && login.startsWith('+')))) {
    return send(422,authPage(true,'Проверьте выбранный способ регистрации и введённые данные.',rawLogin,role,method));
  }
  const password = form.password || '';
  if (!login || !password || password.length > 128 || (register && password.length < 10)) {
    return send(422, authPage(register, 'Введите рабочую почту или телефон с кодом страны и пароль' + (register ? ' длиной от 10 до 128 символов.' : '.'), rawLogin, role,method));
  }
  let id;
  if (register) {
    const names = [form.first_name,form.last_name].map(v=>(v||'').trim());
    if (names.some(v=>!v || v.length>80)) return send(422,authPage(true,'Введите имя и фамилию.',rawLogin,role,method));
    const salt = randomBytes(16).toString('hex');
    const hash = await deriveKey(password, salt, 64);
    const result = await db.query('INSERT INTO staff(login,salt,password_hash,role,first_name,last_name) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(login) DO NOTHING RETURNING id', [login,salt,hash.toString('hex'),role,...names]);
    if (!result.rowCount) return send(409, authPage(true, 'Этот аккаунт уже зарегистрирован. Перейдите ко входу.', rawLogin, role,method));
    id = result.rows[0].id;
  } else {
    const record = (await db.query('SELECT * FROM staff WHERE login=$1',[login])).rows[0];
    const hash = await deriveKey(password, record?.salt || 'local-fallback', 64);
    if (!record || record.state === 'deleted' || (form.role !== undefined && record.role !== role) || !timingSafeEqual(hash, Buffer.from(record.password_hash, 'hex'))) return send(401, authPage(false, 'Проверьте должность, логин и пароль.', rawLogin, role));
    id = record.id;
  }
  const token = randomBytes(32).toString('hex');
  await db.query("INSERT INTO sessions(token_hash,staff_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",[digest(token),id]);
  res.setHeader('Set-Cookie', `session=${token}; ${sessionFlags}; Max-Age=28800`);
  if (register && login.includes('@')) {
    if (mailReady) return account({id,post:true,fields:async()=>({action:'email',value:login}),req,send,normalizeLogin});
    return redirect('/account');
  }
  redirect('/');
}

export async function createHandler() {
  await initialize();
  wakeMailer();
  return (req, res) => {
    if (req.method==='POST') res.once('finish',wakeMailer);
    handle(req, res).catch(error => {
      console.error('Ошибка обработки запроса', error.code || error.name);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Не удалось обработать запрос. Повторите попытку.');
    });
  };
}
