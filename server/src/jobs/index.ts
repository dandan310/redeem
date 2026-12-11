/* 进程内定时任务：清理过期验证码 / 会话 / 限流计数，每日积分对账 */
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../db.ts';
import { reconcile } from '../modules/points/service.ts';

export async function cleanup() {
  const day = new Date(Date.now() - 86400_000);
  await prisma.smsCode.deleteMany({ where: { createdAt: { lt: day } } });
  await prisma.session.deleteMany({ where: { expiresAt: { lt: day } } });
  await prisma.rateLimit.deleteMany({ where: { windowStart: { lt: day } } });
}

export function startJobs(log: FastifyBaseLogger) {
  const run = async () => {
    try {
      await cleanup();
      const r = await reconcile(prisma);
      if (!r.ok) log.error({ reconcile: r }, '积分对账不一致'); // 接入 SLS 告警
    } catch (e) {
      log.error(e, '定时任务失败');
    }
  };
  const timer = setInterval(run, 6 * 3600_000); // 每 6 小时；多实例部署时改为只在一台上运行
  return () => clearInterval(timer);
}
