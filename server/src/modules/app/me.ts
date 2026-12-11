/* 商户端：我的身份、开通个人账号、绑定门店、申请入驻、商圈、门店成员 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { User } from '../../generated/prisma/client.ts';
import { requireAccount, requireUser } from '../../lib/auth.ts';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.ts';
import { ok, parse, phoneSchema, uuidSchema } from '../../lib/http.ts';
import { checkOwnImages } from './tasks.ts';
import { accountView, uniqueCode } from '../accounts.ts';

/** 登录后 / GET /api/me 返回：用户、可切换的账号（门店与个人）、待审核的绑定与入驻 */
export async function meView(user: User) {
  const members = await prisma.accountMember.findMany({
    where: { userId: user.id, status: { in: ['active', 'pending'] } },
    include: { account: { include: { district: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const accounts = [];
  for (const m of members) if (m.status === 'active' && m.account.status === 'active') accounts.push(await accountView(prisma, m.account, m.role));
  const pendingBinds = members.filter((m) => m.status === 'pending').map((m) => ({ id: m.id, accountId: m.accountId, accountName: m.account.name, createdAt: m.createdAt }));
  const pendingApplications = await prisma.application.findMany({ where: { userId: user.id, status: 'pending' }, select: { id: true, name: true, createdAt: true } });
  return { user: { id: user.id, phone: user.phone, name: user.name }, accounts, pendingBinds, pendingApplications };
}

// 同一用户 / 同一门店的并发操作串行化（事务结束自动释放）
const lockKey = (tx: { $executeRaw: typeof prisma.$executeRaw }, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;

export default async function meRoutes(app: FastifyInstance) {
  app.get('/api/me', async (req) => {
    const { user } = await requireUser(req);
    return ok(await meView(user));
  });

  app.patch('/api/me', async (req) => {
    const { user } = await requireUser(req);
    const { name } = parse(z.object({ name: z.string().trim().min(1, '请填写称呼').max(20, '称呼最多 20 个字') }), req.body);
    const u = await prisma.user.update({ where: { id: user.id }, data: { name } });
    return ok({ id: u.id, phone: u.phone, name: u.name });
  });

  // 非麓之山湖商户：开通个人账号（每人一个，重复调用返回已有的）
  app.post('/api/accounts/personal', async (req) => {
    const { user } = await requireUser(req);
    const account = await prisma.$transaction(async (tx) => {
      await lockKey(tx, 'personal:' + user.id);
      const has = await tx.accountMember.findFirst({ where: { userId: user.id, status: 'active', account: { kind: 'person' } }, include: { account: true } });
      if (has) return has.account;
      const a = await tx.account.create({ data: { kind: 'person', name: user.name || '个人用户', category: '非麓之山湖商户', contact: user.name, phone: user.phone, code: await uniqueCode(tx, 'P') } });
      await tx.accountMember.create({ data: { userId: user.id, accountId: a.id, role: 'owner', status: 'active', note: '开通个人账号' } });
      return a;
    });
    return ok(await accountView(prisma, account, 'owner'));
  });

  // 用店长给的绑定码立即绑定：门店还没有店长时成为店长，否则为店员
  app.post('/api/bind/code', async (req) => {
    const { user } = await requireUser(req);
    // accountId 选填：在绑定页先选了门店时传入，绑定码必须属于这家门店
    const { code, accountId } = parse(z.object({ code: z.string().trim().toUpperCase().min(4, '请输入绑定码'), accountId: uuidSchema.optional() }), req.body);
    const account = await prisma.account.findUnique({ where: { bindCode: code }, include: { district: true } });
    if (!account || account.kind !== 'store' || account.status !== 'active' || (accountId && account.id !== accountId)) throw notFound('绑定码无效，请向店长确认', 'BIND_CODE_INVALID');
    const role = await prisma.$transaction(async (tx) => {
      await lockKey(tx, 'store:' + account.id);
      const ex = await tx.accountMember.findUnique({ where: { userId_accountId: { userId: user.id, accountId: account.id } } });
      if (ex?.status === 'active') throw conflict('你已绑定该门店');
      const hasOwner = await tx.accountMember.count({ where: { accountId: account.id, role: 'owner', status: 'active' } });
      const role = hasOwner ? 'staff' : 'owner';
      if (ex) await tx.accountMember.update({ where: { id: ex.id }, data: { status: 'active', role, note: '绑定码绑定' } });
      else await tx.accountMember.create({ data: { userId: user.id, accountId: account.id, role, status: 'active', note: '绑定码绑定' } });
      return role;
    });
    return ok(await accountView(prisma, account, role));
  });

  // 没有绑定码：提交绑定申请，后台审核
  app.post('/api/bind/request', async (req) => {
    const { user } = await requireUser(req);
    const b = parse(z.object({ accountId: uuidSchema, note: z.string().trim().max(200).default(''), photoUrl: z.string().max(200).default('') }), req.body);
    if (b.photoUrl) await checkOwnImages(user.id, [b.photoUrl]); // 门头照 / 工作照：先上传得到 key
    const account = await prisma.account.findUnique({ where: { id: b.accountId } });
    if (!account || account.kind !== 'store' || account.status !== 'active') throw notFound('门店不存在');
    const ex = await prisma.accountMember.findUnique({ where: { userId_accountId: { userId: user.id, accountId: account.id } } });
    if (ex?.status === 'active') throw conflict('你已绑定该门店');
    if (ex?.status === 'pending') throw conflict('已提交过申请，请等待审核');
    const data = { status: 'pending' as const, role: 'staff' as const, note: b.note, photoUrl: b.photoUrl, reviewedAt: null, reviewedBy: null };
    const m = ex ? await prisma.accountMember.update({ where: { id: ex.id }, data }) : await prisma.accountMember.create({ data: { ...data, userId: user.id, accountId: account.id } });
    return ok({ id: m.id, status: m.status });
  });

  // 门店不在列表：申请入驻，后台审核通过后建门店，申请人成为店长
  app.post('/api/applications', async (req) => {
    const { user } = await requireUser(req);
    const b = parse(
      z.object({
        name: z.string().trim().min(1, '请填写门店名称').max(50),
        category: z.string().trim().max(30).default(''),
        contact: z.string().trim().min(1, '请填写联系人').max(20),
        phone: phoneSchema,
        unit: z.string().trim().max(50).default(''),
        districtId: uuidSchema.optional(),
      }),
      req.body,
    );
    if (b.districtId && !(await prisma.district.findFirst({ where: { id: b.districtId, active: true } }))) throw badRequest('商圈不存在');
    if (await prisma.application.findFirst({ where: { userId: user.id, status: 'pending' } })) throw conflict('已有入驻申请在审核中');
    const a = await prisma.application.create({ data: { ...b, userId: user.id } });
    return ok({ id: a.id, status: a.status });
  });

  app.get('/api/districts', async () => {
    const list = await prisma.district.findMany({ where: { active: true }, orderBy: [{ sort: 'asc' }, { name: 'asc' }], select: { id: true, name: true } });
    return ok(list);
  });

  // 绑定页搜索门店
  app.get('/api/stores', async (req) => {
    await requireUser(req);
    const q = parse(z.object({ q: z.string().trim().max(30).default(''), districtId: uuidSchema.optional() }), req.query);
    const list = await prisma.account.findMany({
      where: { kind: 'store', status: 'active', ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}), ...(q.districtId ? { districtId: q.districtId } : {}) },
      include: { district: true },
      orderBy: { name: 'asc' },
      take: q.q ? 30 : 300,
    });
    return ok(list.map((a) => ({ id: a.id, name: a.name, category: a.category, code: a.code, unit: a.unit, district: a.district ? { id: a.district.id, name: a.district.name } : null })));
  });

  // 门店成员：店长可见绑定码
  app.get('/api/members', async (req) => {
    const { user, account, member } = await requireAccount(req);
    const list = await prisma.accountMember.findMany({ where: { accountId: account.id, status: 'active' }, include: { user: true }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] });
    return ok({
      bindCode: member.role === 'owner' && account.kind === 'store' ? account.bindCode : undefined,
      members: list.map((m) => ({ id: m.id, role: m.role, name: m.user.name, phone: m.user.phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2'), me: m.userId === user.id, createdAt: m.createdAt })),
    });
  });

  // 店长移除本店店员：立即失去该门店权限（已登录的会话下一次请求即被拒绝）
  app.delete('/api/members/:id', async (req) => {
    const { account, member } = await requireAccount(req);
    const { id } = parse(z.object({ id: uuidSchema }), req.params);
    if (member.role !== 'owner' || account.kind !== 'store') throw forbidden('只有店长可以移除成员');
    const n = await prisma.accountMember.updateMany({ where: { id, accountId: account.id, role: 'staff', status: 'active' }, data: { status: 'removed' } });
    if (!n.count) throw notFound('成员不存在或已移除');
    return ok(null);
  });
}
