/* 运营后台：数据统计与 CSV 导出（Excel 可直接打开） */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import { audit } from '../../lib/audit.ts';
import { requireAdmin } from '../../lib/auth.ts';
import { ok, parse } from '../../lib/http.ts';
import { SECTIONS, levelOf } from '../../lib/rules.ts';
import { yearOf } from '../../lib/time.ts';

const TYPE = { earn: '发放', revoke: '撤回', spend: '兑换', refund: '退回', adjust: '调整' } as Record<string, string>;
const ORDER = { pending: '待处理', processing: '处理中', done: '已完成', cancelled: '已取消' } as Record<string, string>;
const CLAIM = { pending: '待审核', approved: '已通过', rejected: '已退回', revoked: '已撤回积分', withdrawn: '商户撤回' } as Record<string, string>;
const LEAD = { new: '待审核', contacted: '已联系', approved: '已通过', invalid: '未通过' } as Record<string, string>;
const SEC = Object.fromEntries(SECTIONS.map((s) => [s.key, s.name])) as Record<string, string>;
const EXPORTS = { accounts: '账号与积分', ledger: '积分流水', claims: '申报记录', orders: '兑换订单', leads: '入会申请' } as const;

const bj = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmt = (d: Date | null | undefined) => (d ? bj.format(d) : '');

/** CSV 单元格：加引号转义；以 = + - @ 等开头的文本前加 '，防止 Excel 当作公式执行 */
function cell(v: unknown) {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
export const toCsv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

/** 当年各账号的年度分项 */
async function yearSections(year: number) {
  const ys = await prisma.accountYearSection.findMany({ where: { year } });
  return new Map(ys.map((y) => [y.accountId, { donation: y.donation, synergy: y.synergy, community: y.community }]));
}

export default async function adminStatsRoutes(app: FastifyInstance) {
  app.get('/api/admin/stats/overview', async (req) => {
    await requireAdmin(req);
    const year = yearOf();
    const [earn, revoke, spend, refund, claimGroups, merchants, persons, members, users, donation, stores, ys] = await Promise.all([
      prisma.ledger.aggregate({ where: { type: 'earn' }, _sum: { points: true } }),
      prisma.ledger.aggregate({ where: { type: 'revoke' }, _sum: { points: true } }),
      prisma.ledger.aggregate({ where: { type: 'spend' }, _sum: { points: true } }),
      prisma.ledger.aggregate({ where: { type: 'refund' }, _sum: { points: true } }),
      prisma.claim.groupBy({ by: ['status'], _count: true }),
      prisma.account.count({ where: { kind: 'store', status: 'active' } }),
      prisma.account.count({ where: { kind: 'person', status: 'active' } }),
      prisma.account.count({ where: { kind: 'store', status: 'active', memberType: { not: '' } } }),
      prisma.user.count(),
      prisma.charityProject.aggregate({ _sum: { raised: true } }),
      prisma.account.findMany({ where: { kind: 'store', status: 'active' }, select: { id: true, name: true, points: true } }),
      yearSections(year),
    ]);
    const cnt = Object.fromEntries(claimGroups.map((g) => [g.status, g._count])) as Record<string, number>;
    const reviewed = (cnt.approved ?? 0) + (cnt.revoked ?? 0) + (cnt.rejected ?? 0);
    const sections = { donation: 0, synergy: 0, community: 0 };
    const ranking = stores
      .map((s) => {
        const y = ys.get(s.id) ?? { donation: 0, synergy: 0, community: 0 };
        sections.donation += y.donation; sections.synergy += y.synergy; sections.community += y.community;
        const annual = y.donation + y.synergy + y.community;
        return { id: s.id, name: s.name, points: s.points, sections: y, annual, level: levelOf(annual).name };
      })
      .sort((a, b) => b.annual - a.annual || a.name.localeCompare(b.name, 'zh'));
    return ok({
      year,
      issued: (earn._sum.points ?? 0) + (revoke._sum.points ?? 0), // 撤回为负流水，净发放
      spent: -((spend._sum.points ?? 0) + (refund._sum.points ?? 0)), // 兑换为负、退回为正，净消耗
      approvalRate: reviewed ? Math.round((((cnt.approved ?? 0) + (cnt.revoked ?? 0)) / reviewed) * 100) : 0,
      pendingClaims: cnt.pending ?? 0,
      merchants, persons, members, users,
      donation: donation._sum.raised ?? 0,
      sections,
      ranking: ranking.slice(0, 100),
    });
  });

  // 导出：type 见 EXPORTS；流水 / 申报 / 订单可按北京时间日期筛选（from / to 为 YYYY-MM-DD，含当天）
  app.get('/api/admin/stats/export', async (req, reply) => {
    const { admin } = await requireAdmin(req);
    const q = parse(
      z.object({
        type: z.enum(Object.keys(EXPORTS) as [keyof typeof EXPORTS], { message: '导出类型不正确' }),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
      req.query,
    );
    const createdAt = {
      ...(q.from ? { gte: new Date(q.from + 'T00:00:00+08:00') } : {}),
      ...(q.to ? { lt: new Date(new Date(q.to + 'T00:00:00+08:00').getTime() + 86400_000) } : {}),
    };
    const LIMIT = 50_000;
    let rows: unknown[][];
    if (q.type === 'accounts') {
      const year = yearOf();
      const [list, ys] = await Promise.all([
        prisma.account.findMany({ include: { district: { select: { name: true } } }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }] }),
        yearSections(year),
      ]);
      rows = [['编号', '类型', '名称', '品类', '商圈', '会员类型', '所属单位', '联系人', '状态', '可用积分', ...SECTIONS.map((s) => `${year} ${s.name}`), `${year} 年度贡献`, '等级', '创建时间']];
      for (const a of list) {
        const y = ys.get(a.id) ?? { donation: 0, synergy: 0, community: 0 };
        const annual = y.donation + y.synergy + y.community;
        rows.push([a.code, a.kind === 'store' ? '门店' : '个人', a.name, a.category, a.district?.name ?? '', a.memberType, a.unit, a.contact, a.status === 'active' ? '正常' : '停用', a.points, y.donation, y.synergy, y.community, annual, levelOf(annual).name, fmt(a.createdAt)]);
      }
    } else if (q.type === 'ledger') {
      const list = await prisma.ledger.findMany({ where: { createdAt }, include: { account: { select: { code: true, name: true } } }, orderBy: { createdAt: 'asc' }, take: LIMIT });
      rows = [['时间', '账号编号', '账号', '类型', '板块', '积分', '说明']];
      for (const l of list) rows.push([fmt(l.createdAt), l.account.code, l.account.name, TYPE[l.type] ?? l.type, l.section ? SEC[l.section] : '', l.points, l.title]);
    } else if (q.type === 'claims') {
      const list = await prisma.claim.findMany({ where: { createdAt }, include: { account: { select: { code: true, name: true } }, user: { select: { phone: true } } }, orderBy: { createdAt: 'asc' }, take: LIMIT });
      rows = [['提交时间', '账号编号', '账号', '提交人手机号', '内容', '板块', '捐赠金额（元）', '分值', '状态', '退回原因', '审核时间']];
      for (const c of list) rows.push([fmt(c.createdAt), c.account.code, c.account.name, c.user?.phone ?? '', c.title, SEC[c.section] ?? '', c.amount == null ? '' : c.amount / 100, c.points, CLAIM[c.status] ?? c.status, c.reason, fmt(c.reviewedAt)]);
    } else if (q.type === 'orders') {
      const list = await prisma.order.findMany({ where: { createdAt }, include: { account: { select: { code: true, name: true } } }, orderBy: { createdAt: 'asc' }, take: LIMIT });
      rows = [['单号', '下单时间', '账号编号', '账号', '权益', '消耗积分', '状态', '取消原因', '更新时间']];
      for (const o of list) rows.push([o.no, fmt(o.createdAt), o.account.code, o.account.name, o.name, o.cost, ORDER[o.status] ?? o.status, o.reason, fmt(o.updatedAt)]);
    } else {
      const list = await prisma.lead.findMany({ where: { createdAt }, orderBy: { createdAt: 'asc' }, take: LIMIT });
      rows = [['提交时间', '姓名', '手机号', '公司 / 品牌', '会员类型', '状态', '备注']];
      for (const l of list) rows.push([fmt(l.createdAt), l.name, l.phone, l.company, l.type, LEAD[l.status] ?? l.status, l.note]);
    }
    await prisma.$transaction((tx) => audit(tx, req, admin.id, '导出' + EXPORTS[q.type], { type: 'export', id: null }, { from: q.from ?? '', to: q.to ?? '', rows: rows.length - 1 }));
    const day = fmt(new Date()).slice(0, 10);
    const name = `lsl-${q.type}-${day}.csv`;
    return reply
      .type('text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(`麓商联-${EXPORTS[q.type]}-${day}.csv`)}`)
      .header('Cache-Control', 'no-store')
      .send(toCsv(rows));
  });
}
