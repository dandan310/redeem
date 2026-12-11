import cors from '@fastify/cors';
import Fastify, { type FastifyError } from 'fastify';
import { prisma } from './db.ts';
import { env } from './env.ts';
import { AppError } from './lib/errors.ts';
import adminAuthRoutes from './modules/admin/auth.ts';
import adminManageRoutes from './modules/admin/manage.ts';
import adminReviewRoutes from './modules/admin/review.ts';
import authRoutes from './modules/app/auth.ts';
import meRoutes from './modules/app/me.ts';
import taskRoutes from './modules/app/tasks.ts';

export async function buildApp() {
  const app = Fastify({
    logger: env.NODE_ENV === 'test' ? false : { level: env.NODE_ENV === 'production' ? 'info' : 'debug', redact: ['req.headers.authorization'] },
    trustProxy: env.TRUST_PROXY,
    genReqId: () => crypto.randomUUID(),
  });

  if (env.CORS_ORIGIN) await app.register(cors, { origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()), allowedHeaders: ['Content-Type', 'Authorization', 'X-Account-Id', 'Idempotency-Key'] });

  // 统一错误格式：{ ok: false, code, msg }
  app.setErrorHandler((err: FastifyError | AppError, req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send({ ok: false, code: err.code, msg: err.message });
    if ('statusCode' in err && err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ ok: false, code: err.code || 'BAD_REQUEST', msg: '请求格式不正确' });
    req.log.error(err);
    return reply.status(500).send({ ok: false, code: 'INTERNAL', msg: '服务器开小差了，请稍后再试' });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ ok: false, code: 'NOT_FOUND', msg: '接口不存在' }));

  app.get('/api/health', async () => {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true };
  });

  await app.register(authRoutes);
  await app.register(meRoutes);
  await app.register(taskRoutes);
  await app.register(adminAuthRoutes);
  await app.register(adminReviewRoutes);
  await app.register(adminManageRoutes);
  return app;
}
