import type { FastifyRequest } from 'fastify';
import type { Db } from '../db.ts';

/** 后台操作日志：每个后台写操作都要记一条（与业务写入放在同一事务里） */
export function audit(db: Db, req: FastifyRequest, adminId: string | null, action: string, target?: { type: string; id?: string | null }, detail: Record<string, unknown> = {}) {
  return db.auditLog.create({
    data: { adminId, action, targetType: target?.type ?? '', targetId: target?.id ?? null, detail: detail as object, ip: req.ip },
  });
}
