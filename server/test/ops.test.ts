import { createHmac } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devNotices, popSign } from '../src/lib/sms.ts';
import { ossSignature } from '../src/lib/storage.ts';
import { toCsv } from '../src/modules/admin/stats.ts';
import { prisma, resetDb, setup } from './helpers.ts';

const { app, api } = await setup();
beforeEach(async () => { await resetDb(); devNotices.length = 0; });
afterAll(() => app.close());

async function store(admin: string, phone: string) {
  const me = await api.login(phone);
  const ap = await api.post('/api/applications', { token: me.token, body: { name: '店' + phone.slice(-2), contact: '林', phone } });
  const accountId = (await api.post(`/api/admin/applications/${ap.body.data.id}/review`, { token: admin, body: { pass: true } })).body.data.accountId as string;
  return { token: me.token, accountId };
}

describe('阿里云签名（官方文档示例）', () => {
  it('数据库默认时区不是 UTC 时，写入的时间仍然正确', async () => {
    const at = new Date('2026-01-01T00:00:00Z');
    const u = await prisma.user.create({ data: { phone: '13900000001', lastLoginAt: at } });
    const [row] = await prisma.$queryRaw<{ tz: string; utc: string }[]>`SELECT current_setting('TimeZone') AS tz, (last_login_at AT TIME ZONE 'UTC')::text AS utc FROM users WHERE id = ${u.id}::uuid`;
    expect(row).toEqual({ tz: 'UTC', utc: '2026-01-01 00:00:00' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).lastLoginAt).toEqual(at);
  });

  it('短信 RPC 签名', () => {
    const { signature } = popSign(
      {
        AccessKeyId: 'testId', Action: 'SendSms', Format: 'XML', OutId: '123', PhoneNumbers: '15300000001', RegionId: 'cn-hangzhou', SignName: '阿里云短信测试专用',
        SignatureMethod: 'HMAC-SHA1', SignatureNonce: '45e25e9b-0a6f-4070-8c85-2956eda1b466', SignatureVersion: '1.0', TemplateCode: 'SMS_71390007',
        TemplateParam: '{"customer":"test"}', Timestamp: '2017-07-12T02:42:19Z', Version: '2017-05-25',
      },
      'testSecret',
    );
    expect(signature).toBe('zJDF+Lrzhj/ThnlvIToysFRq6t4=');
  });
  it('OSS 签名 v1：x-oss-* 头小写、按名称排序、各占一行（官方文档示例值已脱敏，按文档规则手工拼出待签字符串比对）', () => {
    const sig = ossSignature('yourAccessKeySecret', 'PUT', 'eB5eJF1ptWaXm4bijSPyxw==', 'text/html', 'Wed, 28 Dec 2022 10:27:41 GMT',
      { 'X-OSS-Meta-Magic': 'abracadabra', 'x-oss-meta-author': 'alice' }, '/examplebucket/nelson');
    const toSign = 'PUT\neB5eJF1ptWaXm4bijSPyxw==\ntext/html\nWed, 28 Dec 2022 10:27:41 GMT\nx-oss-meta-author:alice\nx-oss-meta-magic:abracadabra\n/examplebucket/nelson';
    expect(sig).toBe(createHmac('sha1', 'yourAccessKeySecret').update(toSign).digest('base64'));
    expect(ossSignature('k', 'GET', '', '', '1700000000', {}, '/b/k')).toBe(createHmac('sha1', 'k').update('GET\n\n\n1700000000\n/b/k').digest('base64'));
  });
});

describe('审核与兑换的短信通知', () => {
  it('入驻、申报通过 / 退回、订单状态都通知提交人', async () => {
    const admin = await api.adminLogin();
    const s = await store(admin, '13800000001');
    const t = (await api.post('/api/admin/tasks', { token: admin, body: { title: '净滩', cat: '公益活动', points: 30 } })).body.data;
    const t2 = (await api.post('/api/admin/tasks', { token: admin, body: { title: '义卖', cat: '公益活动', points: 10 } })).body.data;
    const c1 = (await api.post('/api/claims', { token: s.token, account: s.accountId, body: { taskId: t.id } })).body.data;
    const c2 = (await api.post('/api/claims', { token: s.token, account: s.accountId, body: { taskId: t2.id } })).body.data;
    expect((await api.post(`/api/admin/claims/${c1.id}/approve`, { token: admin, body: {} })).body.data).toEqual({ id: c1.id, points: 30 });
    await api.post(`/api/admin/claims/${c2.id}/reject`, { token: admin, body: { reason: '照片不清楚' } });
    const r = (await api.post('/api/admin/rewards', { token: admin, body: { name: '探店拍摄', cost: 20, stock: 5 } })).body.data;
    const o = (await api.post('/api/orders', { token: s.token, account: s.accountId, headers: { 'idempotency-key': 'notice-order-1' }, body: { rewardId: r.id } })).body.data;
    await api.patch(`/api/admin/orders/${o.id}`, { token: admin, body: { status: 'cancelled', reason: '排期已满' } });

    expect(devNotices.map((n) => [n.phone, n.kind, n.params])).toEqual([
      ['13800000001', 'review', { title: '入驻申请 · 店01', result: '已通过' }],
      ['13800000001', 'review', { title: '净滩', result: '已通过，获得 30 积分' }],
      ['13800000001', 'review', { title: '义卖', result: '未通过，请登录查看原因' }],
      ['13800000001', 'order', { title: '探店拍摄', status: '已取消，积分已退回' }],
    ]);
  });
});

describe('数据统计与导出', () => {
  it('概览口径：净发放、净消耗、通过率、年度排行', async () => {
    const admin = await api.adminLogin();
    const a = await store(admin, '13800000002'), b = await store(admin, '13800000003');
    const task = (title: string) => api.post('/api/admin/tasks', { token: admin, body: { title, cat: '商圈共创', points: 50 } }).then((r) => r.body.data.id as string);
    const [t1, t2] = [await task('共创'), await task('议事')];
    const claim = (s: typeof a, taskId: string) => api.post('/api/claims', { token: s.token, account: s.accountId, body: { taskId } }).then((r) => r.body.data.id as string);
    const [x, y, z] = [await claim(a, t1), await claim(a, t2), await claim(b, t1)];
    await api.post(`/api/admin/claims/${x}/approve`, { token: admin, body: {} });
    await api.post(`/api/admin/claims/${y}/approve`, { token: admin, body: { points: 20 } });
    await api.post(`/api/admin/claims/${y}/revoke`, { token: admin, body: {} });
    await api.post(`/api/admin/claims/${z}/reject`, { token: admin, body: {} });
    const r = (await api.post('/api/admin/rewards', { token: admin, body: { name: '海报', cost: 15, stock: 5 } })).body.data;
    await api.post('/api/orders', { token: a.token, account: a.accountId, headers: { 'idempotency-key': 'stats-order-1' }, body: { rewardId: r.id } });

    const o = (await api.get('/api/admin/stats/overview', { token: admin })).body.data;
    expect(o).toMatchObject({ issued: 50, spent: 15, approvalRate: 67, merchants: 2, members: 0, users: 2, sections: { synergy: 50, donation: 0, community: 0 } });
    expect(o.ranking.map((x: any) => [x.name, x.annual, x.points])).toEqual([['店02', 50, 35], ['店03', 0, 0]]);
  });

  it('CSV 导出：带 BOM、防公式注入、按日期筛选、记操作日志', async () => {
    const admin = await api.adminLogin();
    await api.post('/api/leads', { body: { name: '=HYPERLINK("x")', phone: '13800000004', company: '湖畔"咖啡"', type: '麓商友成员' } });
    const res = await app.inject({ method: 'GET', url: '/api/admin/stats/export?type=leads', headers: { authorization: 'Bearer ' + admin } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''");
    expect(res.body.startsWith('﻿提交时间')).toBe(false); // 表头带引号
    const lines = res.body.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[1]).toContain('"湖畔""咖啡"""');

    const past = await app.inject({ method: 'GET', url: '/api/admin/stats/export?type=leads&to=2020-01-01', headers: { authorization: 'Bearer ' + admin } });
    expect(past.body.replace(/^﻿/, '').trim().split('\r\n')).toHaveLength(1);
    for (const type of ['accounts', 'ledger', 'claims', 'orders']) {
      expect((await app.inject({ method: 'GET', url: '/api/admin/stats/export?type=' + type, headers: { authorization: 'Bearer ' + admin } })).statusCode).toBe(200);
    }
    expect((await app.inject({ method: 'GET', url: '/api/admin/stats/export?type=secrets', headers: { authorization: 'Bearer ' + admin } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/admin/stats/export?type=leads' })).statusCode).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: '导出入会申请' } })).toBe(2);
    expect(toCsv([[-5, '-5', '@a']])).toBe('﻿-5,"\'-5","\'@a"\r\n');
  });
});
