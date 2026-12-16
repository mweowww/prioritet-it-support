import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { Pool } from 'pg';

let connectionString = process.env.DATABASE_URL;
const envFile = new URL('./.env', import.meta.url);
if (!connectionString && existsSync(envFile)) {
  connectionString = parseEnv(readFileSync(envFile, 'utf8')).DATABASE_URL;
}
if (!connectionString) {
  throw new Error('Подготовьте PostgreSQL по инструкции в README.md (DATABASE_URL в .env).');
}
export const localDatabase = ['localhost','127.0.0.1','[::1]'].includes(new URL(connectionString).hostname);
export const db = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
// Только внутренние псевдонимы таблицы staff из SQL-запросов.
export const staffLabel = alias => `CASE WHEN ${alias}.first_name <> '' AND ${alias}.last_name <> ''
  THEN concat(${alias}.first_name, ' ', ${alias}.last_name, ' (', ${alias}.login, ')')
  ELSE ${alias}.login END`;
export async function initialize() {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
    SELECT pg_advisory_xact_lock(681714);
    CREATE TABLE IF NOT EXISTS staff (
      id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      login text NOT NULL UNIQUE,
      salt text NOT NULL,
      password_hash text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash text PRIMARY KEY,
      staff_id integer NOT NULL REFERENCES staff(id),
      expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tickets (
      id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      staff_id integer NOT NULL REFERENCES staff(id),
      form_id uuid NOT NULL,
      subject text NOT NULL, category text NOT NULL,
      department text NOT NULL, location text NOT NULL,
      priority text NOT NULL, description text NOT NULL,
      status text NOT NULL DEFAULT 'Новая',
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (staff_id, form_id)
    );
    CREATE INDEX IF NOT EXISTS tickets_staff_id_idx ON tickets(staff_id, id DESC);
    ALTER TABLE staff ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'teacher'
      CHECK (role IN ('teacher','technician'));
    ALTER TABLE staff ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','frozen','deleted'));
    ALTER TABLE tickets ADD COLUMN IF NOT EXISTS assignee_id integer REFERENCES staff(id);
    ALTER TABLE tickets ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
    CREATE TABLE IF NOT EXISTS ticket_comments (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      ticket_id integer NOT NULL REFERENCES tickets(id),
      author_id integer NOT NULL REFERENCES staff(id),
      internal boolean NOT NULL DEFAULT false,
      body text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ticket_comments_ticket_idx ON ticket_comments(ticket_id, id);
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version integer PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
    `);
    const migration = await client.query('SELECT version FROM schema_migrations WHERE version=1');
    if (!migration.rowCount) {
      const sql = readFileSync(new URL('./sql/001-catalogs-history.sql', import.meta.url), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(version) VALUES (1)');
    }
    const rolesMigration = await client.query('SELECT version FROM schema_migrations WHERE version=2');
    if (!rolesMigration.rowCount) {
      await client.query(`ALTER TABLE staff DROP CONSTRAINT staff_role_check,
        ADD CONSTRAINT staff_role_check CHECK (role IN ('teacher','technician','admin'));
        INSERT INTO schema_migrations(version) VALUES (2)`);
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=3')).rowCount) {
      await client.query(readFileSync(new URL('./sql/003-mail.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES (3)');
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=4')).rowCount) {
      await client.query(`ALTER TABLE staff ADD COLUMN reset_digest text UNIQUE, ADD COLUMN reset_until timestamptz;
        INSERT INTO schema_migrations(version) VALUES (4)`);
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=5')).rowCount) {
      await client.query(readFileSync(new URL('./sql/005-profile.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES (5)');
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=6')).rowCount) {
      await client.query(readFileSync(new URL('./sql/006-admin-notifications.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES (6)');
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=7')).rowCount) {
      await client.query(readFileSync(new URL('./sql/007-comment-visibility.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES (7)');
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=8')).rowCount) {
      await client.query(readFileSync(new URL('./sql/008-access.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES (8)');
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=9')).rowCount) {
      await client.query(readFileSync(new URL('./sql/009-email.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES (9)');
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=10')).rowCount) {
      await client.query(`UPDATE ticket_comments SET hidden_from_admin=false WHERE NOT internal AND hidden_from_admin;
        ALTER TABLE ticket_comments ADD CONSTRAINT only_internal_can_be_hidden CHECK (internal OR NOT hidden_from_admin);
        INSERT INTO schema_migrations(version) VALUES (10)`);
    }
    if (!(await client.query('SELECT 1 FROM schema_migrations WHERE version=11')).rowCount) {
      await client.query(readFileSync(new URL('./sql/011-registration-mail.sql',import.meta.url),'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES (11)');
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function catalogs() {
  const { rows } = await db.query(`SELECT
    ARRAY(SELECT name FROM categories ORDER BY sort_order,name) AS categories,
    ARRAY(SELECT name FROM priorities ORDER BY sort_order,name) AS priorities,
    ARRAY(SELECT name FROM statuses ORDER BY sort_order,name) AS statuses,
    ARRAY(SELECT name FROM departments ORDER BY sort_order,name) AS departments,
    ARRAY(SELECT name FROM locations ORDER BY sort_order,name) AS locations`);
  return rows[0];
}
