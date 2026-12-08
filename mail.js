import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { db } from './db.js';

const file = new URL('./.env', import.meta.url);
const settings = {...(existsSync(file) ? parseEnv(readFileSync(file,'utf8')) : {}), ...process.env};
const apiKey = settings.UNISENDER_API_KEY;
const from = settings.MAIL_FROM;
export const mailReady = Boolean(apiKey && from);
const origin = settings.PUBLIC_ORIGIN || settings.RENDER_EXTERNAL_URL || 'http://127.0.0.1:' + (settings.PORT || 3000);
const digest = value => createHash('sha256').update(value).digest('hex');

export async function deliver(id, email, subject, text) {
  const res = await fetch('https://goapi.unisender.ru/ru/transactional/api/v1/email/send.json', {
    method:'POST', headers:{'Content-Type':'application/json','X-API-KEY':apiKey},
    signal:AbortSignal.timeout(10000),
    body:JSON.stringify({message:{recipients:[{email}],from_email:from,from_name:'ИТ-поддержка · Приоритет',
      subject,body:{plaintext:text},template_engine:'none',global_language:'ru',idempotence_key:id.replaceAll('-','')}})
  });
  const result = await res.json();
  if (result.code === 1573) return; // Провайдер уже зарегистрировал этот ключ.
  if (!res.ok || result.status !== 'success' || result.failed_emails?.[email]) throw Error('provider '+(result.code || res.status));
}

export async function requestConfirmation(id,email) {
  if (!mailReady) return 'Сейчас отправка недоступна. Попробуйте позже или обратитесь в ИТ-службу.';
  const code = randomBytes(6).toString('hex');
  const hash = digest(code);
  const updated = await db.query(`UPDATE staff SET pending_email=$2,email_code_hash=$3,email_requested_at=now()
    WHERE id=$1 AND state<>'deleted' AND (email_requested_at IS NULL OR email_requested_at < now()-interval '1 minute')`,[id,email,hash]);
  if (!updated.rowCount) return 'Повторный код можно запросить через минуту.';
  try {
    await deliver(randomUUID(),email,'Подтверждение почты · Приоритет','Код: '+code+'\nВведите его в личном кабинете в течение 30 минут.');
    return 'Код отправлен. Проверьте почту и папку «Спам».';
  } catch {
    await db.query('UPDATE staff SET email_code_hash=NULL WHERE id=$1 AND email_code_hash=$2',[id,hash]);
    return 'Не удалось отправить код. Повторите попытку через минуту.';
  }
}

export async function confirmEmail(id, code) {
  const result = await db.query(`UPDATE staff SET notification_email=pending_email,pending_email=NULL,
    email_code_hash=NULL,email_requested_at=NULL WHERE id=$1 AND state<>'deleted'
    AND email_code_hash=$2 AND email_requested_at>now()-interval '30 minutes'`,[id,digest(code.trim().toLowerCase())]);
  return result.rowCount ? 'Почта подтверждена. Уведомления включены.' : 'Код неверный или устарел.';
}

let running=false, again=false, timer;
export function wakeMailer() {
  if (!mailReady) return;
  if (running) { again=true; return; }
  clearTimeout(timer);
  running=true;
  drain().catch(() => schedule(60000)).finally(() => {
    running=false;
    if (again) { again=false; wakeMailer(); }
  });
}
function schedule(ms) {
  clearTimeout(timer);
  timer=setTimeout(wakeMailer, Math.max(100, Math.min(ms,3600000)));
  timer.unref();
}
async function drain() {
  for (;;) {
    // Короткая аренда возвращает письмо в очередь после остановки процесса.
    const {rows} = await db.query(`UPDATE mail_outbox SET next_try=now()+interval '1 minute', attempts=attempts+1
      WHERE id=(SELECT id FROM mail_outbox WHERE NOT failed AND next_try<=now()
        ORDER BY next_try,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
    const job=rows[0];
    if (!job) {
      const {rows:[next]}=await db.query('SELECT extract(epoch FROM min(next_try)-now())*1000 AS ms FROM mail_outbox WHERE NOT failed');
      schedule(next.ms===null ? 60000 : Math.min(60000,Number(next.ms)));
      return;
    }
    try {
      const allowed=await db.query("SELECT id FROM staff WHERE id=$1 AND notification_email=$2 AND state='active' AND ($3::text IS NULL OR NOT($3=ANY(muted))) AND EXISTS (SELECT 1 FROM mail_outbox WHERE id=$4)",[job.staff_id,job.destination,job.event_type,job.id]);
      if (allowed.rowCount) {
        const registration=job.event_type==='technician_registered';
        const subject=(registration?'Новый системный администратор':'Заявка № '+job.ticket_id)+' · ИТ-поддержка';
        const path=registration?'/':'/tickets/'+job.ticket_id;
        await deliver(job.id,job.destination,subject,job.summary+'\n'+new URL(path,origin).href);
      }
    } catch (error) {
      await db.query("UPDATE mail_outbox SET failed=attempts>=16,next_try=now()+make_interval(secs=>$2) WHERE id=$1",
        [job.id,Math.min(3600,15*2**Math.min(job.attempts,8))]);
      console.error('Ошибка отправки уведомления',job.id,error.name);
      continue;
    }
    await db.query('DELETE FROM mail_outbox WHERE id=$1',[job.id]);
  }
}
