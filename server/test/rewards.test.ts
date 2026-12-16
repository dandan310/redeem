import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { reconcile } from '../src/modules/points/service.ts';
import { prisma, resetDb, setup } from './helpers.ts';

const { app, api } = await setup();
beforeEach(resetDb);
afterAll(() => app.close());

/** 建一家门店并经审核发 points 分（走真实申报流程） */
async function storeWith(admin: string, phone: string, points: number) {
  const me = await api.login(phone);
  const ap = await api.post('/api/applications', { token: me.token, body: { name: '湖畔手冲咖啡' + phone.slice(-2), category: '餐饮', contact: '林晓', phone } });
  const accountId = (await api.post(`/api/admin/applications/${ap.body.data.id}/review`, { token: admin, body: { pass: true } })).body.data.accountId as string;
  if (points > 0) {
    const t = (await api.post('/api/admin/tasks', { token: admin, body: { title: '发分活动' + phone, cat: '商圈共创', points } })).body.data;
    const c = await api.post('/api/claims', { token: me.token, account: accountId, body: { taskId: t.id } });
    await api.post(`/api/admin/claims/${c.body.data.id}/approve`, { token: admin, body: {} });
  }
  return { token: me.token, accountId };
}

async function reward(admin: string, body: Record<string, unknown>) {
  const r = await api.post('/api/admin/rewards', { token: admin, body: { name: '商学院课程席位', category: '经营服务', audience: 'merchant', cost: 50, stock: 5, ...body } });
  expect(r.body.ok).toBe(true);
  return r.body.data as { id: string };
}

const order = (s: { token: string; accountId: string }, rewardId: string, key?: string) =>
  app.inject({ method: 'POST', url: '/api/orders', headers: { authorization: 'Bearer ' + s.token, 'x-account-id': s.accountId, ...(key ? { 'idempotency-key': key } : {}) }, payload: { rewardId } }).then((r) => ({ status: r.statusCode, body: r.json() }));

const account = async (s: { token: string }) => (await api.get('/api/me', { token: s.token })).body.data.accounts[0];

describe('权益兑换', () => {
  it('兑换只扣可用积分不扣年度贡献；库存用完提示已兑完；积分不足提示差额', async () => {
    const admin = await api.adminLogin();
    const s = await storeWith(admin, '13800000001', 120);
    const r = await reward(admin, { cost: 50, stock: 2 });

    const o1 = await order(s, r.id);
    expect(o1.body.data).toMatchObject({ status: 'pending', cost: 50, name: '商学院课程席位' });
    expect(o1.body.data.no).toMatch(/^DH\d{12}$/);
    expect((await order(s, r.id)).status).toBe(200);
    expect((await order(s, r.id)).body.code).toBe('OUT_OF_STOCK');

    expect(await account(s)).toMatchObject({ points: 20, annual: 120 });
    const r2 = await reward(admin, { name: '探店', cost: 30 });
    const short = await order(s, r2.id);
    expect(short.body).toMatchObject({ code: 'POINTS_NOT_ENOUGH', msg: '可用积分不足，还差 10 分' });
    expect((await prisma.reward.findUnique({ where: { id: r2.id } }))!.stock).toBe(5); // 失败时库存回滚

    const mine = (await api.get('/api/orders/mine', { token: s.token, account: s.accountId })).body.data;
    expect(mine.total).toBe(2);
    const ledger = (await api.get('/api/ledger', { token: s.token, account: s.accountId })).body.data.items;
    expect(ledger.filter((l: any) => l.type === 'spend').map((l: any) => l.points)).toEqual([-50, -50]);
    expect((await reconcile(prisma)).ok).toBe(true);
  });

  it('参与对象：个人账号看不到、也不能兑换仅商户权益；下架后不能兑换', async () => {
    const admin = await api.adminLogin();
    const rm = await reward(admin, { audience: 'merchant' });
    const ra = await reward(admin, { name: '书馆抵扣券', audience: 'all', cost: 10 });
    const me = await api.login('13800000002');
    const p = (await api.post('/api/accounts/personal', { token: me.token })).body.data;
    const list = (await api.get('/api/rewards', { token: me.token, account: p.id })).body.data.map((x: any) => x.id);
    expect(list).toEqual([ra.id]);
    expect((await api.get('/api/rewards')).body.data).toHaveLength(2); // 游客全部可见
    expect((await order({ token: me.token, accountId: p.id }, rm.id)).body.code).toBe('AUDIENCE_MISMATCH');

    await api.post(`/api/admin/rewards/${ra.id}/toggle`, { token: admin });
    expect((await order({ token: me.token, accountId: p.id }, ra.id)).status).toBe(404);
  });

  it('并发兑换不超兑：库存 3，10 个请求同时下单只成功 3 笔', async () => {
    const admin = await api.adminLogin();
    const r = await reward(admin, { cost: 10, stock: 3 });
    const stores = await Promise.all(Array.from({ length: 5 }, (_, i) => storeWith(admin, '1380000002' + i, 100)));
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => order(stores[i % 5]!, r.id)));
    expect(res.filter((x) => x.status === 200)).toHaveLength(3);
    expect(res.filter((x) => x.body.code === 'OUT_OF_STOCK')).toHaveLength(7);
    expect((await prisma.reward.findUnique({ where: { id: r.id } }))!.stock).toBe(0);
    const total = (await prisma.account.findMany({ where: { id: { in: stores.map((s) => s.accountId) } } })).reduce((t, a) => t + a.points, 0);
    expect(total).toBe(500 - 30);
    expect((await reconcile(prisma)).ok).toBe(true);
  });

  it('并发兑换不超扣：可用 100 分、每笔 30 分，同时 10 笔只成功 3 笔，余 10 分', async () => {
    const admin = await api.adminLogin();
    const s = await storeWith(admin, '13800000003', 100);
    const r = await reward(admin, { cost: 30, stock: 100 });
    const res = await Promise.all(Array.from({ length: 10 }, () => order(s, r.id)));
    expect(res.filter((x) => x.status === 200)).toHaveLength(3);
    expect(res.filter((x) => x.body.code === 'POINTS_NOT_ENOUGH')).toHaveLength(7);
    expect((await account(s)).points).toBe(10);
    expect((await prisma.reward.findUnique({ where: { id: r.id } }))!.stock).toBe(97); // 积分不足的请求没有占用库存
    expect((await reconcile(prisma)).ok).toBe(true);
  });

  it('幂等：同一 Idempotency-Key 重复 / 并发提交只生成一笔订单、只扣一次分', async () => {
    const admin = await api.adminLogin();
    const s = await storeWith(admin, '13800000004', 100);
    const r = await reward(admin, { cost: 30, stock: 10 });
    const key = 'click-' + 'a'.repeat(20);
    const res = await Promise.all(Array.from({ length: 5 }, () => order(s, r.id, key)));
    expect(res.every((x) => x.status === 200)).toBe(true);
    expect(new Set(res.map((x) => x.body.data.id)).size).toBe(1);
    expect((await order(s, r.id, key)).body.data.id).toBe(res[0]!.body.data.id);
    expect((await account(s)).points).toBe(70);
    expect(await prisma.order.count()).toBe(1);
    expect((await order(s, r.id, 'bad key!')).status).toBe(400);
  });
});

describe('后台编辑', () => {
  it('编辑权益 / 活动时不传 sort、active 则保持原值', async () => {
    const admin = await api.adminLogin();
    const r = await reward(admin, { sort: 5 });
    await api.post(`/api/admin/rewards/${r.id}/toggle`, { token: admin });
    const e = (await api.patch(`/api/admin/rewards/${r.id}`, { token: admin, body: { name: '改名', cost: 60, stock: 1 } })).body.data;
    expect(e).toMatchObject({ name: '改名', sort: 5, active: false });
    const t = (await api.post('/api/admin/tasks', { token: admin, body: { title: 'A', cat: '商圈共创', points: 10, sort: 7, active: false } })).body.data;
    const te = (await api.patch(`/api/admin/tasks/${t.id}`, { token: admin, body: { title: 'B', cat: '商圈共创', points: 20 } })).body.data;
    expect(te).toMatchObject({ title: 'B', sort: 7, active: false });
  });
});

describe('兑换订单处理', () => {
  it('流转与取消：取消退回积分与库存（不动年度贡献），已完成 / 已取消不能再改', async () => {
    const admin = await api.adminLogin();
    const s = await storeWith(admin, '13800000005', 100);
    const r = await reward(admin, { cost: 40, stock: 2 });
    const a = (await order(s, r.id)).body.data, b = (await order(s, r.id)).body.data;
    expect(await account(s)).toMatchObject({ points: 20, annual: 100 });

    expect((await api.patch(`/api/admin/orders/${a.id}`, { token: admin, body: { status: 'done' } })).body.code).toBe('BAD_TRANSITION');
    expect((await api.patch(`/api/admin/orders/${a.id}`, { token: admin, body: { status: 'processing' } })).status).toBe(200);
    expect((await api.patch(`/api/admin/orders/${a.id}`, { token: admin, body: { status: 'done' } })).status).toBe(200);
    expect((await api.patch(`/api/admin/orders/${a.id}`, { token: admin, body: { status: 'cancelled' } })).body.code).toBe('BAD_TRANSITION');

    expect((await api.patch(`/api/admin/orders/${b.id}`, { token: admin, body: { status: 'cancelled', reason: '档期取消' } })).status).toBe(200);
    expect((await api.patch(`/api/admin/orders/${b.id}`, { token: admin, body: { status: 'cancelled' } })).body.code).toBe('BAD_TRANSITION');
    expect(await account(s)).toMatchObject({ points: 60, annual: 100 });
    expect((await prisma.reward.findUnique({ where: { id: r.id } }))!.stock).toBe(1);
    const ledger = (await api.get('/api/ledger', { token: s.token, account: s.accountId })).body.data.items;
    expect(ledger[0]).toMatchObject({ type: 'refund', points: 40, title: '退回 · 商学院课程席位' });

    const list = (await api.get('/api/admin/orders', { token: admin })).body.data;
    expect(list.counts).toEqual({ done: 1, cancelled: 1 });
    expect(list.items[0].account.id).toBe(s.accountId);
    const logs = (await api.get('/api/admin/audit-logs', { token: admin })).body.data.items.map((l: any) => l.action);
    expect(logs).toEqual(expect.arrayContaining(['新增权益', '兑换订单处理中', '兑换订单已完成', '兑换订单已取消']));
    expect((await reconcile(prisma)).ok).toBe(true);
  });

  it('并发取消同一订单只退一次', async () => {
    const admin = await api.adminLogin();
    const s = await storeWith(admin, '13800000006', 100);
    const r = await reward(admin, { cost: 40, stock: 2 });
    const o = (await order(s, r.id)).body.data;
    const res = await Promise.all(Array.from({ length: 5 }, () => api.patch(`/api/admin/orders/${o.id}`, { token: admin, body: { status: 'cancelled' } })));
    expect(res.filter((x) => x.status === 200)).toHaveLength(1);
    expect((await account(s)).points).toBe(100);
    expect((await prisma.reward.findUnique({ where: { id: r.id } }))!.stock).toBe(2);
    expect((await reconcile(prisma)).ok).toBe(true);
  });
  it('商户自行取消：只限待处理且本账号的订单，退回积分与库存；与后台并发取消只退一次', async () => {
    const admin = await api.adminLogin();
    const s = await storeWith(admin, '13800000007', 100);
    const other = await storeWith(admin, '13800000008', 0);
    const r = await reward(admin, { cost: 40, stock: 3 });
    const a = (await order(s, r.id)).body.data, b = (await order(s, r.id)).body.data;
    expect(await account(s)).toMatchObject({ points: 20, annual: 100 });

    const cancel = (who: { token: string; accountId: string }, id: string) => api.post(`/api/orders/${id}/cancel`, { token: who.token, account: who.accountId });
    expect((await cancel(other, a.id)).status).toBe(404);
    expect((await cancel(s, a.id)).status).toBe(200);
    expect((await cancel(s, a.id)).body.code).toBe('NOT_PENDING');
    expect(await account(s)).toMatchObject({ points: 60, annual: 100 });
    expect((await prisma.reward.findUnique({ where: { id: r.id } }))!.stock).toBe(2);
    const mine = (await api.get('/api/orders/mine', { token: s.token, account: s.accountId })).body.data.items;
    expect(mine.find((o: any) => o.id === a.id)).toMatchObject({ status: 'cancelled', reason: '商户自行取消' });

    // 后台已开始处理的订单不能自行取消
    expect((await api.patch(`/api/admin/orders/${b.id}`, { token: admin, body: { status: 'processing' } })).status).toBe(200);
    expect((await cancel(s, b.id)).body.code).toBe('NOT_PENDING');

    const c = (await order(s, r.id)).body.data;
    const res = await Promise.all([cancel(s, c.id), cancel(s, c.id), api.patch(`/api/admin/orders/${c.id}`, { token: admin, body: { status: 'cancelled' } })]);
    expect(res.filter((x) => x.status === 200)).toHaveLength(1);
    expect((await account(s)).points).toBe(60);
    expect((await reconcile(prisma)).ok).toBe(true);
  });
});
