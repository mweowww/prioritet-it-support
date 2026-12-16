import { randomBytes, scryptSync } from 'node:crypto';
import { validLogin, validEmail } from '../access.js';
import { db, initialize } from '../db.js';

const admin = process.argv[2] === '--admin';
const [address='',name='']=process.argv.slice(admin ? 3 : 2);
const email=address.trim().toLowerCase();
const login=name.trim().toLowerCase() || 'staff_'+randomBytes(6).toString('hex');
if (!validEmail(email) || !validLogin(login)) {
  console.error('Укажите рабочую почту и при желании логин сотрудника.');
  process.exitCode = 1;
} else {
  try {
    await initialize();
    const salt = randomBytes(16).toString('hex');
    const password = randomBytes(18).toString('base64url');
    const hash = scryptSync(password, salt, 64).toString('hex');
    const result = await db.query(`INSERT INTO staff(login,salt,password_hash,role,notification_email)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [login,salt,hash,admin ? 'admin' : 'technician',email]);
    if (result.rowCount) console.log('Логин:', login, '\nПароль:', password);
    else { console.error('Логин или адрес уже занят. Выберите другой.'); process.exitCode = 1; }
  } finally {
    await db.end();
  }
}
