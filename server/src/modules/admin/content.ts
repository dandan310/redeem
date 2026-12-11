/* 运营后台：内容文档、公益项目、商学院课程与到场发分、入会申请 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { audit } from '../../lib/audit.ts';
import { requireAdmin } from '../../lib/auth.ts';
import { checkContent, isImageUrl } from '../../lib/content.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { ok, parse, uuidSchema } from '../../lib/http.ts';
import { grant } from '../points/service.ts';
import { charityView } from '../app/site.ts';

const idParam = z.object({ id: uuidSchema });
const imageUrl = z.string().trim().max(500).refine(isImageUrl, '图片地址不正确').default('');
const LEAD_LABEL = { new: '待审核', contacted: '已联系', approved: '已通过', invalid: '未通过' } as const;

// 编辑时提交完整表单；sort / active 不传则不改
const charityBody = z.object({
  title: z.string().trim().min(1, '请填写项目名称').max(60),
  org: z.string().trim().max(40).default(''),
  summary: z.string().trim().max(100).default(''),
  desc: z.string().trim().max(3000).default(''),
  guide: z.string().trim().max(2000).default(''),
  target: z.coerce.number().int().min(0).max(1e9).default(0),
  raised: z.coerce.number().int().min(0).max(1e9).default(0),
  donors: z.coerce.number().int().min(0).max(1e7).default(0),
  image: imageUrl,
  active: z.boolean().optional(),
  sort: z.coerce.number().int().optional(),
});

const courseBody = z.object({
  title: z.string().trim().min(1, '请填写课程名称').max(60),
  teacher: z.string().trim().max(30).default(''),
  startAt: z.coerce.date({ message: '请填写上课时间' }),
  place: z.string().trim().max(60).default(''),
  points: z.coerce.number().int().min(0).max(10000).default(0),
  desc: z.string().trim().max(2000).default(''),
  active: z.boolean().optional(),
});

export default async function adminContentRoutes(app: FastifyInstance) {
  /* ---------- 内容文档 ---------- */
  app.get('/api/admin/contents', async (req) => {
    await requireAdmin(req);
    const rows = await prisma.content.findMany();
    return ok(Object.fromEntries(rows.map((r) => [r.key, { value: r.value, version: r.version }])));
  });

  // 整份保存；version 为读取时的版本（新建传 0），与当前版本不一致说明别人改过，拒绝覆盖
  app.put('/api/admin/contents/:key', async (req) => {
    const { admin } = await requireAdmin(req);
    const { key } = req.params as { key: string };
    const b = parse(z.object({ value: z.unknown(), version: z.coerce.number().int().min(0) }), req.body);
    checkContent(key, b.value);
    const value = b.value as Prisma.InputJsonValue;
    const version = await prisma.$transaction(async (tx) => {
      let next: number;
      if (b.version === 0) {
        if (await tx.content.findUnique({ where: { key } })) throw conflict('内容已被他人修改，请刷新后重试', 'STALE');
        await tx.content.create({ data: { key, value, updatedBy: admin.id } });
        next = 1;
      } else {
        const upd = await tx.content.updateMany({ where: { key, version: b.version }, data: { value, version: { increment: 1 }, updatedBy: admin.id } });
        if (!upd.count) throw conflict('内容已被他人修改，请刷新后重试', 'STALE');
        next = b.version + 1;
      }
      await audit(tx, req, admin.id, '更新内容', { type: 'content', id: null }, { key });
      return next;
    });
    return ok({ key, version });
  });

  /* ---------- 公益项目 ---------- */
  app.get('/api/admin/charity', async (req) => {
    await requireAdmin(req);
    const [rows, pending] = await Promise.all([
      prisma.charityProject.findMany({ orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] }),
      prisma.claim.groupBy({ by: ['projectId'], where: { kind: 'charity', status: 'pending' }, _count: true }),
    ]);
    const pend = new Map(pending.map((p) => [p.projectId, p._count]));
    return ok(rows.map((p) => ({ ...charityView(p), active: p.active, pending: pend.get(p.id) ?? 0 })));
  });

  app.post('/api/admin/charity', async (req) => {
    const { admin } = await requireAdmin(req);
    const { image, ...b } = parse(charityBody, req.body);
    const p = await prisma.$transaction(async (tx) => {
      const p = await tx.charityProject.create({ data: { ...b, coverUrl: image } });
      await audit(tx, req, admin.id, '新增公益项目', { type: 'charity', id: p.id }, { title: p.title });
      return p;
    });
    return ok({ ...charityView(p), active: p.active });
  });

  app.patch('/api/admin/charity/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { image, ...b } = parse(charityBody, req.body);
    if (!(await prisma.charityProject.findUnique({ where: { id } }))) throw notFound('公益项目不存在');
    const p = await prisma.$transaction(async (tx) => {
      const p = await tx.charityProject.update({ where: { id }, data: { ...b, coverUrl: image } });
      await audit(tx, req, admin.id, '编辑公益项目', { type: 'charity', id }, { title: p.title, raised: p.raised, donors: p.donors });
      return p;
    });
    return ok({ ...charityView(p), active: p.active });
  });

  // 排序 / 上下线：只改提交的字段
  app.patch('/api/admin/charity/:id/meta', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ active: z.boolean().optional(), sort: z.coerce.number().int().optional() }), req.body);
    const cur = await prisma.charityProject.findUnique({ where: { id } });
    if (!cur) throw notFound('公益项目不存在');
    await prisma.$transaction(async (tx) => {
      await tx.charityProject.update({ where: { id }, data: b });
      if (b.active !== undefined) await audit(tx, req, admin.id, b.active ? '上线公益项目' : '下线公益项目', { type: 'charity', id }, { title: cur.title });
    });
    return ok(null);
  });

  /* ---------- 商学院课程 ---------- */
  app.get('/api/admin/courses', async (req) => {
    await requireAdmin(req);
    const rows = await prisma.course.findMany({ include: { awards: { select: { accountId: true } } }, orderBy: { startAt: 'desc' } });
    return ok(rows.map(({ awards, ...c }) => ({ ...c, awarded: awards.map((a) => a.accountId) })));
  });

  app.post('/api/admin/courses', async (req) => {
    const { admin } = await requireAdmin(req);
    const b = parse(courseBody, req.body);
    const c = await prisma.$transaction(async (tx) => {
      const c = await tx.course.create({ data: b });
      await audit(tx, req, admin.id, '新增课程', { type: 'course', id: c.id }, { title: c.title });
      return c;
    });
    return ok(c);
  });

  app.patch('/api/admin/courses/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(courseBody, req.body);
    if (!(await prisma.course.findUnique({ where: { id } }))) throw notFound('课程不存在');
    const c = await prisma.$transaction(async (tx) => {
      const c = await tx.course.update({ where: { id }, data: b });
      await audit(tx, req, admin.id, '编辑课程', { type: 'course', id }, { title: c.title });
      return c;
    });
    return ok(c);
  });

  // 已发过分的课程保留记录，不能删除
  app.delete('/api/admin/courses/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const c = await prisma.course.findUnique({ where: { id }, include: { _count: { select: { awards: true } } } });
    if (!c) throw notFound('课程不存在');
    if (c._count.awards) throw conflict('该课程已发过到场积分，不能删除', 'HAS_AWARDS');
    await prisma.$transaction(async (tx) => {
      await tx.course.delete({ where: { id } });
      await audit(tx, req, admin.id, '删除课程', { type: 'course', id }, { title: c.title });
    });
    return ok(null);
  });

  // 按到场名单发分：每家门店按课程分值发商圈共生值；同一门店同一课程只发一次（主键保证，重复勾选的跳过）
  app.post('/api/admin/courses/:id/award', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { accountIds } = parse(z.object({ accountIds: z.array(uuidSchema).min(1, '请勾选到场门店').max(500) }), req.body);
    const res = await prisma.$transaction(async (tx) => {
      const c = await tx.course.findUnique({ where: { id } });
      if (!c) throw notFound('课程不存在');
      const stores = await tx.account.findMany({ where: { id: { in: [...new Set(accountIds)] }, kind: 'store', status: 'active' }, select: { id: true } });
      if (stores.length !== new Set(accountIds).size) throw badRequest('门店不存在或已停用');
      const done: string[] = [];
      for (const s of stores) {
        const n = await tx.$executeRaw`INSERT INTO course_awards (course_id, account_id, points, operator_id) VALUES (${id}::uuid, ${s.id}::uuid, ${c.points}, ${admin.id}::uuid) ON CONFLICT DO NOTHING`;
        if (!n) continue;
        if (c.points > 0) await grant(tx, { accountId: s.id, section: 'synergy', points: c.points, title: '商学院到场 · ' + c.title, refType: 'course', refId: c.id, operatorId: admin.id });
        done.push(s.id);
      }
      if (done.length) await audit(tx, req, admin.id, '商学院到场发分', { type: 'course', id }, { title: c.title, count: done.length, points: c.points });
      return { count: done.length, points: c.points, accountIds: done };
    });
    return ok(res);
  });

  /* ---------- 入会申请 ---------- */
  app.get('/api/admin/leads', async (req) => {
    await requireAdmin(req);
    const rows = await prisma.lead.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
    // 该手机号已绑定的门店（审核通过后标记为会员）
    const users = await prisma.user.findMany({
      where: { phone: { in: [...new Set(rows.map((r) => r.phone))] } },
      include: { members: { where: { status: 'active', account: { kind: 'store' } }, include: { account: { select: { id: true, name: true, memberType: true } } } } },
    });
    const byPhone = new Map(users.map((u) => [u.phone, u.members.map((m) => m.account)]));
    return ok(rows.map((l) => ({ ...l, stores: byPhone.get(l.phone) ?? [] })));
  });

  app.patch('/api/admin/leads/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ status: z.enum(['new', 'contacted', 'approved', 'invalid']).optional(), note: z.string().trim().max(500).optional() }), req.body);
    const res = await prisma.$transaction(async (tx) => {
      const l = await tx.lead.findUnique({ where: { id } });
      if (!l) throw notFound('申请不存在');
      await tx.lead.update({ where: { id }, data: { ...b, ...(b.status && b.status !== l.status ? { reviewedBy: admin.id, reviewedAt: new Date() } : {}) } });
      const marked: string[] = [];
      if (b.status === 'approved' && l.status !== 'approved') {
        const stores = await tx.account.findMany({ where: { kind: 'store', members: { some: { status: 'active', user: { phone: l.phone } } } } });
        for (const s of stores) { await tx.account.update({ where: { id: s.id }, data: { memberType: l.type } }); marked.push(s.name); }
      }
      if (b.status && b.status !== l.status) await audit(tx, req, admin.id, '入会申请' + LEAD_LABEL[b.status], { type: 'lead', id }, { name: l.name, company: l.company, marked });
      else if (b.note !== undefined) await audit(tx, req, admin.id, '入会申请备注', { type: 'lead', id }, { name: l.name });
      return { marked };
    });
    return ok(res);
  });
}
