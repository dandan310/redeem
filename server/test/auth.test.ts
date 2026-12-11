import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb, setup } from './helpers.ts';

const { app, api } = await setup();
beforeEach(resetDb);
afterAll(() => app.close());

describe('商户端短信登录', () => {
  it('发码 → 登录 → 获取我的信息 → 登出后 token 失效', async () => {
    const me = await api.login('13800000001');
    expect(me.token).toBeTruthy();
    expect(me.accounts).toEqual([]);
    const r = await api.get('/api/me', { token: me.token });
    expect(r.body.data.user.phone).toBe('13800000001');
    expect((await api.post('/api/auth/logout', { token: me.token })).status).toBe(200);
    const after = await api.get('/api/me', { token: me.token });
    expect(after.status).toBe(401);
    expect(after.body.code).toBe('SESSION_REVOKED');
  });

  it('同一手机号 60 秒内只能发一次', async () => {
    expect((await api.post('/api/auth/sms', { body: { phone: '13800000002' } })).status).toBe(200);
    const r = await api.post('/api/auth/sms', { body: { phone: '13800000002' } });
    expect(r.status).toBe(429);
  });

  it('验证码错误计次，5 次后失效；验证码只能用一次', async () => {
    const s = await api.post('/api/auth/sms', { body: { phone: '13800000003' } });
    const code = s.body.data.devCode as string;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await api.post('/api/auth/login', { body: { phone: '13800000003', code: wrong } })).body.code).toBe('CODE_WRONG');
    expect((await api.post('/api/auth/login', { body: { phone: '13800000003', code } })).body.code).toBe('CODE_EXPIRED');

    await prisma.rateLimit.deleteMany();
    const s2 = await api.post('/api/auth/sms', { body: { phone: '13800000003' } });
    const ok = await api.post('/api/auth/login', { body: { phone: '13800000003', code: s2.body.data.devCode } });
    expect(ok.body.ok).toBe(true);
    const again = await api.post('/api/auth/login', { body: { phone: '13800000003', code: s2.body.data.devCode } });
    expect(again.body.code).toBe('CODE_EXPIRED');
  });

  it('手机号格式校验', async () => {
    const r = await api.post('/api/auth/sms', { body: { phone: '12345' } });
    expect(r.status).toBe(400);
    expect(r.body.msg).toBe('请输入 11 位手机号');
  });
});

describe('后台登录', () => {
  it('连续 5 次密码错误锁定', async () => {
    await api.adminLogin('lockme');
    for (let i = 0; i < 5; i++) expect((await api.post('/api/admin/auth/login', { body: { username: 'lockme', password: 'bad-pass-1' } })).status).toBe(401);
    const r = await api.post('/api/admin/auth/login', { body: { username: 'lockme', password: 'Passw0rd!' } });
    expect(r.status).toBe(429);
    expect(r.body.code).toBe('ADMIN_LOCKED');
  });

  it('初始密码必须先修改；改密后旧的其他登录失效', async () => {
    const { hashPassword } = await import('../src/modules/admin/auth.ts');
    await prisma.admin.create({ data: { username: 'newbie', role: 'operator', passwordHash: await hashPassword('Init1234'), mustChange: true } });
    const t1 = (await api.post('/api/admin/auth/login', { body: { username: 'newbie', password: 'Init1234' } })).body.data.token;
    const t2 = (await api.post('/api/admin/auth/login', { body: { username: 'newbie', password: 'Init1234' } })).body.data.token;
    expect((await api.get('/api/admin/claims', { token: t1 })).body.code).toBe('MUST_CHANGE_PASSWORD');
    expect((await api.post('/api/admin/auth/password', { token: t1, body: { oldPassword: 'Init1234', newPassword: 'short' } })).status).toBe(400);
    expect((await api.post('/api/admin/auth/password', { token: t1, body: { oldPassword: 'Init1234', newPassword: 'NewPass99' } })).status).toBe(200);
    expect((await api.get('/api/admin/claims', { token: t1 })).status).toBe(200);
    expect((await api.get('/api/admin/claims', { token: t2 })).status).toBe(401);
  });

  it('商户端 token 不能调用后台接口', async () => {
    const me = await api.login('13800000009');
    expect((await api.get('/api/admin/claims', { token: me.token })).status).toBe(401);
  });
});
