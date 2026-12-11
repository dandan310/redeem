/* 运营后台登录：账号 + 密码（argon2id），连续失败锁定，首次登录强制改密 */
import argon2 from 'argon2';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import type { Admin } from '../../generated/prisma/client.ts';
import { audit } from '../../lib/audit.ts';
import { issueToken, requireAdmin, revokeAllSessions, revokeSession } from '../../lib/auth.ts';
import { badRequest, tooMany, unauthorized } from '../../lib/errors.ts';
import { ok, parse } from '../../lib/http.ts';
import { hit } from '../../lib/ratelimit.ts';

const MAX_FAILS = 5;
const LOCK_MIN = 15;

export const passwordSchema = z
  .string()
  .min(8, '密码至少 8 位')
  .max(64, '密码最多 64 位')
  .regex(/[A-Za-z]/, '密码需包含字母')
  .regex(/\d/, '密码需包含数字');

export const hashPassword = (pw: string) => argon2.hash(pw, { type: argon2.argon2id });

export const adminView = (a: Admin) => ({ id: a.id, username: a.username, name: a.name, phone: a.phone, role: a.role, status: a.status, mustChange: a.mustChange, lastLoginAt: a.lastLoginAt, createdAt: a.createdAt });

export default async function adminAuthRoutes(app: FastifyInstance) {
  app.post('/api/admin/auth/login', async (req) => {
    const b = parse(z.object({ username: z.string().trim().min(1, '请输入账号'), password: z.string().min(1, '请输入密码') }), req.body);
    await hit(`admin-login:ip:${req.ip}`, 30, 900, '尝试次数过多，请稍后再试');
    const a = await prisma.admin.findUnique({ where: { username: b.username } });
    if (a?.lockedUntil && a.lockedUntil > new Date()) throw tooMany(`密码错误次数过多，请 ${Math.ceil((a.lockedUntil.getTime() - Date.now()) / 60000)} 分钟后再试`, 'ADMIN_LOCKED');
    // 账号不存在时也做一次哈希校验，避免通过响应时间探测账号
    const good = a ? await argon2.verify(a.passwordHash, b.password) : (await argon2.hash(b.password), false);
    if (!a || !good) {
      if (a) {
        const fails = a.failedCount + 1;
        await prisma.admin.update({ where: { id: a.id }, data: fails >= MAX_FAILS ? { failedCount: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60000) } : { failedCount: fails } });
      }
      throw unauthorized('账号或密码不正确', 'ADMIN_LOGIN_FAILED');
    }
    if (a.status !== 'active') throw unauthorized('账号已停用，请联系超级管理员', 'ADMIN_DISABLED');
    const admin = await prisma.admin.update({ where: { id: a.id }, data: { failedCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const t = await issueToken('admin', admin.id);
    await audit(prisma, req, admin.id, '登录后台');
    return ok({ ...t, admin: adminView(admin) });
  });

  app.post('/api/admin/auth/logout', async (req) => {
    const { jti } = await requireAdmin(req, { allowMustChange: true });
    await revokeSession(jti);
    return ok(null);
  });

  app.get('/api/admin/me', async (req) => {
    const { admin } = await requireAdmin(req, { allowMustChange: true });
    return ok(adminView(admin));
  });

  // 修改自己的密码：成功后其他登录全部失效
  app.post('/api/admin/auth/password', async (req) => {
    const { admin, jti } = await requireAdmin(req, { allowMustChange: true });
    const b = parse(z.object({ oldPassword: z.string().min(1, '请输入原密码'), newPassword: passwordSchema }), req.body);
    if (!(await argon2.verify(admin.passwordHash, b.oldPassword))) throw badRequest('原密码不正确', 'OLD_PASSWORD_WRONG');
    if (b.oldPassword === b.newPassword) throw badRequest('新密码不能与原密码相同');
    await prisma.admin.update({ where: { id: admin.id }, data: { passwordHash: await hashPassword(b.newPassword), mustChange: false } });
    await revokeAllSessions(admin.id, 'admin', jti);
    await audit(prisma, req, admin.id, '修改密码', { type: 'admin', id: admin.id });
    return ok(null);
  });
}
