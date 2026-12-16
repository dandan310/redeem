/* 商户端：活动列表、活动申报、我的申报、积分明细、年度贡献值 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Prisma, Task, District } from '../../generated/prisma/client.ts';
import { optionalAccount, requireAccount } from '../../lib/auth.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { ok, pageQuery, parse, skipTake, uuidSchema } from '../../lib/http.ts';
import { AUDIENCES, TASK_CATS, audienceOk } from '../../lib/rules.ts';
import { yearOf } from '../../lib/time.ts';
import { exists, fileUrl, ownsKey, userOwner } from '../../lib/storage.ts';
import { pointsSummary } from '../points/service.ts';

type TaskWithDistricts = Task & { districts: { district: District }[] };

export const taskView = (t: TaskWithDistricts) => ({
  id: t.id, title: t.title, cat: t.cat, section: t.section, audience: t.audience, form: t.form,
  points: t.points, pointsText: t.pointsText, verify: t.verify, desc: t.desc, signup: t.signup, join: t.join, finish: t.finish,
  startAt: t.startAt, endAt: t.endAt,
  districts: t.districts.map((d) => ({ id: d.district.id, name: d.district.name })), // 空 = 全域活动
});

/** 当前可参加：已上架且在活动时间内 */
const openNow = (): Prisma.TaskWhereInput => {
  const now = new Date();
  return { active: true, AND: [{ OR: [{ startAt: null }, { startAt: { lte: now } }] }, { OR: [{ endAt: null }, { endAt: { gte: now } }] }] };
};

// 凭证图片：先 POST /api/uploads 得到 key，再随申报提交；只能引用自己上传的文件
export const imageKeys = z.array(z.string().max(200)).max(6, '最多 6 张图片').default([]);
export async function checkOwnImages(userId: string, keys: string[]) {
  for (const k of keys) if (!ownsKey(k, userOwner(userId)) || !(await exists(k))) throw badRequest('图片不存在，请重新上传', 'BAD_IMAGE');
}

export default async function taskRoutes(app: FastifyInstance) {
  // 活动列表：scope=local 当前商圈、global 全域、all 全部；登录并选了账号时按参与对象过滤
  app.get('/api/tasks', async (req) => {
    const q = parse(z.object({ districtId: uuidSchema.optional(), scope: z.enum(['local', 'global', 'all']).default('all'), cat: z.enum(TASK_CATS).optional() }), req.query);
    const ctx = await optionalAccount(req);
    const where: Prisma.TaskWhereInput = { ...openNow(), ...(q.cat ? { cat: q.cat } : {}) };
    if (ctx) where.audience = { in: ['all', ctx.account.kind === 'person' ? 'person' : 'merchant'] };
    if (q.scope === 'global') where.districts = { none: {} };
    if (q.scope === 'local') {
      if (!q.districtId) throw badRequest('请选择商圈');
      where.districts = { some: { districtId: q.districtId } };
    }
    const list = await prisma.task.findMany({ where, include: { districts: { include: { district: true } } }, orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }] });
    return ok(list.map(taskView));
  });

  app.get('/api/tasks/:id', async (req) => {
    const { id } = parse(z.object({ id: uuidSchema }), req.params);
    const t = await prisma.task.findUnique({ where: { id }, include: { districts: { include: { district: true } } } });
    if (!t || !t.active) throw notFound('活动不存在或已下架');
    return ok(taskView(t));
  });

  // 活动申报：分值、板块、标题取自活动（服务端决定），后台审核时可调整分值
  app.post('/api/claims', async (req) => {
    const { user, account } = await requireAccount(req);
    const b = parse(z.object({ taskId: uuidSchema, note: z.string().trim().max(500).default(''), imageUrls: imageKeys }), req.body);
    await checkOwnImages(user.id, b.imageUrls);
    const task = await prisma.task.findFirst({ where: { id: b.taskId, ...openNow() } });
    if (!task) throw notFound('活动不存在、已下架或不在活动时间内');
    if (!audienceOk(task.audience, account.kind)) throw badRequest('该活动' + AUDIENCES[task.audience] + '参加', 'AUDIENCE');
    if (await prisma.claim.findFirst({ where: { accountId: account.id, taskId: task.id, status: 'pending' } })) throw conflict('该活动已有待审核的申报');
    const c = await prisma.claim.create({
      data: { accountId: account.id, userId: user.id, kind: 'task', taskId: task.id, section: task.section, title: task.title, points: task.points, note: b.note, imageUrls: b.imageUrls },
    });
    return ok(claimView(c));
  });

  app.get('/api/claims/mine', async (req) => {
    const { account } = await requireAccount(req);
    const q = parse(pageQuery.extend({ status: z.enum(['pending', 'approved', 'rejected', 'revoked', 'withdrawn']).optional() }), req.query);
    const where: Prisma.ClaimWhereInput = { accountId: account.id, ...(q.status ? { status: q.status } : {}) };
    const [items, total] = await Promise.all([prisma.claim.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }), prisma.claim.count({ where })]);
    return ok({ items: items.map(claimView), total });
  });

  // 撤回申报：只能撤回本账号审核中的申报（与后台审核用同一状态条件，先到先得）；凭证文件保留
  app.post('/api/claims/:id/withdraw', async (req) => {
    const { account } = await requireAccount(req);
    const { id } = parse(z.object({ id: uuidSchema }), req.params);
    const c = await prisma.claim.findFirst({ where: { id, accountId: account.id } });
    if (!c) throw notFound('申报不存在');
    const upd = await prisma.claim.updateMany({ where: { id, accountId: account.id, status: 'pending' }, data: { status: 'withdrawn' } });
    if (!upd.count) throw conflict('该申报已审核，不能撤回', 'NOT_PENDING');
    return ok({ id, status: 'withdrawn' });
  });

  // 积分明细（全部流水，含兑换扣分）
  app.get('/api/ledger', async (req) => {
    const { account } = await requireAccount(req);
    const q = parse(pageQuery.extend({ section: z.enum(['donation', 'synergy', 'community']).optional(), year: z.coerce.number().int().optional() }), req.query);
    const where: Prisma.LedgerWhereInput = { accountId: account.id, ...(q.section ? { section: q.section } : {}), ...(q.year ? { year: q.year } : {}) };
    const [items, total] = await Promise.all([prisma.ledger.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }), prisma.ledger.count({ where })]);
    return ok({ items: items.map((l) => ({ id: l.id, type: l.type, section: l.section, points: l.points, title: l.title, year: l.year, createdAt: l.createdAt })), total });
  });

  // 年度贡献值：三大板块构成 + 本年度获得明细
  app.get('/api/contrib', async (req) => {
    const { account } = await requireAccount(req);
    const q = parse(z.object({ year: z.coerce.number().int().optional(), section: z.enum(['donation', 'synergy', 'community']).optional() }), req.query);
    const year = q.year ?? yearOf();
    const summary = await pointsSummary(prisma, account, year);
    const items = await prisma.ledger.findMany({
      where: { accountId: account.id, year, type: { in: ['earn', 'revoke', 'adjust'] }, ...(q.section ? { section: q.section } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return ok({ ...summary, items: items.map((l) => ({ id: l.id, type: l.type, section: l.section, points: l.points, title: l.title, createdAt: l.createdAt })) });
  });
}

export const claimView = (c: { id: string; kind: string; taskId: string | null; projectId: string | null; amount: number | null; section: string; title: string; points: number; note: string; imageUrls: string[]; status: string; reason: string; createdAt: Date; reviewedAt: Date | null }) => ({
  id: c.id, kind: c.kind, taskId: c.taskId, projectId: c.projectId, amount: c.amount == null ? null : c.amount / 100, // 元
  section: c.section, title: c.title, points: c.points, note: c.note, imageUrls: c.imageUrls.map((k) => fileUrl(k)),
  status: c.status, reason: c.reason, createdAt: c.createdAt, reviewedAt: c.reviewedAt,
});
