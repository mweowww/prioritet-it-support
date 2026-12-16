import { randomBytes, scryptSync } from 'node:crypto';
import { db, initialize } from '../db.js';

const admin = process.argv[2] === '--admin';
const login = (process.argv[admin ? 3 : 2] || '').trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(login) || login.length > 254) {
  console.error('Укажите рабочую почту нового сотрудника ИТ-службы после команды.');
  process.exitCode = 1;
} else {
  try {
    await initialize();
    const salt = randomBytes(16).toString('hex');
    const password = randomBytes(18).toString('base64url');
    const hash = scryptSync(password, salt, 64).toString('hex');
    const result = await db.query(`INSERT INTO staff(login,salt,password_hash,role,access_email)
      VALUES ($1,$2,$3,$4,$1) ON CONFLICT DO NOTHING`, [login,salt,hash,admin ? 'admin' : 'technician']);
    if (result.rowCount) console.log('Логин:', login, '\nПароль:', password);
    else { console.error('Этот логин уже занят. Выберите другой.'); process.exitCode = 1; }
  } finally {
    await db.end();
  }
}
