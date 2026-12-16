/* 运营后台：审核中心（积分申报）、入驻申请、门店成员绑定 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { audit } from '../../lib/audit.ts';
import { requireAdmin } from '../../lib/auth.ts';
import { conflict, notFound } from '../../lib/errors.ts';
import { ok, pageQuery, parse, skipTake, uuidSchema } from '../../lib/http.ts';
import { uniqueBindCode, uniqueCode } from '../accounts.ts';
import { grant, revokeGrant } from '../points/service.ts';
import { fileUrl } from '../../lib/storage.ts';
import { sms } from '../../lib/sms.ts';
import { yearOf } from '../../lib/time.ts';

const idParam = z.object({ id: uuidSchema });
const STALE = '状态已变化，请刷新后重试';

export default async function adminReviewRoutes(app: FastifyInstance) {
  /* ---------- 积分申报 ---------- */
  app.get('/api/admin/claims', async (req) => {
    await requireAdmin(req);
    const q = parse(pageQuery.extend({ status: z.enum(['pending', 'approved', 'rejected', 'revoked', 'withdrawn']).optional(), accountId: uuidSchema.optional() }), req.query);
    const where: Prisma.ClaimWhereInput = { ...(q.status ? { status: q.status } : {}), ...(q.accountId ? { accountId: q.accountId } : {}) };
    const [items, total] = await Promise.all([
      prisma.claim.findMany({ where, include: { account: { select: { id: true, name: true, kind: true, code: true } }, user: { select: { name: true, phone: true } } }, orderBy: { createdAt: q.status === 'pending' ? 'asc' : 'desc' }, ...skipTake(q) }),
      prisma.claim.count({ where }),
    ]);
    return ok({ items: items.map((c) => ({ ...c, amount: c.amount == null ? null : c.amount / 100, imageUrls: c.imageUrls.map((k) => fileUrl(k)) })), total });
  });

  // 通过：可调整实际发放分值（默认活动分值）；同一申报只能通过一次
  // 公益捐赠不改分值时按年度累计折算：每 100 元计 10 分，不足 100 元的部分记入当年余额，下次申报合并计算
  app.post('/api/admin/claims/:id/approve', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ points: z.coerce.number().int('分值必须是整数').min(0, '分值不能为负').max(100000).optional() }), req.body);
    const res = await prisma.$transaction(async (tx) => {
      const c = await tx.claim.findUnique({ where: { id } });
      if (!c) throw notFound('申报不存在');
      const upd = await tx.claim.updateMany({ where: { id, status: 'pending' }, data: { status: 'approved', reviewedBy: admin.id, reviewedAt: new Date() } });
      if (!upd.count) throw conflict(STALE, 'STALE');
      let pts = b.points ?? c.points;
      if (c.kind === 'charity' && c.amount) {
        if (b.points === undefined || b.points === c.points) {
          const year = yearOf();
          const ys = await tx.accountYearSection.upsert({ where: { accountId_year: { accountId: c.accountId, year } }, create: { accountId: c.accountId, year }, update: {} });
          const total = ys.donationCarry + c.amount;
          pts = Math.floor(total / 10000) * 10;
          await tx.accountYearSection.update({ where: { accountId_year: { accountId: c.accountId, year } }, data: { donationCarry: total % 10000 } });
        }
        if (c.projectId) await tx.charityProject.update({ where: { id: c.projectId }, data: { raised: { increment: Math.floor(c.amount / 100) }, donors: { increment: 1 } } });
      }
      await tx.claim.update({ where: { id }, data: { points: pts } });
      if (pts > 0) await grant(tx, { accountId: c.accountId, section: c.section, points: pts, title: c.title, refType: 'claim', refId: c.id, operatorId: admin.id });
      await audit(tx, req, admin.id, '通过积分申报', { type: 'claim', id }, { accountId: c.accountId, title: c.title, points: pts });
      const u = c.userId ? await tx.user.findUnique({ where: { id: c.userId }, select: { phone: true } }) : null;
      return { id, points: pts, phone: u?.phone, title: c.title };
    });
    sms.notify(res.phone, 'review', { title: res.title, result: res.points > 0 ? `已通过，获得 ${res.points} 积分` : '已通过' });
    return ok({ id: res.id, points: res.points });
  });

  app.post('/api/admin/claims/:id/reject', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().max(200).default('') }), req.body);
    const c = await prisma.$transaction(async (tx) => {
      const upd = await tx.claim.updateMany({ where: { id, status: 'pending' }, data: { status: 'rejected', reason, reviewedBy: admin.id, reviewedAt: new Date() } });
      if (!upd.count) throw conflict(STALE, 'STALE');
      await audit(tx, req, admin.id, '退回积分申报', { type: 'claim', id }, { reason });
      return tx.claim.findUnique({ where: { id }, select: { title: true, user: { select: { phone: true } } } });
    });
    sms.notify(c?.user?.phone, 'review', { title: c?.title ?? '积分申报', result: '未通过，请登录查看原因' });
    return ok(null);
  });

  // 撤回已通过的申报：扣回积分并写负数流水
  app.post('/api/admin/claims/:id/revoke', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().max(200).default('') }), req.body);
    await prisma.$transaction(async (tx) => {
      const c = await tx.claim.findUnique({ where: { id } });
      if (!c) throw notFound('申报不存在');
      const upd = await tx.claim.updateMany({ where: { id, status: 'approved' }, data: { status: 'revoked', reason } });
      if (!upd.count) throw conflict(STALE, 'STALE');
      await revokeGrant(tx, 'claim', c.id, c.title, admin.id);
      // 公益捐赠：扣回项目已筹金额（不低于 0）；已并入年度余额的零头不回退
      if (c.kind === 'charity' && c.projectId && c.amount) {
        await tx.$executeRaw`UPDATE charity_projects SET raised = GREATEST(0, raised - ${Math.floor(c.amount / 100)}), donors = GREATEST(0, donors - 1) WHERE id = ${c.projectId}::uuid`;
      }
      await audit(tx, req, admin.id, '撤回积分', { type: 'claim', id }, { accountId: c.accountId, title: c.title, points: c.points, reason });
    });
    return ok(null);
  });

  /* ---------- 入驻申请 ---------- */
  app.get('/api/admin/applications', async (req) => {
    await requireAdmin(req);
    const q = parse(pageQuery.extend({ status: z.enum(['pending', 'approved', 'rejected']).optional() }), req.query);
    const where: Prisma.ApplicationWhereInput = q.status ? { status: q.status } : {};
    const [items, total] = await Promise.all([prisma.application.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }), prisma.application.count({ where })]);
    return ok({ items, total });
  });

  // 通过：建门店（生成编号与绑定码），申请人成为店长
  app.post('/api/admin/applications/:id/review', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { pass } = parse(z.object({ pass: z.boolean() }), req.body);
    const res = await prisma.$transaction(async (tx) => {
      const a = await tx.application.findUnique({ where: { id } });
      if (!a) throw notFound('申请不存在');
      let accountId: string | null = null;
      if (pass) {
        const acc = await tx.account.create({
          data: { kind: 'store', name: a.name, category: a.category, contact: a.contact, phone: a.phone, unit: a.unit, districtId: a.districtId, code: await uniqueCode(tx, 'M'), bindCode: await uniqueBindCode(tx) },
        });
        accountId = acc.id;
        if (a.userId) {
          await tx.accountMember.upsert({
            where: { userId_accountId: { userId: a.userId, accountId: acc.id } },
            create: { userId: a.userId, accountId: acc.id, role: 'owner', status: 'active', note: '入驻申请', reviewedBy: admin.id, reviewedAt: new Date() },
            update: { role: 'owner', status: 'active' },
          });
        }
      }
      const upd = await tx.application.updateMany({ where: { id, status: 'pending' }, data: { status: pass ? 'approved' : 'rejected', accountId, reviewedBy: admin.id, reviewedAt: new Date() } });
      if (!upd.count) throw conflict(STALE, 'STALE'); // 回滚上面新建的门店
      await audit(tx, req, admin.id, pass ? '通过入驻申请' : '驳回入驻申请', { type: 'application', id }, { name: a.name, accountId });
      return { id, status: pass ? 'approved' : 'rejected', accountId, phone: a.phone, name: a.name };
    });
    sms.notify(res.phone, 'review', { title: '入驻申请 · ' + res.name, result: pass ? '已通过' : '未通过' });
    return ok({ id: res.id, status: res.status, accountId: res.accountId });
  });

  /* ---------- 门店成员绑定申请 ---------- */
  app.get('/api/admin/members', async (req) => {
    await requireAdmin(req);
    const q = parse(pageQuery.extend({ status: z.enum(['pending', 'active', 'rejected', 'removed']).default('pending'), accountId: uuidSchema.optional() }), req.query);
    const where: Prisma.AccountMemberWhereInput = { status: q.status, ...(q.accountId ? { accountId: q.accountId } : {}) };
    const [items, total] = await Promise.all([
      prisma.accountMember.findMany({ where, include: { user: { select: { id: true, name: true, phone: true, lastLoginAt: true } }, account: { select: { id: true, name: true, kind: true, code: true } } }, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      prisma.accountMember.count({ where }),
    ]);
    return ok({ items: items.map((m) => ({ ...m, photoUrl: fileUrl(m.photoUrl) })), total });
  });

  // 通过：门店还没有店长时成为店长，否则为店员
  app.post('/api/admin/members/:id/review', async (req) => {
    const { admin } = await requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const { pass } = parse(z.object({ pass: z.boolean() }), req.body);
    const res = await prisma.$transaction(async (tx) => {
      const m = await tx.accountMember.findUnique({ where: { id } });
      if (!m) throw notFound('申请不存在');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'store:' + m.accountId}))`;
      const hasOwner = pass ? await tx.accountMember.count({ where: { accountId: m.accountId, role: 'owner', status: 'active' } }) : 1;
      const role = hasOwner ? 'staff' : 'owner';
      const upd = await tx.accountMember.updateMany({ where: { id, status: 'pending' }, data: { status: pass ? 'active' : 'rejected', role, reviewedBy: admin.id, reviewedAt: new Date() } });
      if (!upd.count) throw conflict(STALE, 'STALE');
      await audit(tx, req, admin.id, pass ? '通过门店绑定' : '驳回门店绑定', { type: 'member', id }, { accountId: m.accountId, userId: m.userId, role });
      const info = await tx.accountMember.findUnique({ where: { id }, select: { user: { select: { phone: true } }, account: { select: { name: true } } } });
      return { id, status: pass ? 'active' : 'rejected', role: pass ? role : null, phone: info?.user.phone, name: info?.account.name ?? '' };
    });
    sms.notify(res.phone, 'review', { title: '绑定门店 · ' + res.name, result: pass ? '已通过' : '未通过' });
    return ok({ id: res.id, status: res.status, role: res.role });
  });
}
