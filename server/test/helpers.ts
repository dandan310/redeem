import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { prisma } from '../src/db.ts';
import { hashPassword } from '../src/modules/admin/auth.ts';

export { prisma };

export async function resetDb() {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} CASCADE`);
}

type Opts = { token?: string; account?: string; body?: unknown; query?: Record<string, string>; ip?: string; headers?: Record<string, string> };

export function client(app: FastifyInstance) {
  async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, o: Opts = {}) {
    const headers: Record<string, string> = {};
    if (o.token) headers.authorization = 'Bearer ' + o.token;
    if (o.account) headers['x-account-id'] = o.account;
    Object.assign(headers, o.headers);
    const res = await app.inject({ method, url, headers, query: o.query, payload: o.body as object | undefined, remoteAddress: o.ip });
    return { status: res.statusCode, body: res.json() as { ok: boolean; data?: any; code?: string; msg?: string } };
  }
  return {
    call,
    get: (url: string, o?: Opts) => call('GET', url, o),
    post: (url: string, o?: Opts) => call('POST', url, o),
    patch: (url: string, o?: Opts) => call('PATCH', url, o),
    del: (url: string, o?: Opts) => call('DELETE', url, o),

    /** 走完整短信登录流程，返回 token 与 me */
    async login(phone: string, ip = '10.0.0.' + (Number(phone.slice(-2)) || 1)) {
      const s = await call('POST', '/api/auth/sms', { body: { phone }, ip });
      if (!s.body.ok) throw new Error('sms: ' + s.body.msg);
      const r = await call('POST', '/api/auth/login', { body: { phone, code: s.body.data.devCode }, ip });
      if (!r.body.ok) throw new Error('login: ' + r.body.msg);
      return r.body.data as { token: string; user: { id: string }; accounts: any[] };
    },

    /** 直接建一个已改过密的管理员并登录 */
    async adminLogin(username = 'ops', role: 'super' | 'operator' = 'super', password = 'Passw0rd!') {
      await prisma.admin.upsert({ where: { username }, create: { username, name: username, role, passwordHash: await hashPassword(password) }, update: {} });
      const r = await call('POST', '/api/admin/auth/login', { body: { username, password } });
      if (!r.body.ok) throw new Error('admin login: ' + r.body.msg);
      return r.body.data.token as string;
    },
  };
}

export async function setup() {
  const app = await buildApp();
  return { app, api: client(app) };
}
