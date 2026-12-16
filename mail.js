import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { db } from './db.js';

const file = new URL('./.env', import.meta.url);
const settings = {...(existsSync(file) ? parseEnv(readFileSync(file,'utf8')) : {}), ...process.env};
const apiKey = settings.UNISENDER_API_KEY;
const from = settings.MAIL_FROM;
export const mailReady = Boolean(apiKey && from);
const origin = settings.PUBLIC_ORIGIN || settings.RENDER_EXTERNAL_URL || 'http://127.0.0.1:' + (settings.PORT || 3000);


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
        const registration=job.ticket_id===null;
        const title=registration
          ? (job.event_type==='teacher_registered'?'Новый преподаватель':'Новый системный администратор')
          : 'Заявка № '+job.ticket_id;
        const subject=title+' · ИТ-поддержка';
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
