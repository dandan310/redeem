import { z } from 'zod';
import { badRequest } from './errors.ts';

/** 用 zod 校验请求数据，失败时返回第一条中文提示 */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const issue = r.error.issues[0];
    throw badRequest(issue?.message || '参数不正确', 'VALIDATION');
  }
  return r.data;
}

export const ok = <T>(data: T) => ({ ok: true as const, data });

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
});
export const skipTake = (q: { page: number; size: number }) => ({ skip: (q.page - 1) * q.size, take: q.size });

export const phoneSchema = z.string({ message: '请输入 11 位手机号' }).trim().regex(/^1\d{10}$/, '请输入 11 位手机号');
export const uuidSchema = z.string().uuid('ID 格式不正确');
