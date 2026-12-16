import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/prisma/client.ts';
import { env } from './env.ts';

// 会话时区固定为 UTC：Prisma 的 pg 适配器按会话时区解释写入的时间，数据库默认时区不是 UTC（如 Docker 设了 TZ=Asia/Shanghai）时会整体偏 8 小时
export const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, options: '-c TimeZone=UTC' }) });

/** 事务内的客户端（prisma.$transaction(async (tx) => ...) 中的 tx） */
export type Tx = Prisma.TransactionClient;
/** 普通客户端或事务客户端均可 */
export type Db = typeof prisma | Tx;
