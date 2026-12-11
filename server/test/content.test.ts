import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { reconcile } from '../src/modules/points/service.ts';
import { prisma, resetDb, setup } from './helpers.ts';

const { app, api } = await setup();
beforeEach(resetDb);
afterAll(() => app.close());

// 1×1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const fetchUrl = (url: string) => app.inject({ method: 'GET', url });

async function store(admin: string, phone: string) {
  const me = await api.login(phone);
  const ap = await api.post('/api/applications', { token: me.token, body: { name: '店' + phone.slice(-2), contact: '林', phone } });
  const accountId = (await api.post(`/api/admin/applications/${ap.body.data.id}/review`, { token: admin, body: { pass: true } })).body.data.accountId as string;
  return { token: me.token, accountId, userId: me.user.id };
}
const upload = async (token: string) => (await api.post('/api/uploads', { token, body: { dataUrl: PNG } })).body.data as { key: string; url: string };

describe('图片存储', () => {
  it('私有凭证需要签名地址；公开图片直接访问；只能引用自己上传的文件', async () => {
    const admin = await api.adminLogin();
    const a = await store(admin, '13800000001'), b = await store(admin, '13800000002');
    const up = await upload(a.token);
    expect(up.key).toMatch(new RegExp(`^private/u-${a.userId}/\\d{4}/\\d{2}/[0-9a-f-]{36}\\.png$`));
    const r = await fetchUrl(up.url);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect((await fetchUrl('/api/files/' + up.key)).statusCode).toBe(404); // 没有签名
    expect((await fetchUrl(up.url.replace(/s=[^&]+/, 's=forged'))).statusCode).toBe(404);

    expect((await api.post('/api/uploads', { token: a.token, body: { dataUrl: 'data:image/png;base64,' + Buffer.from('<svg/>').toString('base64') } })).body.code).toBe('BAD_IMAGE');
    expect((await api.post('/api/uploads', { body: { dataUrl: PNG } })).status).toBe(401);

    const pub = (await api.post('/api/admin/uploads', { token: admin, body: { dataUrl: PNG } })).body.data;
    expect(pub.url).toMatch(/^\/api\/files\/public\//);
    expect((await fetchUrl(pub.url)).statusCode).toBe(200);

    // 申报带图：别人的文件不行，自己的可以；我的申报返回签名地址
    const t = (await api.post('/api/admin/tasks', { token: admin, body: { title: '净滩', cat: '公益活动', points: 30 } })).body.data;
    const bad = await api.post('/api/claims', { token: b.token, account: b.accountId, body: { taskId: t.id, imageUrls: [up.key] } });
    expect(bad.body.code).toBe('BAD_IMAGE');
    const c = await api.post('/api/claims', { token: a.token, account: a.accountId, body: { taskId: t.id, imageUrls: [up.key] } });
    expect(c.body.data.imageUrls[0]).toMatch(/\?e=\d+&s=/);
    const adm = (await api.get('/api/admin/claims', { token: admin, query: { status: 'pending' } })).body.data.items[0];
    expect((await fetchUrl(adm.imageUrls[0])).statusCode).toBe(200);
  });
});

describe('内容文档', () => {
  it('版本号防覆盖、图片 / 链接字段校验、工作人员只公开展示中的', async () => {
    const admin = await api.adminLogin();
    const banners = [{ id: 'b1', title: '入会', image: 'assets/banner.jpg', action: 'link', link: 'join', active: true }];
    expect((await api.call('PUT', '/api/admin/contents/banners', { token: admin, body: { value: banners, version: 0 } })).body.data.version).toBe(1);
    expect((await api.call('PUT', '/api/admin/contents/banners', { token: admin, body: { value: banners, version: 0 } })).body.code).toBe('STALE');
    expect((await api.call('PUT', '/api/admin/contents/banners', { token: admin, body: { value: banners, version: 1 } })).body.data.version).toBe(2);
    expect((await api.call('PUT', '/api/admin/contents/banners', { token: admin, body: { value: banners, version: 1 } })).body.code).toBe('STALE');

    const bad = (v: unknown, key = 'banners') => api.call('PUT', `/api/admin/contents/${key}`, { token: admin, body: { value: v, version: 2 } }).then((r) => r.body.code);
    expect(await bad([{ image: 'javascript:alert(1)' }])).toBe('BAD_CONTENT');
    expect(await bad([{ image: PNG }])).toBe('BAD_CONTENT');
    expect(await bad([{ image: 'https://x.com/a.jpg" onerror="x' }])).toBe('BAD_CONTENT');
    expect(await bad([{ link: 'https://x.com/" onclick="x' }])).toBe('BAD_CONTENT');
    expect(await bad({ a: 1 })).toBe('BAD_CONTENT'); // banners 必须是数组
    expect(await bad({}, 'secrets')).toBe('BAD_CONTENT');

    const staff = [{ id: 's1', name: '王', visible: true }, { id: 's2', name: '李', visible: false }];
    await api.call('PUT', '/api/admin/contents/staff', { token: admin, body: { value: staff, version: 0 } });
    await api.call('PUT', '/api/admin/contents/about', { token: admin, body: { value: { intro: '麓商联', mission: '连接' }, version: 0 } });
    const pub = (await api.get('/api/content')).body.data;
    expect(pub.staff.map((s: any) => s.id)).toEqual(['s1']);
    expect(pub.about.intro).toBe('麓商联');
    expect(pub.banners[0].link).toBe('join');
    const all = (await api.get('/api/admin/contents', { token: admin })).body.data;
    expect(all.staff.value).toHaveLength(2);
    expect(all.banners.version).toBe(2);
  });
});

describe('公益项目与捐赠申报', () => {
  it('每 100 元 10 分，零头年度内累计；通过计入已筹，撤回扣回；改分值时按改后的发', async () => {
    const admin = await api.adminLogin();
    const s = await store(admin, '13800000003');
    const p = (await api.post('/api/admin/charity', { token: admin, body: { title: '冬日温暖捐', org: '麓湖社区发展基金会', target: 10000 } })).body.data;
    expect((await api.get('/api/charity')).body.data.map((x: any) => x.id)).toEqual([p.id]);
    const img = await upload(s.token);
    const claim = (amount: number) => api.post('/api/claims/charity', { token: s.token, account: s.accountId, body: { projectId: p.id, amount, imageUrls: [img.key] } });

    expect((await api.post('/api/claims/charity', { token: s.token, account: s.accountId, body: { projectId: p.id, amount: 100 } })).body.code).toBe('IMAGE_REQUIRED');
    const c1 = (await claim(150)).body.data;
    expect(c1).toMatchObject({ kind: 'charity', amount: 150, points: 10, section: 'donation' });
    expect((await api.post(`/api/admin/claims/${c1.id}/approve`, { token: admin, body: {} })).body.data.points).toBe(10); // 余 50 元
    const c2 = (await claim(60)).body.data;
    expect(c2.points).toBe(0);
    expect((await api.post(`/api/admin/claims/${c2.id}/approve`, { token: admin, body: {} })).body.data.points).toBe(10); // 50 + 60 = 110 → 10 分，余 10 元

    let pj = (await api.get('/api/admin/charity', { token: admin })).body.data[0];
    expect(pj).toMatchObject({ raised: 210, donors: 2 });
    const acc = (await api.get('/api/me', { token: s.token })).body.data.accounts[0];
    expect(acc).toMatchObject({ points: 20, sections: { donation: 20, synergy: 0, community: 0 } });

    await api.post(`/api/admin/claims/${c2.id}/revoke`, { token: admin, body: {} });
    pj = (await api.get('/api/admin/charity', { token: admin })).body.data[0];
    expect(pj).toMatchObject({ raised: 150, donors: 1 });

    const c3 = (await claim(500)).body.data;
    expect(c3.points).toBe(50);
    expect((await api.post(`/api/admin/claims/${c3.id}/approve`, { token: admin, body: { points: 30 } })).body.data.points).toBe(30);
    const ys = await prisma.accountYearSection.findFirst({ where: { accountId: s.accountId } });
    expect(ys!.donationCarry).toBe(1000); // 改分值时不动余额（10 元 = 1000 分）
    expect((await reconcile(prisma)).ok).toBe(true);

    // 下线后不能再申报；排序 / 上下线不影响其他字段
    await api.patch(`/api/admin/charity/${p.id}/meta`, { token: admin, body: { active: false } });
    expect((await claim(100)).status).toBe(404);
    expect((await api.get('/api/admin/charity', { token: admin })).body.data[0]).toMatchObject({ active: false, raised: 650, title: '冬日温暖捐' });
  });
});

describe('商学院到场发分', () => {
  it('同一门店同一课程只发一次；发过分的课程不能删除', async () => {
    const admin = await api.adminLogin();
    const [a, b, c] = await Promise.all(['13800000004', '13800000005', '13800000006'].map((p) => store(admin, p)));
    const course = (await api.post('/api/admin/courses', { token: admin, body: { title: '门店短视频', startAt: '2026-12-20T14:00:00+08:00', points: 30 } })).body.data;
    expect((await api.post(`/api/admin/courses/${course.id}/award`, { token: admin, body: { accountIds: [a.accountId, b.accountId] } })).body.data.count).toBe(2);
    expect((await api.post(`/api/admin/courses/${course.id}/award`, { token: admin, body: { accountIds: [a.accountId, c.accountId] } })).body.data.count).toBe(1);
    const list = (await api.get('/api/admin/courses', { token: admin })).body.data;
    expect(list[0].awarded.sort()).toEqual([a.accountId, b.accountId, c.accountId].sort());
    const acc = (await api.get('/api/me', { token: a.token })).body.data.accounts[0];
    expect(acc).toMatchObject({ points: 30, sections: { synergy: 30 } });
    const ledger = (await api.get('/api/ledger', { token: a.token, account: a.accountId })).body.data.items;
    expect(ledger[0].title).toBe('商学院到场 · 门店短视频');

    expect((await api.del(`/api/admin/courses/${course.id}`, { token: admin })).body.code).toBe('HAS_AWARDS');
    const c2 = (await api.post('/api/admin/courses', { token: admin, body: { title: '空课', startAt: '2026-12-21T14:00:00+08:00' } })).body.data;
    expect((await api.del(`/api/admin/courses/${c2.id}`, { token: admin })).status).toBe(200);
    expect((await reconcile(prisma)).ok).toBe(true);
  });
});

describe('入会申请与首页统计', () => {
  it('游客可提交；同号待审核不能重复；通过后该手机号绑定的门店标记会员', async () => {
    const admin = await api.adminLogin();
    const s = await store(admin, '13800000007');
    const body = { name: '林晓', phone: '13800000007', company: '湖畔咖啡', type: '麓商同行成员' };
    expect((await api.post('/api/leads', { body: { ...body, type: '随便' } })).status).toBe(400);
    const l = (await api.post('/api/leads', { body })).body.data;
    expect((await api.post('/api/leads', { body })).status).toBe(409);

    const list = (await api.get('/api/admin/leads', { token: admin })).body.data;
    expect(list[0].stores.map((x: any) => x.id)).toEqual([s.accountId]);
    await api.patch(`/api/admin/leads/${l.id}`, { token: admin, body: { note: '已电话沟通' } });
    const r = await api.patch(`/api/admin/leads/${l.id}`, { token: admin, body: { status: 'approved' } });
    expect(r.body.data.marked).toEqual(['店07']);
    const acc = (await api.get('/api/me', { token: s.token })).body.data.accounts[0];
    expect(acc.memberType).toBe('麓商同行成员');
    expect((await api.get('/api/admin/leads', { token: admin })).body.data[0]).toMatchObject({ status: 'approved', note: '已电话沟通' });

    const st = (await api.get('/api/stats')).body.data;
    expect(st).toMatchObject({ merchants: 1, members: 1, points: 0, donation: 0 });
  });
});
