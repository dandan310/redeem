/* 业务常量：与演示版 store.js 顶部常量保持一致 */
import type { Audience, Section, AccountKind } from '../generated/prisma/enums.ts';

export const SECTIONS: { key: Section; name: string; en: string }[] = [
  { key: 'donation', name: '公益捐赠值', en: 'GIVING' },
  { key: 'synergy', name: '商圈共生值', en: 'TOGETHER' },
  { key: 'community', name: '社区参与值', en: 'NEIGHBOR' },
];

export const TASK_CATS = ['公益活动', '商圈共创', '点评/体验任务'] as const;
export type TaskCat = (typeof TASK_CATS)[number];
// 活动分类固定对应积分板块
export const CAT_SECTION: Record<TaskCat, Section> = { 公益活动: 'donation', 商圈共创: 'synergy', '点评/体验任务': 'community' };

// 联合会会员类型（入会申请通过后标记到门店）
export const MEMBER_TYPES = ['麓商友成员', '麓商同行成员'] as const;

export const AUDIENCES: Record<Audience, string> = { all: '两类均可', merchant: '仅商户', person: '仅非商户' };

export const LEVELS = [
  { min: 0, name: '新芽', en: 'SEED' },
  { min: 200, name: '同行', en: 'RUNNER' },
  { min: 500, name: '共建', en: 'BUILDER' },
  { min: 1000, name: '共生', en: 'PARTNER' },
  { min: 2000, name: '灯塔', en: 'BEACON' },
];

export function levelOf(annual: number) {
  let idx = 0;
  LEVELS.forEach((l, i) => { if (annual >= l.min) idx = i; });
  const cur = LEVELS[idx]!, next = LEVELS[idx + 1] ?? null;
  return { idx, name: cur.name, en: cur.en, min: cur.min, next: next ? { name: next.name, min: next.min, gap: next.min - annual } : null };
}

/** 参与对象校验：活动 / 权益的 audience 与账号类型是否匹配 */
export function audienceOk(audience: Audience, kind: AccountKind | null | undefined) {
  if (audience === 'all' || !kind) return true;
  return audience === (kind === 'person' ? 'person' : 'merchant');
}
