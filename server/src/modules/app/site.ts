/* 商户端：页面内容、公益项目与捐赠申报、首页统计、入会申请 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { CharityProject } from '../../generated/prisma/client.ts';
import { requireAccount, requireUser } from '../../lib/auth.ts';
import { badRequest, conflict, notFound } from '../../lib/errors.ts';
import { ok, parse, phoneSchema, uuidSchema } from '../../lib/http.ts';
import { hit } from '../../lib/ratelimit.ts';
import { MEMBER_TYPES } from '../../lib/rules.ts';
import { checkOwnImages, claimView, imageKeys } from './tasks.ts';

export const charityView = (p: CharityProject) => ({
  id: p.id, title: p.title, org: p.org, summary: p.summary, desc: p.desc, guide: p.guide, target: p.target, raised: p.raised, donors: p.donors, image: p.coverUrl, sort: p.sort,
});

/** 带了商户端 token 就识别用户（游客也能提交入会申请） */
async function maybeUser(req: FastifyRequest) {
  if (!req.headers.authorization) return null;
  return requireUser(req).then((x) => x.user, () => null);
}

export default async function siteRoutes(app: FastifyInstance) {
  // 全部页面内容；工作人员只返回展示中的
  app.get('/api/content', async () => {
    const rows = await prisma.content.findMany();
    const out: Record<string, unknown> = {};
    for (const r of rows) out[r.key] = r.key === 'staff' && Array.isArray(r.value) ? r.value.filter((s) => (s as { visible?: boolean })?.visible !== false) : r.value;
    return ok(out);
  });

  app.get('/api/charity', async () => {
    const rows = await prisma.charityProject.findMany({ where: { active: true }, orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] });
    return ok(rows.map(charityView));
  });

  // 首页统计（系统自动统计的口径）
  app.get('/api/stats', async () => {
    const now = new Date();
    const [merchants, activities, donation, points, members] = await Promise.all([
      prisma.account.count({ where: { kind: 'store', status: 'active' } }),
      prisma.task.count({ where: { active: true, AND: [{ OR: [{ startAt: null }, { startAt: { lte: now } }] }, { OR: [{ endAt: null }, { endAt: { gte: now } }] }] } }),
      prisma.charityProject.aggregate({ _sum: { raised: true } }),
      prisma.ledger.aggregate({ where: { type: 'earn' }, _sum: { points: true } }),
      prisma.account.count({ where: { kind: 'store', status: 'active', memberType: { not: '' } } }),
    ]);
    return ok({ merchants, activities, donation: donation._sum.raised ?? 0, points: points._sum.points ?? 0, members });
  });

  // 公益捐赠申报：金额（元，整数），凭证图片先上传；审核时按年度累计折算分值
  app.post('/api/claims/charity', async (req) => {
    const { user, account } = await requireAccount(req);
    const b = parse(
      z.object({
        projectId: uuidSchema,
        amount: z.coerce.number().int('捐赠金额请填写整数（元）').min(1, '请填写捐赠金额').max(10_000_000),
        note: z.string().trim().max(500).default(''),
        imageUrls: imageKeys,
      }),
      req.body,
    );
    if (!b.imageUrls.length) throw badRequest('请上传到账截图或捐赠证书', 'IMAGE_REQUIRED');
    await checkOwnImages(user.id, b.imageUrls);
    const p = await prisma.charityProject.findUnique({ where: { id: b.projectId } });
    if (!p || !p.active) throw notFound('公益项目不存在或已结束');
    const c = await prisma.claim.create({
      data: { accountId: account.id, userId: user.id, kind: 'charity', projectId: p.id, section: 'donation', title: '公益 · ' + p.title, amount: b.amount * 100, points: Math.floor(b.amount / 100) * 10, note: b.note, imageUrls: b.imageUrls },
    });
    return ok(claimView(c));
  });

  // 入会申请（麓商友 / 麓商同行成员），后台人工审核
  app.post('/api/leads', async (req) => {
    const b = parse(
      z.object({
        name: z.string({ message: '请填写姓名' }).trim().min(1, '请填写姓名').max(20),
        phone: phoneSchema,
        company: z.string({ message: '请填写公司 / 品牌名' }).trim().min(1, '请填写公司 / 品牌名').max(50),
        type: z.enum(MEMBER_TYPES, { message: '请选择会员类型' }),
      }),
      req.body,
    );
    await hit(`lead:ip:${req.ip}`, 10, 3600, '提交太频繁，请稍后再试');
    if (await prisma.lead.findFirst({ where: { phone: b.phone, status: 'new' } })) throw conflict('该手机号已有申请在审核中');
    const user = await maybeUser(req);
    const l = await prisma.lead.create({ data: { ...b, userId: user?.id ?? null } });
    return ok({ id: l.id, status: l.status });
  });
}
