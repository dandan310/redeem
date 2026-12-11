/*
 * 积分：唯一允许修改 accounts.points / account_year_sections / ledger 的地方。
 * 不变式：每次变动都在调用方的同一个事务里同时
 *   1) 改可用积分 accounts.points
 *   2) 改年度分项 account_year_sections（年度贡献值 = 三项之和）
 *   3) 追加一条 ledger 流水（只追加，不改不删）
 * 兑换（spend / refund）只动可用积分与流水，不动年度分项（年度贡献值不因兑换减少）。
 */
import type { Db, Tx } from '../../db.ts';
import { Prisma } from '../../generated/prisma/client.ts';
import type { Account, Section } from '../../generated/prisma/client.ts';
import { badRequest } from '../../lib/errors.ts';
import { levelOf } from '../../lib/rules.ts';
import { yearOf } from '../../lib/time.ts';

const COLS: Record<Section, string> = { donation: 'donation', synergy: 'synergy', community: 'community' };

async function addSection(tx: Tx, accountId: string, year: number, section: Section, delta: number) {
  const col = Prisma.raw(`"${COLS[section]}"`); // 列名来自白名单
  await tx.$executeRaw`
    INSERT INTO account_year_sections (account_id, year, ${col}) VALUES (${accountId}::uuid, ${year}, GREATEST(0, ${delta}))
    ON CONFLICT (account_id, year) DO UPDATE SET ${col} = GREATEST(0, account_year_sections.${col} + ${delta})`;
}

type GrantInput = {
  accountId: string;
  section: Section;
  points: number;
  title: string;
  refType: string;
  refId?: string | null;
  operatorId?: string | null;
  type?: 'earn' | 'adjust';
};

/** 发分：审核通过、商学院到场、后台调整 */
export async function grant(tx: Tx, p: GrantInput) {
  if (!Number.isInteger(p.points) || p.points <= 0) throw badRequest('发放分值必须是正整数');
  const year = yearOf();
  await tx.account.update({ where: { id: p.accountId }, data: { points: { increment: p.points } } });
  await addSection(tx, p.accountId, year, p.section, p.points);
  return tx.ledger.create({
    data: { accountId: p.accountId, year, type: p.type ?? 'earn', section: p.section, points: p.points, title: p.title, refType: p.refType, refId: p.refId ?? null, operatorId: p.operatorId ?? null },
  });
}

/**
 * 撤回一次发分：扣可用积分（可能为负，说明已被兑换使用）、扣发分当年的板块分项（不低于 0），
 * 写一条负数 revoke 流水，年度归属与原发分一致。
 */
export async function revokeGrant(tx: Tx, refType: string, refId: string, title: string, operatorId?: string | null) {
  const orig = await tx.ledger.findFirst({ where: { refType, refId, type: 'earn' } });
  if (!orig || !orig.section) return null; // 0 分通过的申报没有发分记录
  await tx.account.update({ where: { id: orig.accountId }, data: { points: { decrement: orig.points } } });
  await addSection(tx, orig.accountId, orig.year, orig.section, -orig.points);
  return tx.ledger.create({
    data: { accountId: orig.accountId, year: orig.year, type: 'revoke', section: orig.section, points: -orig.points, title: '撤回 · ' + title, refType, refId, operatorId: operatorId ?? null },
  });
}

type SpendInput = { accountId: string; points: number; title: string; refType: string; refId: string };

/**
 * 兑换扣分：只扣可用积分，不动年度分项。条件扣减（points >= 分值），并发时由行锁保证不会扣成负数。
 * 返回 false 表示可用积分不足（调用方据此回滚整个事务）。
 */
export async function spend(tx: Tx, p: SpendInput) {
  if (!Number.isInteger(p.points) || p.points <= 0) throw badRequest('扣减分值必须是正整数');
  const n = await tx.$executeRaw`UPDATE accounts SET points = points - ${p.points} WHERE id = ${p.accountId}::uuid AND points >= ${p.points}`;
  if (!n) return false;
  await tx.ledger.create({ data: { accountId: p.accountId, year: yearOf(), type: 'spend', section: null, points: -p.points, title: p.title, refType: p.refType, refId: p.refId } });
  return true;
}

/** 退回一次兑换扣分（订单取消）：加回可用积分，写一条正数 refund 流水，同样不动年度分项 */
export async function refund(tx: Tx, p: SpendInput & { operatorId?: string | null }) {
  if (!Number.isInteger(p.points) || p.points <= 0) throw badRequest('退回分值必须是正整数');
  await tx.account.update({ where: { id: p.accountId }, data: { points: { increment: p.points } } });
  return tx.ledger.create({ data: { accountId: p.accountId, year: yearOf(), type: 'refund', section: null, points: p.points, title: p.title, refType: p.refType, refId: p.refId, operatorId: p.operatorId ?? null } });
}

/** 账号积分概况：可用积分、当年分项、年度贡献值、等级 */
export async function pointsSummary(db: Db, account: Pick<Account, 'id' | 'points'>, year = yearOf()) {
  const ys = await db.accountYearSection.findUnique({ where: { accountId_year: { accountId: account.id, year } } });
  const sections = { donation: ys?.donation ?? 0, synergy: ys?.synergy ?? 0, community: ys?.community ?? 0 };
  const annual = sections.donation + sections.synergy + sections.community;
  return { points: account.points, year, sections, annual, level: levelOf(annual) };
}

/** 对账：可用积分 = 流水合计；年度分项 = 当年对应板块流水合计（分项不低于 0，正常情况下二者相等） */
export async function reconcile(db: Db) {
  const points = await db.$queryRaw<{ id: string; points: number; sum: number }[]>`
    SELECT a.id, a.points, COALESCE(SUM(l.points), 0)::int AS sum
    FROM accounts a LEFT JOIN ledger l ON l.account_id = a.id
    GROUP BY a.id HAVING a.points <> COALESCE(SUM(l.points), 0)`;
  const sections = await db.$queryRaw<{ account_id: string; year: number }[]>`
    SELECT s.account_id, s.year FROM account_year_sections s
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(points) FILTER (WHERE section = 'donation'), 0)::int AS d,
             COALESCE(SUM(points) FILTER (WHERE section = 'synergy'), 0)::int AS sy,
             COALESCE(SUM(points) FILTER (WHERE section = 'community'), 0)::int AS c
      FROM ledger WHERE account_id = s.account_id AND year = s.year AND type <> 'spend'
    ) l ON true
    WHERE s.donation <> l.d OR s.synergy <> l.sy OR s.community <> l.c`;
  // 每笔订单恰好一条扣分流水；已取消的订单恰好一条退回流水，金额与订单一致
  const orders = await db.$queryRaw<{ id: string; no: string }[]>`
    SELECT o.id, o.no FROM orders o
    LEFT JOIN LATERAL (
      SELECT COUNT(*) FILTER (WHERE type = 'spend' AND points = -o.cost)::int AS sp,
             COUNT(*) FILTER (WHERE type = 'refund' AND points = o.cost)::int AS rf,
             COUNT(*)::int AS n
      FROM ledger WHERE ref_type = 'order' AND ref_id = o.id
    ) l ON true
    WHERE l.sp <> 1 OR l.rf <> (CASE WHEN o.status = 'cancelled' THEN 1 ELSE 0 END) OR l.n <> l.sp + l.rf`;
  return { ok: points.length === 0 && sections.length === 0 && orders.length === 0, points, sections, orders };
}
