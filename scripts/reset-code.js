import { createHash, randomBytes } from 'node:crypto';
import { db, initialize } from '../db.js';

const login = process.argv[2]?.trim().toLowerCase();
if (!login) throw new Error('Укажите логин аккаунта.');
try {
  await initialize();
  const code = randomBytes(18).toString('base64url');
  const hash = createHash('sha256').update(code).digest('hex');
  const result = await db.query(`UPDATE staff SET reset_digest=$2, reset_until=now()+interval '30 minutes'
    WHERE login=$1 AND state<>'deleted'`,[login,hash]);
  if (!result.rowCount) throw new Error('Аккаунт с таким логином не найден.');
  console.log(code);
} finally {
  await db.end();
}
