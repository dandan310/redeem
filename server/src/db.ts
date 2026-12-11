import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/prisma/client.ts';
import { env } from './env.ts';

export const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });

/** 事务内的客户端（prisma.$transaction(async (tx) => ...) 中的 tx） */
export type Tx = Prisma.TransactionClient;
/** 普通客户端或事务客户端均可 */
export type Db = typeof prisma | Tx;
