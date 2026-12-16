import { execSync } from 'node:child_process';
import pg from 'pg';

/** 重建测试库：不存在则创建，清空 public schema 后执行全部迁移 */
export default async function setup() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://lsl:lsl@localhost:54329/lsl_test');
  const dbName = url.pathname.slice(1);
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const has = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!has.rowCount) await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  // 与部署环境一致（docker-compose.db.yml 设了 TZ=Asia/Shanghai），用来验证时间写入不受数据库默认时区影响
  await db.query(`ALTER DATABASE "${dbName}" SET timezone = 'Asia/Shanghai'`);
  await db.end();
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe' });
}
