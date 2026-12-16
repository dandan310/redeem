import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { reconcile } from '../src/modules/points/service.ts';
import { yearOf } from '../src/lib/time.ts';
import { prisma, resetDb, setup } from './helpers.ts';

const { app, api } = await setup();
beforeEach(resetDb);
afterAll(() => app.close());

/** 后台建商圈 + 一个活动 */
async function prepare(admin: string, task: Record<string, unknown> = {}) {
  const d = (await api.post('/api/admin/districts', { token: admin, body: { name: 'CPI' } })).body.data;
  const t = (await api.post('/api/admin/tasks', { token: admin, body: { title: '周末湖畔市集', cat: '商圈共创', audience: 'merchant', points: 50, districtIds: [d.id], ...task } })).body.data;
  return { d, t };
}

/** 商户登录 → 申请入驻 → 后台通过，返回 token 与门店 id */
async function newStore(admin: string, phone: string, districtId?: string) {
  const me = await api.login(phone);
  const ap = await api.post('/api/applications', { token: me.token, body: { name: '湖畔手冲咖啡' + phone.slice(-2), category: '餐饮', contact: '林晓', phone, districtId } });
  expect(ap.body.ok).toBe(true);
  const rv = await api.post(`/api/admin/applications/${ap.body.data.id}/review`, { token: admin, body: { pass: true } });
  expect(rv.body.data.status).toBe('approved');
  return { token: me.token, accountId: rv.body.data.accountId as string };
}

describe('M1 核心闭环：入驻 → 申报 → 审核发分 → 积分', () => {
  it('完整流程，积分 / 流水 / 年度分项一致', async () => {
    const admin = await api.adminLogin();
    const { d, t } = await prepare(admin);
    expect(t.section).toBe('synergy'); // 分类决定板块

    const { token, accountId } = await newStore(admin, '13800000001', d.id);
    const me = (await api.get('/api/me', { token })).body.data;
    expect(me.accounts).toHaveLength(1);
    expect(me.accounts[0]).toMatchObject({ kind: 'store', role: 'owner', points: 0, annual: 0 });
    expect(me.accounts[0].bindCode).toMatch(/^[A-Z2-9]{6}$/);

    // 本商圈活动可见
    const tasks = (await api.get('/api/tasks', { token, account: accountId, query: { scope: 'local', districtId: d.id } })).body.data;
    expect(tasks.map((x: any) => x.id)).toEqual([t.id]);

    // 申报：分值由活动决定，客户端传不进来
    const c = await api.post('/api/claims', { token, account: accountId, body: { taskId: t.id, note: '全天出摊', points: 9999 } });
    expect(c.body.data).toMatchObject({ status: 'pending', points: 50, section: 'synergy' });
    expect((await api.post('/api/claims', { token, account: accountId, body: { taskId: t.id } })).status).toBe(409);

    // 后台通过，调整为 60 分
    const ap = await api.post(`/api/admin/claims/${c.body.data.id}/approve`, { token: admin, body: { points: 60 } });
    expect(ap.body.data.points).toBe(60);
    expect((await api.post(`/api/admin/claims/${c.body.data.id}/approve`, { token: admin, body: {} })).status).toBe(409);

    const acc = (await api.get('/api/me', { token })).body.data.accounts[0];
    expect(acc).toMatchObject({ points: 60, annual: 60, sections: { donation: 0, synergy: 60, community: 0 }, year: yearOf() });
    const ledger = (await api.get('/api/ledger', { token, account: accountId })).body.data;
    expect(ledger.items).toHaveLength(1);
    expect(ledger.items[0]).toMatchObject({ type: 'earn', points: 60, section: 'synergy', title: '周末湖畔市集' });

    // 撤回：扣回积分、写负流水
    expect((await api.post(`/api/admin/claims/${c.body.data.id}/revoke`, { token: admin, body: { reason: '重复申报' } })).status).toBe(200);
    const contrib = (await api.get('/api/contrib', { token, account: accountId })).body.data;
    expect(contrib).toMatchObject({ points: 0, annual: 0, sections: { synergy: 0 } });
    expect(contrib.items.map((x: any) => x.points)).toEqual([-60, 60]);

    expect((await reconcile(prisma)).ok).toBe(true);
    const logs = (await api.get('/api/admin/audit-logs', { token: admin })).body.data.items.map((x: any) => x.action);
    expect(logs).toEqual(expect.arrayContaining(['新增商圈', '新增活动', '通过入驻申请', '通过积分申报', '撤回积分']));
  });

  it('并发审核同一申报只发一次分', async () => {
    const admin = await api.adminLogin();
    const { d, t } = await prepare(admin);
    const { token, accountId } = await newStore(admin, '13800000002', d.id);
    const c = (await api.post('/api/claims', { token, account: accountId, body: { taskId: t.id } })).body.data;
    const results = await Promise.all(Array.from({ length: 8 }, () => api.post(`/api/admin/claims/${c.id}/approve`, { token: admin, body: {} })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    const acc = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(acc.points).toBe(50);
    expect(await prisma.ledger.count({ where: { accountId } })).toBe(1);
    expect((await reconcile(prisma)).ok).toBe(true);
  });

  it('退回申报不发分，可再次申报', async () => {
    const admin = await api.adminLogin();
    const { d, t } = await prepare(admin);
    const { token, accountId } = await newStore(admin, '13800000003', d.id);
    const c = (await api.post('/api/claims', { token, account: accountId, body: { taskId: t.id } })).body.data;
    expect((await api.post(`/api/admin/claims/${c.id}/reject`, { token: admin, body: { reason: '缺少照片' } })).status).toBe(200);
    const mine = (await api.get('/api/claims/mine', { token, account: accountId })).body.data;
    expect(mine.items[0]).toMatchObject({ status: 'rejected', reason: '缺少照片' });
    expect((await api.post('/api/claims', { token, account: accountId, body: { taskId: t.id } })).status).toBe(200);
    expect(await prisma.ledger.count()).toBe(0);
  });

  it('审核前可撤回申报，撤回后不能再审核，可重新申报；已审核的不能撤回', async () => {
    const admin = await api.adminLogin();
    const { d, t } = await prepare(admin);
    const s = await newStore(admin, '13800000004', d.id);
    const other = await newStore(admin, '13800000005', d.id);
    const c = (await api.post('/api/claims', { token: s.token, account: s.accountId, body: { taskId: t.id } })).body.data;
    expect((await api.post(`/api/claims/${c.id}/withdraw`, { token: other.token, account: other.accountId })).status).toBe(404);
    expect((await api.post(`/api/claims/${c.id}/withdraw`, { token: s.token, account: s.accountId })).body.data).toMatchObject({ status: 'withdrawn' });
    expect((await api.post(`/api/admin/claims/${c.id}/approve`, { token: admin, body: {} })).status).not.toBe(200);
    expect((await api.get('/api/claims/mine', { token: s.token, account: s.accountId })).body.data.items[0].status).toBe('withdrawn');

    const c2 = (await api.post('/api/claims', { token: s.token, account: s.accountId, body: { taskId: t.id } })).body.data;
    expect((await api.post(`/api/admin/claims/${c2.id}/approve`, { token: admin, body: {} })).status).toBe(200);
    expect((await api.post(`/api/claims/${c2.id}/withdraw`, { token: s.token, account: s.accountId })).body.code).toBe('NOT_PENDING');
    expect(await prisma.ledger.count()).toBe(1);
  });
});

describe('账号与权限', () => {
  it('绑定码：第二人成为店员，只有店长看得到绑定码', async () => {
    const admin = await api.adminLogin();
    const { token, accountId } = await newStore(admin, '13800000011');
    const bindCode = (await api.get('/api/members', { token, account: accountId })).body.data.bindCode;
    expect(bindCode).toBeTruthy();

    const staff = await api.login('13800000012');
    const other = await newStore(admin, '13800000013');
    const wrong = await api.post('/api/bind/code', { token: staff.token, body: { code: bindCode, accountId: other.accountId } });
    expect(wrong.body.code).toBe('BIND_CODE_INVALID');
    const b = await api.post('/api/bind/code', { token: staff.token, body: { code: bindCode.toLowerCase(), accountId } });
    expect(b.body.data).toMatchObject({ id: accountId, role: 'staff' });
    expect(b.body.data.bindCode).toBeUndefined();
    expect((await api.post('/api/bind/code', { token: staff.token, body: { code: bindCode } })).status).toBe(409);
    const m = (await api.get('/api/members', { token: staff.token, account: accountId })).body.data;
    expect(m.bindCode).toBeUndefined();
    expect(m.members.map((x: any) => x.role)).toEqual(['owner', 'staff']);
    expect(m.members[0].phone).toBe('138****0011');
    expect(m.members.map((x: any) => x.me)).toEqual([false, true]);

    // 店员不能移除别人；店长移除店员后，店员立即失去门店权限
    const staffId = m.members[1].id;
    expect((await api.del(`/api/members/${m.members[0].id}`, { token: staff.token, account: accountId })).status).toBe(403);
    expect((await api.del(`/api/members/${staffId}`, { token, account: accountId })).status).toBe(200);
    expect((await api.del(`/api/members/${staffId}`, { token, account: accountId })).status).toBe(404);
    expect((await api.get('/api/ledger', { token: staff.token, account: accountId })).status).toBe(403);
  });

  it('不能用别人的账号操作', async () => {
    const admin = await api.adminLogin();
    const { accountId } = await newStore(admin, '13800000021');
    const other = await api.login('13800000022');
    const r = await api.get('/api/ledger', { token: other.token, account: accountId });
    expect(r.status).toBe(403);
    expect((await api.get('/api/ledger', { token: other.token })).body.code).toBe('ACCOUNT_REQUIRED');
  });

  it('绑定申请 → 后台通过成为店员', async () => {
    const admin = await api.adminLogin();
    const { accountId } = await newStore(admin, '13800000031');
    const u = await api.login('13800000032');
    const stores = (await api.get('/api/stores', { token: u.token, query: { q: '湖畔' } })).body.data;
    expect(stores.map((s: any) => s.id)).toContain(accountId);
    const req = await api.post('/api/bind/request', { token: u.token, body: { accountId, note: '我是新来的店员' } });
    expect(req.body.data.status).toBe('pending');
    expect((await api.post('/api/bind/request', { token: u.token, body: { accountId } })).status).toBe(409);
    const pending = (await api.get('/api/admin/members', { token: admin })).body.data.items;
    expect(pending).toHaveLength(1);
    const rv = await api.post(`/api/admin/members/${pending[0].id}/review`, { token: admin, body: { pass: true } });
    expect(rv.body.data).toMatchObject({ status: 'active', role: 'staff' });
    expect((await api.get('/api/me', { token: u.token })).body.data.accounts[0].id).toBe(accountId);
  });

  it('个人账号：只看到面向个人的活动，不能申报仅商户活动', async () => {
    const admin = await api.adminLogin();
    const { t: merchantTask } = await prepare(admin);
    const personTask = (await api.post('/api/admin/tasks', { token: admin, body: { title: '湖畔餐厅体验点评', cat: '点评/体验任务', audience: 'person', points: 15 } })).body.data;
    expect(personTask.section).toBe('community');

    const u = await api.login('13900000002');
    const p = (await api.post('/api/accounts/personal', { token: u.token })).body.data;
    expect(p).toMatchObject({ kind: 'person', role: 'owner' });
    expect((await api.post('/api/accounts/personal', { token: u.token })).body.data.id).toBe(p.id); // 每人一个

    const list = (await api.get('/api/tasks', { token: u.token, account: p.id })).body.data.map((x: any) => x.id);
    expect(list).toEqual([personTask.id]); // 全域活动、仅非商户
    const bad = await api.post('/api/claims', { token: u.token, account: p.id, body: { taskId: merchantTask.id } });
    expect(bad.body).toMatchObject({ code: 'AUDIENCE', msg: '该活动仅商户参加' });
    expect((await api.post('/api/claims', { token: u.token, account: p.id, body: { taskId: personTask.id } })).status).toBe(200);
  });

  it('下架或不在活动时间内的活动不能申报', async () => {
    const admin = await api.adminLogin();
    const { d, t } = await prepare(admin);
    const { token, accountId } = await newStore(admin, '13800000041', d.id);
    await api.post(`/api/admin/tasks/${t.id}/toggle`, { token: admin });
    expect((await api.post('/api/claims', { token, account: accountId, body: { taskId: t.id } })).status).toBe(404);
    const past = (await api.post('/api/admin/tasks', { token: admin, body: { title: '已结束', cat: '公益活动', points: 10, endAt: '2020-01-01T00:00:00Z' } })).body.data;
    expect((await api.post('/api/claims', { token, account: accountId, body: { taskId: past.id } })).status).toBe(404);
  });

  it('活动分类不正确时返回中文提示', async () => {
    const admin = await api.adminLogin();
    const r = await api.post('/api/admin/tasks', { token: admin, body: { title: 'x', cat: '其他', points: 10 } });
    expect(r.status).toBe(400);
    expect(r.body.msg).toBe('活动分类不正确');
  });
});
