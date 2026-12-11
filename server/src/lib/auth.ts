import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { createSigner, createVerifier } from 'fast-jwt';
import { prisma } from '../db.ts';
import { env } from '../env.ts';
import type { AdminRole } from '../generated/prisma/enums.ts';
import { badRequest, forbidden, unauthorized } from './errors.ts';
import { uuidSchema } from './http.ts';

/*
 * 两套 token：商户端（aud=app，30 天）与运营后台（aud=admin，8 小时），密钥不同。
 * 每个 token 对应 sessions 表一行，登出 / 强制下线 / 改密时吊销。
 */
type Aud = 'app' | 'admin';
const TTL: Record<Aud, number> = { app: 30 * 86400_000, admin: 8 * 3600_000 };
const KEYS: Record<Aud, string> = { app: env.JWT_APP_SECRET, admin: env.JWT_ADMIN_SECRET };
const signers = {
  app: createSigner({ key: KEYS.app, expiresIn: TTL.app, aud: 'app' }),
  admin: createSigner({ key: KEYS.admin, expiresIn: TTL.admin, aud: 'admin' }),
};
const verifiers = {
  app: createVerifier({ key: KEYS.app, allowedAud: 'app' }),
  admin: createVerifier({ key: KEYS.admin, allowedAud: 'admin' }),
};

export async function issueToken(aud: Aud, subject: string) {
  const jti = randomUUID();
  await prisma.session.create({ data: { jti, subject, aud, expiresAt: new Date(Date.now() + TTL[aud]) } });
  return { token: signers[aud]({ sub: subject, jti }), expiresIn: TTL[aud] / 1000 };
}

export const revokeSession = (jti: string) => prisma.session.updateMany({ where: { jti, revokedAt: null }, data: { revokedAt: new Date() } });
export const revokeAllSessions = (subject: string, aud: Aud, exceptJti?: string) =>
  prisma.session.updateMany({ where: { subject, aud, revokedAt: null, ...(exceptJti ? { jti: { not: exceptJti } } : {}) }, data: { revokedAt: new Date() } });

const bearer = (req: FastifyRequest) => {
  const h = req.headers.authorization;
  return h && h.startsWith('Bearer ') ? h.slice(7) : null;
};

async function verify(req: FastifyRequest, aud: Aud) {
  const t = bearer(req);
  if (!t) throw unauthorized();
  let p: { sub?: string; jti?: string };
  try {
    p = verifiers[aud](t);
  } catch {
    throw unauthorized('登录已过期，请重新登录', 'TOKEN_INVALID');
  }
  const s = p.jti ? await prisma.session.findUnique({ where: { jti: p.jti } }) : null;
  if (!s || s.revokedAt || s.expiresAt < new Date() || s.aud !== aud || s.subject !== p.sub) throw unauthorized('登录已失效，请重新登录', 'SESSION_REVOKED');
  return { subject: s.subject, jti: s.jti };
}

/** 商户端：已登录用户 */
export async function requireUser(req: FastifyRequest) {
  const { subject, jti } = await verify(req, 'app');
  const user = await prisma.user.findUnique({ where: { id: subject } });
  if (!user) throw unauthorized();
  return { user, jti };
}

/** 商户端：已登录且通过 X-Account-Id 选中了一个自己有权限的账号（门店或个人） */
export async function requireAccount(req: FastifyRequest) {
  const ctx = await requireUser(req);
  const raw = req.headers['x-account-id'];
  if (typeof raw !== 'string' || !uuidSchema.safeParse(raw).success) throw badRequest('请先绑定门店或开通个人账号', 'ACCOUNT_REQUIRED');
  const member = await prisma.accountMember.findUnique({ where: { userId_accountId: { userId: ctx.user.id, accountId: raw } }, include: { account: true } });
  if (!member || member.status !== 'active' || member.account.status !== 'active') throw forbidden('你没有该账号的权限', 'ACCOUNT_FORBIDDEN');
  return { ...ctx, member, account: member.account };
}

/** 商户端：游客可访问，带了 token 和账号时按账号身份返回 */
export async function optionalAccount(req: FastifyRequest) {
  if (!bearer(req) || !req.headers['x-account-id']) return null;
  return requireAccount(req);
}

/** 后台：已登录管理员；roles 限定角色；首次登录未改密时只允许改密相关接口 */
export async function requireAdmin(req: FastifyRequest, opts: { roles?: AdminRole[]; allowMustChange?: boolean } = {}) {
  const { subject, jti } = await verify(req, 'admin');
  const admin = await prisma.admin.findUnique({ where: { id: subject } });
  if (!admin || admin.status !== 'active') throw unauthorized('账号不可用，请联系超级管理员', 'ADMIN_DISABLED');
  if (admin.mustChange && !opts.allowMustChange) throw forbidden('请先修改初始密码', 'MUST_CHANGE_PASSWORD');
  if (opts.roles && !opts.roles.includes(admin.role)) throw forbidden('仅超级管理员可操作', 'SUPER_ONLY');
  return { admin, jti };
}
