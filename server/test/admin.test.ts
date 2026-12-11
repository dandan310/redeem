import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb, setup } from './helpers.ts';

const { app, api } = await setup();
beforeEach(resetDb);
afterAll(() => app.close());

describe('后台：门店档案与成员', () => {
  it('新增 / 编辑门店、重置绑定码、改角色、移除、强制下线', async () => {
    const admin = await api.adminLogin();
    const d = (await api.post('/api/admin/districts', { token: admin, body: { name: 'CPI' } })).body.data;

    const c = await api.post('/api/admin/accounts', { token: admin, body: { name: '小麓书房', category: '零售', districtId: d.id } });
    expect(c.body.data.code).toMatch(/^M\d{5}$/);
    const id = c.body.data.id, code1 = c.body.data.bindCode;
    expect((await api.patch(`/api/admin/accounts/${id}`, { token: admin, body: { unit: 'B-12', memberType: '麓商友成员' } })).status).toBe(200);
    expect((await api.patch(`/api/admin/accounts/${id}`, { token: admin, body: { memberType: '随便' } })).status).toBe(400);
    const list = (await api.get('/api/admin/accounts', { token: admin })).body.data.items;
    expect(list[0]).toMatchObject({ name: '小麓书房', unit: 'B-12', memberType: '麓商友成员', district: { id: d.id } });

    // 两人用绑定码加入：先到的成为店长
    const a = await api.login('13800000001'), b = await api.login('13800000002');
    expect((await api.post('/api/bind/code', { token: a.token, body: { code: code1 } })).body.data.role).toBe('owner');
    expect((await api.post('/api/bind/code', { token: b.token, body: { code: code1 } })).body.data.role).toBe('staff');

    // 重置后旧码失效
    const code2 = (await api.post(`/api/admin/accounts/${id}/bind-code/reset`, { token: admin })).body.data.bindCode;
    expect(code2).not.toBe(code1);
    const c3 = await api.login('13800000003');
    expect((await api.post('/api/bind/code', { token: c3.token, body: { code: code1 } })).body.code).toBe('BIND_CODE_INVALID');

    // 把 b 设为店长，a 自动降为店员
    const ms = (await api.get('/api/admin/members', { token: admin, query: { status: 'active', accountId: id } })).body.data.items;
    const mb = ms.find((m: any) => m.user.phone === '13800000002');
    expect((await api.patch(`/api/admin/members/${mb.id}`, { token: admin, body: { role: 'owner' } })).status).toBe(200);
    const roles = Object.fromEntries((await prisma.accountMember.findMany({ where: { accountId: id }, include: { user: true } })).map((m) => [m.user.phone, m.role]));
    expect(roles).toEqual({ '13800000001': 'staff', '13800000002': 'owner' });

    // 强制下线：a 的 token 失效
    expect((await api.post(`/api/admin/users/${a.user.id}/force-logout`, { token: admin })).status).toBe(200);
    expect((await api.get('/api/me', { token: a.token })).status).toBe(401);

    // 移除 b：之后无权访问本店
    expect((await api.del(`/api/admin/members/${mb.id}`, { token: admin })).status).toBe(200);
    expect((await api.del(`/api/admin/members/${mb.id}`, { token: admin })).status).toBe(404);
    expect((await api.get('/api/ledger', { token: b.token, account: id })).status).toBe(403);

    const logs = (await api.get('/api/admin/audit-logs', { token: admin })).body.data.items.map((l: any) => l.action);
    expect(logs).toEqual(expect.arrayContaining(['新增商户', '编辑商户', '重置绑定码', '设为店长', '强制下线', '移除门店成员']));
  });
});

describe('后台：商圈', () => {
  it('编辑只改提交的字段', async () => {
    const admin = await api.adminLogin();
    const d = (await api.post('/api/admin/districts', { token: admin, body: { name: 'CPI', sort: 3 } })).body.data;
    expect(d).toMatchObject({ sort: 3, active: true });
    await api.patch(`/api/admin/districts/${d.id}`, { token: admin, body: { active: false } });
    const e = (await api.patch(`/api/admin/districts/${d.id}`, { token: admin, body: { name: '麓坊' } })).body.data;
    expect(e).toMatchObject({ name: '麓坊', sort: 3, active: false });
  });
});

describe('后台账号管理（仅超级管理员）', () => {
  it('新增、改角色、重置密码、停用；运营人员无权；至少保留一名超级管理员', async () => {
    const sup = await api.adminLogin('root', 'super');
    const meId = (await api.get('/api/admin/me', { token: sup })).body.data.id;

    const c = await api.post('/api/admin/admins', { token: sup, body: { username: 'yunying', name: '小运', role: 'operator' } });
    expect(c.body.data.admin).toMatchObject({ username: 'yunying', role: 'operator', mustChange: true });
    expect(c.body.data.password).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{10}$/);
    expect((await api.post('/api/admin/admins', { token: sup, body: { username: 'yunying', name: 'x' } })).status).toBe(409);
    const opId = c.body.data.admin.id;

    // 运营人员登录后需先改密；改完也不能管理账号
    const l = await api.post('/api/admin/auth/login', { body: { username: 'yunying', password: c.body.data.password } });
    const op = l.body.data.token;
    expect((await api.get('/api/admin/claims', { token: op })).body.code).toBe('MUST_CHANGE_PASSWORD');
    expect((await api.post('/api/admin/auth/password', { token: op, body: { oldPassword: c.body.data.password, newPassword: 'NewPass123' } })).status).toBe(200);
    expect((await api.get('/api/admin/admins', { token: op })).body.code).toBe('SUPER_ONLY');

    // 唯一的超级管理员不能降级、不能停用自己
    expect((await api.patch(`/api/admin/admins/${meId}`, { token: sup, body: { role: 'operator' } })).body.code).toBe('LAST_SUPER');
    expect((await api.post(`/api/admin/admins/${meId}/status`, { token: sup, body: { status: 'disabled' } })).status).toBe(400);

    // 重置密码：旧会话失效，新密码可登录且须改密
    const rp = await api.post(`/api/admin/admins/${opId}/reset-password`, { token: sup });
    expect((await api.get('/api/admin/me', { token: op })).status).toBe(401);
    const l2 = await api.post('/api/admin/auth/login', { body: { username: 'yunying', password: rp.body.data.password } });
    expect(l2.body.data.admin.mustChange).toBe(true);

    // 停用：会话失效，不能再登录
    expect((await api.post(`/api/admin/admins/${opId}/status`, { token: sup, body: { status: 'disabled' } })).status).toBe(200);
    expect((await api.get('/api/admin/me', { token: l2.body.data.token })).status).toBe(401);
    expect((await api.post('/api/admin/auth/login', { body: { username: 'yunying', password: rp.body.data.password } })).body.code).toBe('ADMIN_DISABLED');

    const all = (await api.get('/api/admin/admins', { token: sup })).body.data;
    expect(all.map((a: any) => [a.username, a.status])).toEqual([['root', 'active'], ['yunying', 'disabled']]);
  });
});
