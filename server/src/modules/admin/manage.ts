/* 运营后台：商圈、活动、商户 / 个人账号列表、操作日志 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { audit } from '../../lib/audit.ts';
import { requireAdmin } from '../../lib/auth.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { ok, pageQuery, parse, skipTake, uuidSchema } from '../../lib/http.ts';
import { CAT_SECTION, TASK_CATS } from '../../lib/rules.ts';
import { pointsSummary } from '../points/service.ts';
import { taskView } from '../app/tasks.ts';

const idParam = z.object({ id: uuidSchema });

// 编辑时只改提交了的字段（不带默认值），新增时补默认值
const districtFields = z.object({ name: z.string().trim().min(1, '请填写商圈名称').max(30), sort: z.coerce.number().int(), active: z.boolean() });
const districtBody = districtFields.partial().required({ name: true }).transform((b) => ({ sort: 0, active: true, ...b }));

const taskBody = z
  .object({
    title: z.string().trim().min(1, '请填写活动名称').max(60),
    cat: z.enum(TASK_CATS, { message: '活动分类不正确' }),
    audience: z.enum(['all', 'merchant', 'person']).default('all'),
    form: z.string().trim().max(30).default(''),
    points: z.coerce.number().int().min(0).max(100000),
    pointsText: z.string().trim().max(30).default(''),
    verify: z.string().trim().max(200).default(''),
    desc: z.string().trim().max(2000).default(''),
    signup: z.string().trim().max(500).default(''),
    join: z.string().trim().max(500).default(''),
    finish: z.string().trim().max(500).default(''),
    startAt: z.coerce.date().nullable().default(null),
    endAt: z.coerce.date().nullable().default(null),
    districtIds: z.array(uuidSchema).max(50).default([]), // 空 = 全域活动
    active: z.boolean().optional(), // 不传则不改（新增时数据库默认上架）
    sort: z.coerce.number().int().optional(), // 不传则不改（新增时数据库默认 0）
  })
  .refine((t) => !t.startAt || !t.endAt || t.startAt <= t.endAt, { message: '结束时间不能早于开始时间' });

const taskInclude = { districts: { include: { district: true } } } as const;

export default async function adminManageRoutes(app: FastifyInstance) {
  /* ---------- 商圈 ---------- */
  app.get('/api/admin/districts', async (req) => {
    await requireAdmin(req);
    return ok(await prisma.district.findMany({ orderBy: [{ sort: 'asc' }, { name: 'asc' }] }));
  });

  app.post('/api/admin/districts', async (req) => {
    const { admin } = await requireAdmin(req);
    const b = parse(districtBody, req.body);
    if (await prisma.district.findUnique({ where: { name: b.name } })) throw conflict('商圈名称已存在');
    const d = await prisma.$transaction(async (tx) => {
      const d = await tx.district.create({ data: b });
      await audit(tx, req, admin.id, '新增商圈', { type: 'district', id: d.id }, { name: d.name });
      return d;
    });
    return ok(d);
  });

  app.patch('/api/admin/districts/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(districtFields.partial(), req.body);
    if (b.name && (await prisma.district.findFirst({ where: { name: b.name, id: { not: id } } }))) throw conflict('商圈名称已存在');
    const d = await prisma.$transaction(async (tx) => {
      const d = await tx.district.update({ where: { id }, data: b }).catch(() => { throw notFound('商圈不存在'); });
      await audit(tx, req, admin.id, '编辑商圈', { type: 'district', id }, b);
      return d;
    });
    return ok(d);
  });

  /* ---------- 活动 ---------- */
  app.get('/api/admin/tasks', async (req) => {
    await requireAdmin(req);
    const q = parse(pageQuery.extend({ active: z.enum(['true', 'false']).optional(), cat: z.enum(TASK_CATS).optional(), districtId: uuidSchema.optional() }), req.query);
    const where: Prisma.TaskWhereInput = {
      ...(q.active ? { active: q.active === 'true' } : {}),
      ...(q.cat ? { cat: q.cat } : {}),
      ...(q.districtId ? { districts: { some: { districtId: q.districtId } } } : {}),
    };
    const [items, total] = await Promise.all([prisma.task.findMany({ where, include: taskInclude, orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }], ...skipTake(q) }), prisma.task.count({ where })]);
    return ok({ items: items.map((t) => ({ ...taskView(t), active: t.active, sort: t.sort, createdAt: t.createdAt })), total });
  });

  async function checkDistricts(ids: string[]) {
    if (ids.length && (await prisma.district.count({ where: { id: { in: ids } } })) !== new Set(ids).size) throw badRequest('商圈不存在');
  }

  // 保存活动时板块由分类决定
  app.post('/api/admin/tasks', async (req) => {
    const { admin } = await requireAdmin(req);
    const { districtIds, ...b } = parse(taskBody, req.body);
    await checkDistricts(districtIds);
    const t = await prisma.$transaction(async (tx) => {
      const t = await tx.task.create({ data: { ...b, section: CAT_SECTION[b.cat], districts: { create: [...new Set(districtIds)].map((districtId) => ({ districtId })) } }, include: taskInclude });
      await audit(tx, req, admin.id, '新增活动', { type: 'task', id: t.id }, { title: t.title });
      return t;
    });
    return ok({ ...taskView(t), active: t.active, sort: t.sort });
  });

  app.patch('/api/admin/tasks/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { districtIds, ...b } = parse(taskBody, req.body); // 编辑时提交完整表单
    await checkDistricts(districtIds);
    if (!(await prisma.task.findUnique({ where: { id } }))) throw notFound('活动不存在');
    const t = await prisma.$transaction(async (tx) => {
      await tx.taskDistrict.deleteMany({ where: { taskId: id } });
      const t = await tx.task.update({ where: { id }, data: { ...b, section: CAT_SECTION[b.cat], districts: { create: [...new Set(districtIds)].map((districtId) => ({ districtId })) } }, include: taskInclude });
      await audit(tx, req, admin.id, '编辑活动', { type: 'task', id }, { title: t.title });
      return t;
    });
    return ok({ ...taskView(t), active: t.active, sort: t.sort });
  });

  app.post('/api/admin/tasks/:id/toggle', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const t = await prisma.task.findUnique({ where: { id } });
    if (!t) throw notFound('活动不存在');
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: { active: !t.active } });
      await audit(tx, req, admin.id, t.active ? '下架活动' : '上架活动', { type: 'task', id }, { title: t.title });
    });
    return ok({ id, active: !t.active });
  });

  /* ---------- 商户 / 个人账号 ---------- */
  app.get('/api/admin/accounts', async (req) => {
    await requireAdmin(req);
    const q = parse(pageQuery.extend({ kind: z.enum(['store', 'person']).default('store'), q: z.string().trim().max(30).default(''), districtId: uuidSchema.optional() }), req.query);
    const where: Prisma.AccountWhereInput = {
      kind: q.kind,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q.toUpperCase() } }, { phone: { contains: q.q } }] } : {}),
      ...(q.districtId ? { districtId: q.districtId } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.account.findMany({ where, include: { district: true, _count: { select: { members: { where: { status: 'active' } } } } }, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      prisma.account.count({ where }),
    ]);
    const items = [];
    for (const a of rows) {
      const s = await pointsSummary(prisma, a);
      items.push({ id: a.id, kind: a.kind, name: a.name, category: a.category, unit: a.unit, code: a.code, bindCode: a.bindCode, district: a.district ? { id: a.district.id, name: a.district.name } : null, memberType: a.memberType, contact: a.contact, phone: a.phone, status: a.status, members: a._count.members, createdAt: a.createdAt, ...s });
    }
    return ok({ items, total });
  });

  /* ---------- 操作日志 ---------- */
  app.get('/api/admin/audit-logs', async (req) => {
    await requireAdmin(req);
    const q = parse(pageQuery.extend({ adminId: uuidSchema.optional(), targetType: z.string().max(30).optional() }), req.query);
    const where: Prisma.AuditLogWhereInput = { ...(q.adminId ? { adminId: q.adminId } : {}), ...(q.targetType ? { targetType: q.targetType } : {}) };
    const [items, total] = await Promise.all([prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }), prisma.auditLog.count({ where })]);
    const admins = await prisma.admin.findMany({ where: { id: { in: [...new Set(items.map((i) => i.adminId).filter((x): x is string => !!x))] } }, select: { id: true, name: true, username: true } });
    const byId = new Map(admins.map((a) => [a.id, a]));
    return ok({ items: items.map((i) => ({ ...i, admin: i.adminId ? byId.get(i.adminId) ?? null : null })), total });
  });
}
