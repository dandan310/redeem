import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { prisma } from './db.ts';
import { env } from './env.ts';
import { AppError } from './lib/errors.ts';
import adminAuthRoutes from './modules/admin/auth.ts';
import adminManageRoutes from './modules/admin/manage.ts';
import adminPeopleRoutes from './modules/admin/people.ts';
import adminRewardRoutes from './modules/admin/rewards.ts';
import adminContentRoutes from './modules/admin/content.ts';
import adminStatsRoutes from './modules/admin/stats.ts';
import fileRoutes from './modules/files.ts';
import siteRoutes from './modules/app/site.ts';
import adminReviewRoutes from './modules/admin/review.ts';
import authRoutes from './modules/app/auth.ts';
import meRoutes from './modules/app/me.ts';
import rewardRoutes from './modules/app/rewards.ts';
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
  await app.register(rewardRoutes);
  await app.register(siteRoutes);
  await app.register(fileRoutes);
  await app.register(adminAuthRoutes);
  await app.register(adminReviewRoutes);
  await app.register(adminManageRoutes);
  await app.register(adminPeopleRoutes);
  await app.register(adminRewardRoutes);
  await app.register(adminContentRoutes);
  await app.register(adminStatsRoutes);
  if (env.WEB_ROOT) await serveWeb(app, path.resolve(env.WEB_ROOT));
  return app;
}

// 只放行前端页面需要的文件（根目录的 html / js / css 与 assets/），仓库里的 server/、docs/ 等一律 404
const WEB_FILE = /^\/(?:|index\.html|admin\.html|[\w-]+\.(?:js|css)|assets\/[\w./-]+)$/;

export async function serveWeb(app: FastifyInstance, root: string) {
  app.get('/config.js', async (_req, reply) => reply.type('application/javascript; charset=utf-8').header('Cache-Control', 'no-cache').send("window.LSL_CONFIG = { api: '/api' };\n"));
  await app.register(fastifyStatic, {
    root,
    index: 'index.html',
    allowedPath: (p) => WEB_FILE.test(p) && !p.includes('..'),
    cacheControl: false,
    setHeaders: (res) => res.header('Cache-Control', 'no-cache'),
  });
}
