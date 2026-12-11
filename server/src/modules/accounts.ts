/* 账号（门店 / 个人）通用：编号生成、对外展示结构 */
import type { Db } from '../db.ts';
import type { Account, District, MemberRole } from '../generated/prisma/client.ts';
import { randomBindCode, randomDigits } from '../lib/crypto.ts';
import { pointsSummary } from './points/service.ts';

/** 门店编号 M + 5 位、个人编号 P + 5 位 */
export async function uniqueCode(db: Db, prefix: 'M' | 'P') {
  for (let i = 0; i < 20; i++) {
    const code = prefix + randomDigits(5);
    if (!(await db.account.findUnique({ where: { code } }))) return code;
  }
  throw new Error('编号生成失败');
}

export async function uniqueBindCode(db: Db) {
  for (let i = 0; i < 20; i++) {
    const bindCode = randomBindCode();
    if (!(await db.account.findUnique({ where: { bindCode } }))) return bindCode;
  }
  throw new Error('绑定码生成失败');
}

/** 商户端看到的账号信息；绑定码只给店长 */
export async function accountView(db: Db, a: Account & { district?: District | null }, role?: MemberRole) {
  return {
    id: a.id,
    kind: a.kind,
    name: a.name,
    category: a.category,
    unit: a.unit,
    code: a.code,
    district: a.district ? { id: a.district.id, name: a.district.name } : null,
    memberType: a.memberType,
    role: role ?? null,
    bindCode: role === 'owner' && a.kind === 'store' ? a.bindCode : undefined,
    ...(await pointsSummary(db, a)),
  };
}
