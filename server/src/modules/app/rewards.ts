/* 商户端：权益列表、兑换下单、我的兑换 */
import { randomInt } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Tx } from '../../db.ts';
import { Prisma } from '../../generated/prisma/client.ts';
import type { Order, Reward } from '../../generated/prisma/client.ts';
import { optionalAccount, requireAccount } from '../../lib/auth.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { ok, pageQuery, parse, skipTake, uuidSchema } from '../../lib/http.ts';
import { AUDIENCES, audienceOk } from '../../lib/rules.ts';
import { refund, spend } from '../points/service.ts';

export const rewardView = (r: Reward) => ({ id: r.id, name: r.name, desc: r.desc, category: r.category, audience: r.audience, cost: r.cost, stock: r.stock, cond: r.cond, valid: r.valid });
export const orderView = (o: Order) => ({ id: o.id, no: o.no, rewardId: o.rewardId, name: o.name, cost: o.cost, status: o.status, reason: o.reason, createdAt: o.createdAt, updatedAt: o.updatedAt });

/** 订单号：DH + 北京时间 yyMMdd + 6 位随机数 */
async function orderNo(tx: Tx) {
  const d = new Date(Date.now() + 8 * 3600_000).toISOString().slice(2, 10).replace(/-/g, '');
  for (let i = 0; i < 20; i++) {
    const no = 'DH' + d + String(randomInt(0, 1_000_000)).padStart(6, '0');
    if (!(await tx.order.findUnique({ where: { no } }))) return no;
  }
  throw new Error('订单号生成失败');
}

const keySchema = z.string().trim().min(8, '请求标识（Idempotency-Key）应为 8–64 位字母、数字、下划线或短横线').max(64, '请求标识（Idempotency-Key）应为 8–64 位字母、数字、下划线或短横线').regex(/^[\w-]+$/, '请求标识（Idempotency-Key）应为 8–64 位字母、数字、下划线或短横线');

export default async function rewardRoutes(app: FastifyInstance) {
  // 游客看到全部上架权益；选中账号后按参与对象过滤
  app.get('/api/rewards', async (req) => {
    const ctx = await optionalAccount(req);
    const rows = await prisma.reward.findMany({
      where: { active: true, ...(ctx ? { audience: { in: ['all', ctx.account.kind === 'person' ? 'person' : 'merchant'] } } : {}) },
      orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    });
    return ok(rows.map(rewardView));
  });

  /*
   * 兑换：同一事务内 ① 条件扣库存（stock > 0 且上架）② 条件扣可用积分 ③ 建订单。任一步失败整体回滚。
   * 客户端每次点击生成一个 Idempotency-Key，网络重试时带同一个 key，返回同一笔订单而不会重复扣分。
   */
  app.post('/api/orders', async (req) => {
    const { user, account } = await requireAccount(req);
    const { rewardId } = parse(z.object({ rewardId: uuidSchema }), req.body);
    const rawKey = req.headers['idempotency-key'];
    const key = rawKey === undefined ? null : parse(keySchema, rawKey);
    const existing = async () => (key ? prisma.order.findUnique({ where: { accountId_idempotencyKey: { accountId: account.id, idempotencyKey: key } } }) : null);

    const prev = await existing();
    if (prev) return ok(orderView(prev));
    try {
      const order = await prisma.$transaction(async (tx) => {
        const r = await tx.reward.findUnique({ where: { id: rewardId } });
        if (!r || !r.active) throw notFound('该权益已下架');
        if (!audienceOk(r.audience, account.kind)) throw badRequest('该权益' + AUDIENCES[r.audience] + '兑换', 'AUDIENCE_MISMATCH');
        const taken = await tx.$executeRaw`UPDATE rewards SET stock = stock - 1 WHERE id = ${r.id}::uuid AND stock > 0 AND active`;
        if (!taken) throw conflict('该权益已兑完', 'OUT_OF_STOCK');
        const o = await tx.order.create({ data: { no: await orderNo(tx), accountId: account.id, userId: user.id, rewardId: r.id, name: r.name, cost: r.cost, idempotencyKey: key } });
        if (!(await spend(tx, { accountId: account.id, points: r.cost, title: '兑换 · ' + r.name, refType: 'order', refId: o.id }))) {
          const cur = await tx.account.findUniqueOrThrow({ where: { id: account.id } });
          throw badRequest('可用积分不足，还差 ' + Math.max(1, r.cost - cur.points) + ' 分', 'POINTS_NOT_ENOUGH');
        }
        return o;
      });
      return ok(orderView(order));
    } catch (e) {
      // 同一 key 并发提交：另一请求已建单，返回那一笔
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const o = await existing();
        if (o) return ok(orderView(o));
      }
      throw e;
    }
  });

  // 商户自行取消：只限待处理的订单，同一事务退回积分与库存（与后台取消相同）；后台已开始处理则不能取消
  app.post('/api/orders/:id/cancel', async (req) => {
    const { account } = await requireAccount(req);
    const { id } = parse(z.object({ id: uuidSchema }), req.params);
    const o = await prisma.order.findFirst({ where: { id, accountId: account.id } });
    if (!o) throw notFound('订单不存在');
    await prisma.$transaction(async (tx) => {
      const upd = await tx.order.updateMany({ where: { id, accountId: account.id, status: 'pending' }, data: { status: 'cancelled', reason: '商户自行取消' } });
      if (!upd.count) throw conflict('订单已在处理，不能自行取消，请联系运营人员', 'NOT_PENDING');
      await refund(tx, { accountId: o.accountId, points: o.cost, title: '退回 · ' + o.name, refType: 'order', refId: o.id });
      await tx.reward.update({ where: { id: o.rewardId }, data: { stock: { increment: 1 } } });
    });
    return ok({ id, status: 'cancelled' });
  });

  app.get('/api/orders/mine', async (req) => {
    const { account } = await requireAccount(req);
    const q = parse(pageQuery, req.query);
    const where = { accountId: account.id };
    const [items, total] = await Promise.all([prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }), prisma.order.count({ where })]);
    return ok({ items: items.map(orderView), total });
  });
}
