import { prisma } from '../db.ts';
import { tooMany } from './errors.ts';

/**
 * 固定窗口计数（存 PostgreSQL，不依赖 Redis）。
 * 超过 limit 时抛 429；窗口过期后自动从 1 重新计数。
 */
export async function hit(key: string, limit: number, windowSec: number, msg: string) {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limits (key, window_start, count) VALUES (${key}, now(), 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSec}) THEN 1 ELSE rate_limits.count + 1 END,
      window_start = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSec}) THEN now() ELSE rate_limits.window_start END
    RETURNING count`;
  if ((rows[0]?.count ?? 0) > limit) throw tooMany(msg);
}
