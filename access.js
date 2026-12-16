import { randomBytes, randomInt, randomUUID, createHash, timingSafeEqual, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './db.js';
import { mailReady, deliver } from './mail.js';
import { accessPage, authPage, layout, roles } from './views.js';

const derive = promisify(scrypt);
const digest = value => createHash('sha256').update(value).digest('hex');
export const validLogin = value => /^[a-z][a-z0-9._-]{2,31}$/.test(value);
export const validEmail = value => value.length<=254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
const normalize = value => (value || '').trim().toLowerCase();
const validPassword = value => value && value.length>=10 && value.length<=128;

async function credentials(password) {
  const salt=randomBytes(16).toString('hex');
  return {salt,hash:(await derive(password,salt,64)).toString('hex')};
}

export async function authenticate({purpose,form,user,localTest,send,redirect,res,sessionFlags}) {
  const role=form.role || 'teacher';
  if (!Object.hasOwn(roles,role) || (purpose==='register' && role!=='teacher' && !localTest)) return send(403,'Недоступная должность.');
  if (purpose==='upgrade' && !user) return redirect('/');
  const challenge=form.challenge;
  const fail=(message,status=422)=> {
    if (challenge || purpose==='reset' || purpose==='upgrade') return send(status,accessPage(purpose,role,message,challenge,user?.access_email));
    return send(status,authPage(purpose==='register',message,role,form.method==='code'?'code':'password'));
  };
  async function signIn(id) {
    const token=randomBytes(32).toString('hex');
    await db.query("INSERT INTO sessions(token_hash,staff_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",[digest(token),id]);
    res.setHeader('Set-Cookie',`session=${token}; ${sessionFlags}; Max-Age=28800`);
    return redirect('/');
  }
  if (challenge) {
    if (!/^[a-f0-9-]{36}$/.test(challenge)) return fail('Запросите новый код.');
    if (purpose==='reset' && (!validPassword(form.password) || form.password!==form.repeat)) return fail('Введите два одинаковых пароля от 10 до 128 символов.');
    const {rows:[request]}=await db.query(`UPDATE access_codes SET attempts=attempts+1
      WHERE id::text=$1 AND purpose=$2 AND payload->>'role'=$3 AND attempts<5
      AND issued>now()-interval '15 minutes' RETURNING *`,[challenge,purpose,role]);
    if (!request || request.digest!==digest(challenge+normalize(form.code))) return fail('Код неверен или истёк. Проверьте его или начните заново.');
    const {staff_id:id,email,payload:data}=request;
    if (purpose==='upgrade' && id!==user.id) return fail('Войдите заново.');
    const client=await db.connect();
    let accountId=id;
    try {
      await client.query('BEGIN');
      if (id) {
        const owner=await client.query(`SELECT id FROM staff WHERE id=$1 AND role=$2 AND state<>'deleted'
          AND (access_email=$3 OR ($4 AND access_email IS NULL)) FOR UPDATE`,[id,role,email,purpose==='upgrade']);
        if (!owner.rowCount) {
          await client.query('ROLLBACK');
          return fail('Данные аккаунта изменились. Начните заново.');
        }
      }
      const used=await client.query("DELETE FROM access_codes WHERE id=$1 AND issued>now()-interval '15 minutes'",[challenge]);
      if (!used.rowCount) {
        await client.query('ROLLBACK');
        return fail('Запросите новый код.');
      }
      if (purpose==='register') {
        const created=await client.query(`INSERT INTO staff(login,role,first_name,last_name,access_email,notification_email,salt,password_hash)
          VALUES($1,$2,$3,$4,$5,$5,$6,$7) RETURNING id`,[data.login,role,data.first,data.last,email,data.salt,data.hash]);
        accountId=created.rows[0].id;
      } else if (purpose==='upgrade') {
        await client.query('UPDATE staff SET login=$2,access_email=$3,notification_email=$3,profile_change=NULL WHERE id=$1',[id,data.login,email]);
      } else if (purpose==='reset') {
        const secret=await credentials(form.password);
        await client.query(`UPDATE staff SET salt=$2,password_hash=$3,profile_change=NULL,change_time=NULL,
          reset_digest=NULL,reset_until=NULL,notification_email=access_email WHERE id=$1`,[id,secret.salt,secret.hash]);
        await client.query('DELETE FROM sessions WHERE staff_id=$1',[id]);
      } else {
        await client.query('UPDATE staff SET notification_email=access_email WHERE id=$1',[id]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code==='23505') return fail('Логин или почта уже заняты. Начните заново.',409);
      throw error;
    } finally { client.release(); }
    if (purpose==='reset') return send(200,layout('Пароль изменён',`<section class="card"><h1>Пароль изменён</h1><a href="/?role=${role}">Войти с новым паролем</a></section>`));
    return purpose==='upgrade'?redirect('/'):signIn(accountId);
  }

  let login=normalize(form.login);
  let email=normalize(form.email);
  let id=null;
  const payload={role};
  if (purpose==='register' || purpose==='upgrade') {
    if (!validLogin(login) || !validEmail(email)) return fail('Проверьте логин и адрес электронной почты.');
    if (purpose==='upgrade') {
      id=user.id;
      if ((validLogin(user.login) && user.access_email && user.notification_email) || user.role!==role || (user.access_email && user.access_email!==email)) return fail('Укажите прежнюю почту аккаунта.');
    }
    const taken=await db.query(`SELECT 1 FROM staff WHERE id<>$1 AND
      (login=$2 OR (role=$3 AND access_email=$4 AND state<>'deleted'))`,[id||0,login,role,email]);
    if (taken.rowCount) return fail('Логин или почта уже заняты.',409);
    payload.login=login;
    if (purpose==='register') {
      const first=form.first_name?.trim(),last=form.last_name?.trim();
      if (!first || !last || first.length>80 || last.length>80 || !validPassword(form.password)) return fail('Проверьте имя, фамилию и длину пароля.');
      Object.assign(payload,{first,last},await credentials(form.password));
    }
  } else {
    const passwordMode=purpose==='login' && form.method!=='code';
    if (passwordMode && /^[+8][\d ()-]+$/.test(login)) login=login.replace(/[\s()-]/g,'').replace(/^8(?=\d{10}$)/,'+7');
    const {rows:[record]}=await db.query(`SELECT id,salt,password_hash,access_email FROM staff
      WHERE role=$1 AND state<>'deleted' AND (access_email=$2 OR (login=$2 AND (login NOT LIKE '%@%' OR access_email IS NULL)))
      ORDER BY (access_email=$2) DESC NULLS LAST LIMIT 1`,[role,login]);
    if (passwordMode) {
      const hash=await derive(form.password||'',record?.salt||'local-fallback',64);
      if (!record || !form.password || form.password.length>128 || !timingSafeEqual(hash,Buffer.from(record.password_hash,'hex'))) return fail('Проверьте должность, логин и пароль.',401);
      return signIn(record.id);
    }
    if (!validLogin(login) && !validEmail(login)) return fail('Введите почту или логин.');
    id=record?.id;
    email=record?.access_email;
  }
  if (!mailReady) return fail('Отправка писем временно недоступна.',503);
  const key=randomUUID();
  if (email) {
    const code=String(randomInt(10000000,100000000));
    await db.query("DELETE FROM access_codes WHERE issued<now()-interval '15 minutes'");
    const saved=await db.query(`INSERT INTO access_codes(id,purpose,email,staff_id,payload,digest)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(purpose,email) DO UPDATE SET
      id=excluded.id,staff_id=excluded.staff_id,payload=excluded.payload,digest=excluded.digest,issued=now(),attempts=0
      WHERE access_codes.issued<now()-interval '1 minute'`,[key,purpose,email,id,payload,digest(key+code)]);
    if (!saved.rowCount) return fail('Повторите запрос через минуту или вернитесь к предыдущему коду.',429);
    const subject={register:'Подтверждение регистрации',upgrade:'Подтверждение почты',login:'Вход в кабинет',reset:'Восстановление пароля'}[purpose];
    try {
      await deliver(randomUUID(),email,subject+' · Приоритет',subject+'. Код: '+code+'\nДействует 15 минут. Никому не передавайте код.');
    } catch {
      await db.query('DELETE FROM access_codes WHERE id=$1',[key]);
      return fail('Не удалось отправить письмо. Повторите попытку позже.',503);
    }
  }
  return send(200,accessPage(purpose,role,'',key));
}
