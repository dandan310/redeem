/* 运营后台：权益管理、兑换订单处理（取消时退回积分与库存） */
import { sms } from '../../lib/sms.ts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { audit } from '../../lib/audit.ts';
import { requireAdmin } from '../../lib/auth.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { ok, pageQuery, parse, skipTake, uuidSchema } from '../../lib/http.ts';
import { refund } from '../points/service.ts';
import { orderView, rewardView } from '../app/rewards.ts';

const idParam = z.object({ id: uuidSchema });
const STALE = '状态已变化，请刷新后重试';

// 编辑时提交完整表单（与活动相同）
const rewardBody = z.object({
  name: z.string().trim().min(1, '请填写权益名称').max(40),
  desc: z.string().trim().max(500).default(''),
  category: z.string().trim().max(20).default(''),
  audience: z.enum(['all', 'merchant', 'person']).default('all'),
  cost: z.coerce.number().int('所需积分必须是整数').min(1, '所需积分至少 1 分').max(100000),
  stock: z.coerce.number().int('库存必须是整数').min(0, '库存不能为负').max(100000),
  cond: z.string().trim().max(100).default(''),
  valid: z.string().trim().max(100).default(''),
  active: z.boolean().optional(), // 不传则不改（新增时数据库默认上架）
  sort: z.coerce.number().int().optional(), // 不传则不改（新增时数据库默认 0）
});

// 订单流转：待处理 → 处理中 → 已完成；未完成的订单可取消
const NEXT: Record<string, string[]> = { pending: ['processing', 'cancelled'], processing: ['done', 'cancelled'], done: [], cancelled: [] };
const LABEL: Record<string, string> = { pending: '待处理', processing: '处理中', done: '已完成', cancelled: '已取消' };

export default async function adminRewardRoutes(app: FastifyInstance) {
  /* ---------- 权益 ---------- */
  app.get('/api/admin/rewards', async (req) => {
    await requireAdmin(req);
    const rows = await prisma.reward.findMany({ orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] });
    return ok(rows.map((r) => ({ ...rewardView(r), active: r.active, sort: r.sort, createdAt: r.createdAt })));
  });

  app.post('/api/admin/rewards', async (req) => {
    const { admin } = await requireAdmin(req);
    const b = parse(rewardBody, req.body);
    const r = await prisma.$transaction(async (tx) => {
      const r = await tx.reward.create({ data: b });
      await audit(tx, req, admin.id, '新增权益', { type: 'reward', id: r.id }, { name: r.name, cost: r.cost, stock: r.stock });
      return r;
    });
    return ok({ ...rewardView(r), active: r.active, sort: r.sort });
  });

  // 改分值只影响之后的兑换（订单保存兑换时的分值快照）
  app.patch('/api/admin/rewards/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(rewardBody, req.body);
    if (!(await prisma.reward.findUnique({ where: { id } }))) throw notFound('权益不存在');
    const r = await prisma.$transaction(async (tx) => {
      const r = await tx.reward.update({ where: { id }, data: b });
      await audit(tx, req, admin.id, '编辑权益', { type: 'reward', id }, { name: r.name, cost: r.cost, stock: r.stock });
      return r;
    });
    return ok({ ...rewardView(r), active: r.active, sort: r.sort });
  });

  app.post('/api/admin/rewards/:id/toggle', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const r = await prisma.reward.findUnique({ where: { id } });
    if (!r) throw notFound('权益不存在');
    await prisma.$transaction(async (tx) => {
      await tx.reward.update({ where: { id }, data: { active: !r.active } });
      await audit(tx, req, admin.id, r.active ? '下架权益' : '上架权益', { type: 'reward', id }, { name: r.name });
    });
    return ok({ id, active: !r.active });
  });

  /* ---------- 兑换订单 ---------- */
  app.get('/api/admin/orders', async (req) => {
    await requireAdmin(req);
    const q = parse(pageQuery.extend({ status: z.enum(['pending', 'processing', 'done', 'cancelled']).optional(), accountId: uuidSchema.optional() }), req.query);
    const where: Prisma.OrderWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.accountId ? { accountId: q.accountId } : {}) };
    const [items, total, counts] = await Promise.all([
      prisma.order.findMany({ where, include: { account: { select: { id: true, name: true, kind: true, code: true } } }, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      prisma.order.count({ where }),
      prisma.order.groupBy({ by: ['status'], _count: true }),
    ]);
    return ok({ items: items.map((o) => ({ ...orderView(o), account: o.account })), total, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) });
  });

  // 取消：同一事务内退回积分与库存
  app.patch('/api/admin/orders/:id', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ status: z.enum(['processing', 'done', 'cancelled']), reason: z.string().trim().max(200).default('') }), req.body);
    const res = await prisma.$transaction(async (tx) => {
      const o = await tx.order.findUnique({ where: { id } });
      if (!o) throw notFound('订单不存在');
      if (!NEXT[o.status]!.includes(b.status)) throw badRequest(`${LABEL[o.status]}的订单不能改为${LABEL[b.status]}`, 'BAD_TRANSITION');
      const upd = await tx.order.updateMany({ where: { id, status: o.status }, data: { status: b.status, ...(b.status === 'cancelled' ? { reason: b.reason } : {}) } });
      if (!upd.count) throw conflict(STALE, 'STALE');
      if (b.status === 'cancelled') {
        await refund(tx, { accountId: o.accountId, points: o.cost, title: '退回 · ' + o.name, refType: 'order', refId: o.id, operatorId: admin.id });
        await tx.reward.update({ where: { id: o.rewardId }, data: { stock: { increment: 1 } } });
      }
      await audit(tx, req, admin.id, '兑换订单' + LABEL[b.status], { type: 'order', id }, { no: o.no, name: o.name, ...(b.status === 'cancelled' ? { refund: o.cost, reason: b.reason } : {}) });
      const u = o.userId ? await tx.user.findUnique({ where: { id: o.userId }, select: { phone: true } }) : null;
      return { id, status: b.status, phone: u?.phone, name: o.name };
    });
    const STATUS_TEXT = { processing: '正在处理', done: '已完成', cancelled: '已取消，积分已退回' } as const;
    sms.notify(res.phone, 'order', { title: res.name, status: STATUS_TEXT[res.status] });
    return ok({ id: res.id, status: res.status });
  });
}
