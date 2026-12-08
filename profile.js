import {randomBytes,randomUUID,createHash,scrypt} from 'node:crypto';
import {promisify} from 'node:util';
import {db,catalogs} from './db.js';
import {layout,esc,roles,avatar} from './views.js';
import {deliver} from './mail.js';

const derive=promisify(scrypt);
const digest=value=>createHash('sha256').update(value).digest('hex');
const choices={teacher:{assigned:'Назначение исполнителя',status:'Изменение статуса',message:'Ответ ИТ-службы'},technician:{created:'Новые заявки',message:'Сообщения преподавателей'},admin:{created:'Новые заявки',assigned:'Назначение исполнителей',technician_registered:'Регистрация системного администратора',status:'Изменение статуса заявки',message:'Сообщения и внутренние заметки по заявкам'}};
const input=(label,name,value='',attributes='')=>`<label>${label}<input name="${name}" value="${esc(value)}" ${attributes}></label>`;
const form=(action,body,button='Сохранить')=>`<form method="post" action="/account" class="fields"><input type="hidden" name="action" value="${action}">${body}<button type="submit">${button}</button></form>`;
const displayed=value=>`<span class="profile-display">${esc(value||'Не указано')}</span><small class="edit-state" hidden>Редактирование</small>`;
const pencil=(field,label)=>`<button class="pencil" type="button" data-edit="${field}" aria-label="Изменить: ${label}" title="Изменить: ${label}">✎</button>`;
function row(label,name,value,attrs='',required=false){
  return `<div class="profile-row"><label for="p-${name}">${label}${required?' <span class="star">*</span>':''}</label><div class="outlined">${displayed(value)}<input hidden id="p-${name}" name="${name}" value="${esc(value)}" placeholder="Не указано" ${attrs} ${required?'required':''} readonly>${pencil(name,label)}</div></div>`;
}
function contact(label,action,value){
  const password=action==='password';
  const field=password?'password':'value';
  return `<form class="fields contact-form" action="/account" method="post"><input type="hidden" name="action" value="${action}"><div class="profile-row"><label for="p-${action}">${label} <span class="star">*</span></label><div class="outlined">${displayed(password?'••••••••':value)}<input hidden id="p-${action}" name="${field}" value="${esc(password?'':value)}" placeholder="${password?'••••••••':'Не указано'}" readonly required type="${password?'password':action==='email'?'email':'text'}" maxlength="${password?128:254}" ${password?'minlength="10" autocomplete="new-password"':''}>${password?'<button hidden type="button" data-eye aria-label="Показать вводимый пароль">👁</button>':''}${pencil(field,label)}</div></div><div hidden data-actions>${password?input('Повторите пароль','repeat','','type="password" disabled required autocomplete="new-password"'):''}<button>Получить код</button></div></form>`;
}
function profilePage(u,deps,msg){
  const contacts=u.notification_email|| (u.login.includes('@')?u.login:'');
  const personal=`<div class="photo-tools"><button type="button" class="profile-avatar photo-picker" aria-label="Выбрать фотографию" title="Выбрать фотографию">${avatar(u)}<canvas hidden width="144" height="144"></canvas></button><input id="photo-file" type="file" hidden accept="image/png,image/jpeg,image/webp"><input type="hidden" name="avatar">${u.has_photo?'<label><input type="checkbox" name="remove"> Удалить фото</label>':''}</div>
    <div class="profile-row"><span>Должность</span><div class="outlined role-value">${esc(roles[u.role])}</div></div>
    ${row('Имя','first_name',u.first_name,'maxlength="80"',true)}${row('Фамилия','last_name',u.last_name,'maxlength="80"',true)}${row('Отчество','middle_name',u.middle_name,'maxlength="80"')}${row('Дата рождения','birthday',u.birth,'data-date')}${row('Подразделение','department',u.department,'list="profile-departments" maxlength="100"')}<datalist id="profile-departments">${deps.map(d=>`<option value="${esc(d)}"></option>`).join('')}</datalist>`;
  const pending=u.profile_change;
  const check=pending?form('confirm',input('Код из письма','code','','required autocomplete="one-time-code"')+(pending.second?input('Код на новый адрес','second','','required'):'') ,'Подтвердить изменение'):'';
  return layout('Личный кабинет',`<a href="/">К заявкам</a><h1>Личный кабинет</h1>${msg?`<p class="notice" role="status">${esc(msg)}</p>`:''}
    <section class="card fields"><h2>Профиль</h2><small>* Обязательные поля</small>${form('personal',personal)}</section>
    <section class="card fields"><h2>Вход и контакты</h2>${contact('Логин','login',u.login)}${contact('Почта','email',contacts)}${u.notification_email?'':'<small>Для получения уведомлений подтвердите почту.</small>'}${contact('Пароль','password','')}
    ${check}</section><section class="card fields"><h2>Настройки рассылки</h2>${form('preferences',Object.entries(choices[u.role]).map(([k,label])=>`<label><input type="checkbox" name="${k}" ${u.muted.includes(k)?'':'checked'}> ${label}</label>`).join(''))}</section><script src="/profile.js" defer></script>`,u);
}

export async function account({id,post,fields,req,send,normalizeLogin}){
  const read=async()=> (await db.query("SELECT id,login,role,notification_email,first_name,last_name,middle_name,department,birthday::text AS birth,avatar<>'' AS has_photo,muted,CASE WHEN change_time>now()-interval '30 minutes' THEN profile_change END AS profile_change FROM staff WHERE id=$1",[id])).rows[0];
  const u=await read(),{departments}=await catalogs();
  const reply=async(msg='',status=200)=>send(status,profilePage(await read(),departments,msg));
  if(!post) return send(200,profilePage(u,departments,''));
  const f=await fields(req);
  if(!f) return reply('Не удалось прочитать форму.',400);
  if(f.action==='preferences'){
    await db.query('UPDATE staff SET muted=$2 WHERE id=$1',[id,Object.keys(choices[u.role]).filter(k=>f[k]!=='on')]);
    return reply('Настройки рассылки сохранены.');
  }
  if(f.action==='personal'){
    const names=['first_name','last_name','middle_name'].map(k=>(f[k]||'').trim());
    if(!names[0]||!names[1]||names.some(n=>n.length>80)||(f.department||'').trim().length>100) return reply('Проверьте имя, фамилию и подразделение.',422);
    if(f.birthday){const date=new Date(f.birthday+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(f.birthday)||isNaN(date)||date.toISOString().slice(0,10)!==f.birthday||date>Date.now())return reply('Проверьте дату рождения.',422);}
    if(f.avatar&&!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(f.avatar)) return reply('Выберите другую фотографию.',422);
    await db.query("UPDATE staff SET first_name=$2,last_name=$3,middle_name=$4,birthday=$5,department=$6,avatar=CASE WHEN $7 THEN '' ELSE COALESCE(NULLIF($8,''),avatar) END WHERE id=$1",[id,...names,f.birthday||null,(f.department||'').trim(),!!f.remove,f.avatar||'']);
    return reply('Личные данные сохранены.');
  }
  if(f.action==='confirm'){
    const c=u.profile_change;
    if(!c||digest((f.code||'').trim())!==c.hash||(c.second&&digest((f.second||'').trim())!==c.second))return reply('Проверьте код или запросите новый.',422);
    try{
      const changed=await db.query(`WITH updated AS (UPDATE staff SET login=coalesce($3,login),notification_email=coalesce($4,notification_email),
        salt=coalesce($5,salt),password_hash=coalesce($6,password_hash),profile_change=NULL,change_time=NULL,email_code_hash=NULL,pending_email=NULL,
        reset_digest=NULL,reset_until=NULL WHERE id=$1 AND profile_change->>'hash'=$2 AND change_time>now()-interval '30 minutes' RETURNING id),
        revoked AS (DELETE FROM sessions USING updated WHERE staff_id=updated.id AND $7)
        SELECT id FROM updated`,[id,c.hash,c.login||null,c.email||null,c.salt||null,c.password_hash||null,!!((c.login && c.login!==u.login)||c.password_hash)]);
      if(!changed.rowCount)return reply('Код устарел.',422);
      if((c.login && c.login!==u.login)||c.password_hash)return send(200,layout('Данные изменены','<h1>Данные изменены</h1><a href="/">Войти снова</a>'));
      return reply('Почта подтверждена.');
    }catch(e){if(e.code==='23505')return reply('Этот логин уже занят.',409);throw e;}
  }
  if(!['email','login','password'].includes(f.action))return reply('Неизвестное действие.',400);
  const old=u.notification_email||(u.login.includes('@')?u.login:'');
  const code=randomBytes(6).toString('hex'), c={hash:digest(code)};
  if(f.action==='password'){
    if(!old)return reply('Сначала привяжите почту.',422);
    if(!f.password||f.password.length<10||f.password.length>128||f.password!==f.repeat)return reply('Введите два одинаковых пароля длиной от 10 до 128 символов.',422);
    c.salt=randomBytes(16).toString('hex');c.password_hash=(await derive(f.password,c.salt,64)).toString('hex');
  }else{
    const v=normalizeLogin((f.value||'').trim());
    if(!v||(f.action==='email'&&!v.includes('@')))return reply('Проверьте введённый адрес или номер.',422);
    if(f.action==='login'&&!old)return reply('Сначала привяжите почту.',422);
    if(f.action==='login'||u.login.includes('@')) c.login=v;
    if(v.includes('@'))c.email=v;
    if(c.login&&c.login!==u.login&&(await db.query('SELECT 1 FROM staff WHERE login=$1',[c.login])).rowCount)return reply('Этот логин уже занят.',409);
  }
  const second=old&&c.email&&old!==c.email?randomBytes(6).toString('hex'):null;
  if(second)c.second=digest(second);
  const saved=await db.query("UPDATE staff SET profile_change=$2,change_time=now() WHERE id=$1 AND login=$3 AND notification_email IS NOT DISTINCT FROM $4 AND (change_time IS NULL OR change_time<now()-interval '1 minute')",[id,c,u.login,u.notification_email]);
  if(!saved.rowCount)return reply('Обновите страницу и повторите через минуту.',429);
  const subject={login:'Смена логина',password:'Смена пароля',email:'Подтверждение почты'}[f.action]+' · Приоритет';
  try{
    await deliver(randomUUID(),old||c.email,subject,'Код для изменения в личном кабинете: '+code+' (30 минут).');
    if(second)await deliver(randomUUID(),c.email,subject,'Код подтверждения нового адреса: '+second);
  }catch{
    await db.query("UPDATE staff SET profile_change=NULL WHERE id=$1 AND profile_change->>'hash'=$2",[id,c.hash]);
    return reply('Не удалось отправить письмо. Повторите через минуту.',503);
  }
  return reply(second?'Подтвердите изменение кодами со старого и нового адресов.':'Код отправлен на '+(old||c.email)+'.');
}
