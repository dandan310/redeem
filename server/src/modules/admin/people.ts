/* 运营后台：门店档案（新增 / 编辑 / 重置绑定码）、门店成员（改角色 / 移除 / 强制下线）、后台账号（仅超级管理员） */
import { randomInt } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Db } from '../../db.ts';
import { audit } from '../../lib/audit.ts';
import { requireAdmin, revokeAllSessions } from '../../lib/auth.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { ok, parse, uuidSchema } from '../../lib/http.ts';
import { MEMBER_TYPES } from '../../lib/rules.ts';
import { uniqueBindCode, uniqueCode } from '../accounts.ts';
import { adminView, hashPassword, passwordSchema } from './auth.ts';

const idParam = z.object({ id: uuidSchema });

// 编辑时只改提交了的字段，所以字段本身不带默认值，新增时再补默认值
const accountFields = z.object({
  name: z.string().trim().min(1, '请填写门店名称').max(40),
  category: z.string().trim().max(20),
  unit: z.string().trim().max(30),
  contact: z.string().trim().max(20),
  phone: z.string().trim().max(20),
  districtId: uuidSchema.nullable(),
  memberType: z.union([z.enum(MEMBER_TYPES), z.literal('')]),
});
const accountCreate = accountFields.partial().required({ name: true }).transform((b) => ({ category: '', unit: '', contact: '', phone: '', districtId: null, memberType: '' as const, ...b }));

const SUPER = { roles: ['super' as const] };

/** 自动生成的初始密码：10 位，字母 + 数字（去掉易混淆字符） */
export function randomPassword() {
  const L = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', D = '23456789', A = L + D;
  const s = [L[randomInt(L.length)], D[randomInt(D.length)], ...Array.from({ length: 8 }, () => A[randomInt(A.length)])];
  for (let i = s.length - 1; i > 0; i--) { const j = randomInt(i + 1); [s[i], s[j]] = [s[j], s[i]]; }
  return s.join('');
}

async function checkDistrict(id: string | null | undefined) {
  if (id && !(await prisma.district.findUnique({ where: { id } }))) throw badRequest('商圈不存在');
}

/** 至少保留一名正常状态的超级管理员 */
async function keepSuper(db: Db, exceptId: string) {
  const n = await db.admin.count({ where: { role: 'super', status: 'active', id: { not: exceptId } } });
  if (!n) throw conflict('至少保留一名正常状态的超级管理员', 'LAST_SUPER');
}

export default async function adminPeopleRoutes(app: FastifyInstance) {
  /* ---------- 门店档案 ---------- */
  app.post('/api/admin/accounts', async (req) => {
    const { admin } = await requireAdmin(req);
    const b = parse(accountCreate, req.body);
    await checkDistrict(b.districtId);
    const a = await prisma.$transaction(async (tx) => {
      const a = await tx.account.create({ data: { ...b, kind: 'store', code: await uniqueCode(tx, 'M'), bindCode: await uniqueBindCode(tx) } });
      await audit(tx, req, admin.id, '新增商户', { type: 'account', id: a.id }, { name: a.name });
      return a;
    });
    return ok({ id: a.id, code: a.code, bindCode: a.bindCode });
  });

  // 只编辑门店档案；个人账号的姓名由用户自己维护
  app.patch('/api/admin/accounts/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(accountFields.partial(), req.body);
    await checkDistrict(b.districtId);
    const cur = await prisma.account.findUnique({ where: { id } });
    if (!cur || cur.kind !== 'store') throw notFound('门店不存在');
    await prisma.$transaction(async (tx) => {
      await tx.account.update({ where: { id }, data: b });
      await audit(tx, req, admin.id, '编辑商户', { type: 'account', id }, { name: b.name ?? cur.name, ...b });
    });
    return ok(null);
  });

  // 重置后旧绑定码立即失效，已绑定的成员不受影响
  app.post('/api/admin/accounts/:id/bind-code/reset', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const cur = await prisma.account.findUnique({ where: { id } });
    if (!cur || cur.kind !== 'store') throw notFound('门店不存在');
    const bindCode = await prisma.$transaction(async (tx) => {
      const bindCode = await uniqueBindCode(tx);
      await tx.account.update({ where: { id }, data: { bindCode } });
      await audit(tx, req, admin.id, '重置绑定码', { type: 'account', id }, { name: cur.name });
      return bindCode;
    });
    return ok({ bindCode });
  });

  /* ---------- 门店成员 ---------- */
  // 设为店长时，原店长降为店员（每店一名店长）
  app.patch('/api/admin/members/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { role } = parse(z.object({ role: z.enum(['owner', 'staff']) }), req.body);
    await prisma.$transaction(async (tx) => {
      const m = await tx.accountMember.findUnique({ where: { id } });
      if (!m || m.status !== 'active') throw notFound('成员不存在');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'store:' + m.accountId}))`;
      if (role === 'owner') await tx.accountMember.updateMany({ where: { accountId: m.accountId, role: 'owner', status: 'active', id: { not: id } }, data: { role: 'staff' } });
      await tx.accountMember.update({ where: { id }, data: { role } });
      await audit(tx, req, admin.id, role === 'owner' ? '设为店长' : '设为店员', { type: 'member', id }, { accountId: m.accountId, userId: m.userId });
    });
    return ok(null);
  });

  app.delete('/api/admin/members/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    await prisma.$transaction(async (tx) => {
      const m = await tx.accountMember.findUnique({ where: { id }, include: { account: true } });
      if (!m || m.account.kind !== 'store') throw notFound('成员不存在');
      const upd = await tx.accountMember.updateMany({ where: { id, status: 'active' }, data: { status: 'removed' } });
      if (!upd.count) throw notFound('成员不存在');
      await audit(tx, req, admin.id, '移除门店成员', { type: 'member', id }, { accountId: m.accountId, userId: m.userId });
    });
    return ok(null);
  });

  // 吊销该用户全部商户端登录
  app.post('/api/admin/users/:id/force-logout', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    if (!(await prisma.user.findUnique({ where: { id } }))) throw notFound('用户不存在');
    await revokeAllSessions(id, 'app');
    await audit(prisma, req, admin.id, '强制下线', { type: 'user', id });
    return ok(null);
  });

  /* ---------- 后台账号（仅超级管理员） ---------- */
  app.get('/api/admin/admins', async (req) => {
    await requireAdmin(req, SUPER);
    const rows = await prisma.admin.findMany({ orderBy: { createdAt: 'asc' } });
    return ok(rows.map(adminView));
  });

  // 不填初始密码时自动生成；初始密码只在响应里出现这一次，首次登录强制修改
  app.post('/api/admin/admins', async (req) => {
    const { admin } = await requireAdmin(req, SUPER);
    const b = parse(
      z.object({
        username: z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/, '账号为 3-20 位字母、数字或下划线'),
        name: z.string().trim().min(1, '请填写姓名').max(20),
        phone: z.string().trim().max(20).default(''),
        role: z.enum(['super', 'operator']).default('operator'),
        password: z.union([passwordSchema, z.literal('')]).default(''),
      }),
      req.body,
    );
    if (await prisma.admin.findUnique({ where: { username: b.username } })) throw conflict('账号已存在');
    const password = b.password || randomPassword();
    const a = await prisma.$transaction(async (tx) => {
      const a = await tx.admin.create({ data: { username: b.username, name: b.name, phone: b.phone, role: b.role, passwordHash: await hashPassword(password), mustChange: true } });
      await audit(tx, req, admin.id, '新增后台用户', { type: 'admin', id: a.id }, { username: a.username, role: a.role });
      return a;
    });
    return ok({ admin: adminView(a), password });
  });

  app.patch('/api/admin/admins/:id', async (req) => {
    const { admin } = await requireAdmin(req, SUPER);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1, '请填写姓名').max(20).optional(), phone: z.string().trim().max(20).optional(), role: z.enum(['super', 'operator']).optional() }), req.body);
    const a = await prisma.$transaction(async (tx) => {
      const cur = await tx.admin.findUnique({ where: { id } });
      if (!cur) throw notFound('用户不存在');
      if (b.role === 'operator' && cur.role === 'super') await keepSuper(tx, id);
      const a = await tx.admin.update({ where: { id }, data: b });
      await audit(tx, req, admin.id, '编辑后台用户', { type: 'admin', id }, { username: a.username, ...b });
      return a;
    });
    return ok(adminView(a));
  });

  // 重置密码：旧密码与已登录会话立即失效，下次登录须修改
  app.post('/api/admin/admins/:id/reset-password', async (req) => {
    const { admin } = await requireAdmin(req, SUPER);
    const { id } = parse(idParam, req.params);
    const cur = await prisma.admin.findUnique({ where: { id } });
    if (!cur) throw notFound('用户不存在');
    const password = randomPassword();
    await prisma.$transaction(async (tx) => {
      await tx.admin.update({ where: { id }, data: { passwordHash: await hashPassword(password), mustChange: true, failedCount: 0, lockedUntil: null } });
      await audit(tx, req, admin.id, '重置后台用户密码', { type: 'admin', id }, { username: cur.username });
    });
    if (id !== admin.id) await revokeAllSessions(id, 'admin');
    return ok({ password });
  });

  app.post('/api/admin/admins/:id/status', async (req) => {
    const { admin } = await requireAdmin(req, SUPER);
    const { id } = parse(idParam, req.params);
    const { status } = parse(z.object({ status: z.enum(['active', 'disabled']) }), req.body);
    if (id === admin.id) throw badRequest('不能停用自己');
    await prisma.$transaction(async (tx) => {
      const cur = await tx.admin.findUnique({ where: { id } });
      if (!cur) throw notFound('用户不存在');
      if (status === 'disabled' && cur.role === 'super') await keepSuper(tx, id);
      await tx.admin.update({ where: { id }, data: { status } });
      await audit(tx, req, admin.id, status === 'active' ? '启用后台用户' : '停用后台用户', { type: 'admin', id }, { username: cur.username });
    });
    if (status === 'disabled') await revokeAllSessions(id, 'admin');
    return ok(null);
  });
}
