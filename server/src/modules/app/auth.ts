/* 商户端登录：手机号 + 短信验证码 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../db.ts';
import { env } from '../../env.ts';
import { issueToken, requireUser, revokeSession } from '../../lib/auth.ts';
import { hashCode, randomDigits, sameHash } from '../../lib/crypto.ts';
import { badRequest } from '../../lib/errors.ts';
import { ok, parse, phoneSchema } from '../../lib/http.ts';
import { hit } from '../../lib/ratelimit.ts';
import { sms } from '../../lib/sms.ts';
import { meView } from './me.ts';

const CODE_TTL = 5 * 60; // 秒
const MAX_ATTEMPTS = 5;

export default async function authRoutes(app: FastifyInstance) {
  app.post('/api/auth/sms', async (req) => {
    const { phone } = parse(z.object({ phone: phoneSchema }), req.body);
    await hit(`sms:phone:${phone}`, 1, 60, '验证码发送太频繁，请 60 秒后再试');
    await hit(`sms:phone-day:${phone}`, 10, 86400, '今天获取验证码次数已达上限');
    await hit(`sms:ip:${req.ip}`, 30, 3600, '请求太频繁，请稍后再试');
    const code = randomDigits(6);
    await prisma.smsCode.create({ data: { phone, codeHash: hashCode(phone, code), expiresAt: new Date(Date.now() + CODE_TTL * 1000), ip: req.ip } });
    await sms.sendCode(phone, code);
    // 仅开发 / 测试环境把验证码返回给前端，方便联调
    return ok({ expiresIn: CODE_TTL, ...(env.SMS_MODE === 'dev' && env.NODE_ENV !== 'production' ? { devCode: code } : {}) });
  });

  app.post('/api/auth/login', async (req) => {
    const { phone, code } = parse(z.object({ phone: phoneSchema, code: z.string({ message: '请输入 6 位验证码' }).trim().regex(/^\d{6}$/, '请输入 6 位验证码') }), req.body);
    await hit(`login:ip:${req.ip}`, 60, 3600, '尝试次数过多，请稍后再试');
    const rec = await prisma.smsCode.findFirst({ where: { phone, purpose: 'login', usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (!rec || rec.attempts >= MAX_ATTEMPTS) throw badRequest('验证码已失效，请重新获取', 'CODE_EXPIRED');
    if (!sameHash(rec.codeHash, hashCode(phone, code))) {
      await prisma.smsCode.update({ where: { id: rec.id }, data: { attempts: { increment: 1 } } });
      throw badRequest('验证码不正确', 'CODE_WRONG');
    }
    // 标记已用：并发重复提交时只有一次成功
    const used = await prisma.smsCode.updateMany({ where: { id: rec.id, usedAt: null }, data: { usedAt: new Date() } });
    if (!used.count) throw badRequest('验证码已失效，请重新获取', 'CODE_EXPIRED');
    const user = await prisma.user.upsert({ where: { phone }, create: { phone, lastLoginAt: new Date() }, update: { lastLoginAt: new Date() } });
    const t = await issueToken('app', user.id);
    return ok({ ...t, ...(await meView(user)) });
  });

  app.post('/api/auth/logout', async (req) => {
    const { jti } = await requireUser(req);
    await revokeSession(jti);
    return ok(null);
  });
}
